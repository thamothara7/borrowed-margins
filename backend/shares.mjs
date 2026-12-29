import {randomUUID} from 'node:crypto';
import {bookPacket, maxBookPacket, readBookPacket} from '../shared/exchange.js';
import {json, publicCloudConfig} from './cloud-config.mjs';
import {cacheDel, cacheGet, cacheGetJson, cacheSet} from './cache.mjs';
import {
  dismissShareNotification, findUserByEmail, getShareRecord,
  isDatabaseConfigured, listShareNotifications, recordShareMetadata, upsertUser
} from './db.mjs';
import {verifyProviderAccount} from './library.mjs';
import {checkRateLimit, clientIpFromRequest, rateLimitHeaders, rateLimitResponse} from './rate-limit.mjs';
import {isSameOriginRequest} from './http.mjs';

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const SHARE_TTL_SECONDS = 7 * 86400; // 7 days for database shares
const maxDbShareBytes = 4_000_000;
const NOTIF_CACHE_TTL = 20;
const shareCacheKey = id => `share:v2:${id}`;
const notifCacheKey = (provider, owner) => `notif:v1:${provider}:${owner}`;

function decodeHeaderText(raw, maxLen) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const text = decodeURIComponent(raw).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
    return text ? text.slice(0, maxLen) : null;
  } catch {
    return null;
  }
}

export function shareCacheSeconds(expiresAt, now = Date.now()) {
  if (expiresAt === null || expiresAt === undefined) return 3600;
  const remaining = Math.floor((new Date(expiresAt).getTime() - now) / 1000);
  return Number.isFinite(remaining) ? Math.max(0, Math.min(3600, remaining)) : 0;
}

export function parseSharePacket(rawText) {
  const candidate = JSON.parse(rawText);
  if (candidate?.format === 'bm-enc-1') {
    if (
      candidate.alg !== 'AES-256-GCM' ||
      candidate.kdf !== undefined ||
      (candidate.cmp !== undefined && candidate.cmp !== 'gzip') ||
      typeof candidate.iv !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(candidate.iv) ||
      typeof candidate.ct !== 'string' || candidate.ct.length < 22 || !/^[A-Za-z0-9_-]+$/.test(candidate.ct)
    ) {
      throw Error('Invalid encrypted envelope.');
    }
    return {
      isEncrypted: true,
      canonical: JSON.stringify({
        format: 'bm-enc-1',
        alg: 'AES-256-GCM',
        ...(candidate.cmp === 'gzip' ? {cmp: 'gzip'} : {}),
        iv: candidate.iv,
        ct: candidate.ct
      }),
      parsed: null,
      shareMeta: null
    };
  }
  const parsed = readBookPacket(rawText);
  return {
    isEncrypted: false,
    canonical: bookPacket(parsed.book, parsed.notes, parsed.share),
    parsed,
    shareMeta: parsed.share || null
  };
}

export async function sharesRequest(request, {transport = fetch, clientIp} = {}) {
  const url = new URL(request.url);
  const ip = clientIp || clientIpFromRequest(request);
  const pathMatch = /\/api\/shares\/([0-9a-f-]{36})$/i.exec(url.pathname);
  const id = pathMatch?.[1] || url.searchParams.get('id') || '';

  if (request.method === 'POST') {
    if (!isSameOriginRequest(request)) {
      return json({error: 'Create share links from the Borrowed Margins reader.'}, 403);
    }
    if (!isDatabaseConfigured()) {
      return json({error: 'Instant link sharing requires DATABASE_URL on the server.'}, 503);
    }
    const rate = await checkRateLimit('share-create', ip);
    if (!rate.allowed) return rateLimitResponse(rate);

    const contentType = request.headers.get('content-type')?.split(';')[0] || '';
    if (contentType !== 'application/json') {
      return Response.json({error: 'Expected a book package.'}, {status: 415, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
    }
    if (Number(request.headers.get('content-length')) > maxDbShareBytes) {
      return Response.json({error: 'Share links are limited to 4 MB. Use file download for larger books.'}, {status: 413, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
    }

    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > maxDbShareBytes || buffer.byteLength > maxBookPacket) {
      return Response.json({error: 'Share links are limited to 4 MB. Use file download for larger books.'}, {status: 413, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
    }

    const rawText = new TextDecoder().decode(buffer);
    let parsed, canonical, isEncrypted = false;
    let shareMeta = null;
    try {
      ({parsed, canonical, isEncrypted, shareMeta} = parseSharePacket(rawText));
    } catch {
      return Response.json({error: 'Invalid book package.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
    }

    let senderOwner = null;
    let senderAccount = null;
    const provider = request.headers.get('X-BM-Provider');
    const auth = request.headers.get('Authorization');
    if (['google', 'dropbox'].includes(provider) && /^Bearer [^\s]+$/.test(auth || '')) {
      senderAccount = await verifyProviderAccount(provider, auth, transport).catch(() => null);
      if (senderAccount) {
        senderOwner = senderAccount.owner;
        await upsertUser(senderAccount).catch(() => {});
      }
    }

    const rawRecipient = (request.headers.get('X-BM-Recipient-Email') || '').trim().toLowerCase();
    let recipientRecord = null;
    let shareKey = null;
    let bookTitle = null;
    let noteCount = 0;
    let senderName = null;
    if (rawRecipient) {
      if (rawRecipient.length > 254 || !emailPattern.test(rawRecipient)) {
        return Response.json({error: 'Enter a valid recipient email.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
      }
      if (!senderAccount) {
        return Response.json({error: 'Sign in with Google or Dropbox to send a book to another reader’s notifications.'}, {status: 401, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
      }
      const senderEmail = (senderAccount.email || '').trim().toLowerCase();
      if (senderEmail && rawRecipient === senderEmail) {
        return Response.json(
          {error: 'You cannot share a book with yourself.', code: 'SELF_SHARE'},
          {status: 400, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}}
        );
      }
      recipientRecord = await findUserByEmail(rawRecipient);
      if (!recipientRecord) {
        return Response.json(
          {error: 'User not in Borrowed Margins.', code: 'USER_NOT_FOUND'},
          {status: 404, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}}
        );
      }
      if (recipientRecord.provider === senderAccount.provider && recipientRecord.owner === senderAccount.owner) {
        return Response.json(
          {error: 'You cannot share a book with yourself.', code: 'SELF_SHARE'},
          {status: 400, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}}
        );
      }
      const rawKey = (request.headers.get('X-BM-Share-Key') || '').trim();
      if (isEncrypted && rawKey) {
        if (!keyPattern.test(rawKey)) {
          return Response.json({error: 'Invalid share key.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
        }
        shareKey = rawKey;
      }
      bookTitle = decodeHeaderText(request.headers.get('X-BM-Book-Title'), 120) || (parsed?.book.title || null);
      const rawCount = Number(request.headers.get('X-BM-Note-Count'));
      noteCount = Number.isInteger(rawCount) && rawCount >= 0 ? Math.min(rawCount, 1000) : (parsed?.notes?.length || 0);
      senderName = senderAccount.name || decodeHeaderText(request.headers.get('X-BM-Sender-Name'), 80) || null;
    }

    const shareId = randomUUID();
    const expiresAt = new Date(Date.now() + SHARE_TTL_SECONDS * 1000).toISOString();
    await recordShareMetadata({
      shareId,
      provider: isEncrypted ? (provider || 'encrypted-link') : (shareMeta?.provider || provider || 'link'),
      senderOwner,
      senderId: recipientRecord ? (senderAccount.email || senderAccount.owner || null) : (isEncrypted ? null : (shareMeta?.from || null)),
      senderName,
      receiverId: recipientRecord ? rawRecipient : (isEncrypted ? null : (shareMeta?.to || null)),
      recipientProvider: recipientRecord?.provider || null,
      recipientOwner: recipientRecord?.owner || null,
      bookId: isEncrypted ? 'encrypted' : parsed.book.id,
      title: isEncrypted ? 'Encrypted book share' : parsed.book.title,
      bookTitle,
      noteCount,
      shareKey,
      packet: canonical,
      expiresAt
    });
    await cacheSet(shareCacheKey(shareId), canonical, Math.min(3600, SHARE_TTL_SECONDS));
    if (recipientRecord) {
      await cacheDel(notifCacheKey(recipientRecord.provider, recipientRecord.owner));
    }

    const origin = url.origin;
    return Response.json(
      {
        id: shareId,
        url: `${origin}/#book=${shareId}`,
        encrypted: isEncrypted,
        ...(recipientRecord ? {deliveredTo: rawRecipient, recipientName: recipientRecord.displayName || ''} : {}),
        expiresAt
      },
      {status: 201, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}}
    );
  }

  if (request.method === 'DELETE') {
    const notificationId = url.searchParams.get('notificationId') || '';
    if (!uuidPattern.test(notificationId)) return json({error: 'Invalid notification ID.'}, 400);
    if (!isDatabaseConfigured()) return json({error: 'Notifications are unavailable on this server.'}, 503);
    const provider = request.headers.get('X-BM-Provider');
    const auth = request.headers.get('Authorization');
    if (!['google', 'dropbox'].includes(provider) || !/^Bearer [^\s]+$/.test(auth || '')) {
      return json({error: 'Sign in to manage notifications.'}, 401);
    }
    const account = await verifyProviderAccount(provider, auth, transport).catch(() => null);
    if (!account) return json({error: 'Reconnect to manage notifications.'}, 401);
    const rate = await checkRateLimit('library-delete', `${provider}:${account.owner}`);
    if (!rate.allowed) return rateLimitResponse(rate);
    const dismissed = await dismissShareNotification({
      provider: account.provider, owner: account.owner, email: account.email || '', shareId: notificationId
    });
    await cacheDel(notifCacheKey(account.provider, account.owner));
    return Response.json({dismissed, id: notificationId}, {headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
  }

  if (request.method === 'GET' && url.searchParams.get('notifications') === '1') {
    if (!isDatabaseConfigured()) return json({notifications: []});
    const provider = request.headers.get('X-BM-Provider');
    const auth = request.headers.get('Authorization');
    if (!['google', 'dropbox'].includes(provider) || !/^Bearer [^\s]+$/.test(auth || '')) {
      return json({error: 'Sign in to view notifications.'}, 401);
    }
    const account = await verifyProviderAccount(provider, auth, transport).catch(() => null);
    if (!account) return json({error: 'Reconnect to view notifications.'}, 401);
    const rate = await checkRateLimit('library-read', `${provider}:${account.owner}`);
    if (!rate.allowed) return rateLimitResponse(rate);
    await upsertUser(account).catch(() => {});
    const cacheKey = notifCacheKey(account.provider, account.owner);
    const cached = await cacheGetJson(cacheKey);
    if (Array.isArray(cached)) {
      return Response.json({notifications: cached}, {headers: {'Cache-Control': 'no-store', 'X-Cache': 'HIT', ...rateLimitHeaders(rate)}});
    }
    const notifications = await listShareNotifications({
      provider: account.provider, owner: account.owner, email: account.email || ''
    });
    await cacheSet(cacheKey, notifications, NOTIF_CACHE_TTL);
    return Response.json({notifications}, {headers: {'Cache-Control': 'no-store', 'X-Cache': 'MISS', ...rateLimitHeaders(rate)}});
  }

  if (request.method === 'GET') {
    if (!uuidPattern.test(id)) return json({error: 'Invalid share link.'}, 400);
    const rate = await checkRateLimit('share-read', ip);
    if (!rate.allowed) return rateLimitResponse(rate);

    const cacheKey = shareCacheKey(id);
    const cached = await cacheGet(cacheKey);
    if (cached !== null) {
      return new Response(cached, {
        headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Cache': 'HIT', ...rateLimitHeaders(rate)}
      });
    }

    if (!isDatabaseConfigured()) {
      return json({error: 'This share link is unavailable on this server.'}, 404);
    }
    const record = await getShareRecord(id);
    if (!record?.packet) {
      return Response.json({error: 'This book link has expired or is unavailable.'}, {status: 404, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
    }
    const cacheSeconds = shareCacheSeconds(record.expiresAt);
    if (!cacheSeconds) {
      return Response.json({error: 'This book link has expired or is unavailable.'}, {status: 404, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
    }
    await cacheSet(cacheKey, record.packet, cacheSeconds);
    return new Response(record.packet, {
      headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Cache': 'MISS', ...rateLimitHeaders(rate)}
    });
  }

  return json({error: 'Method not allowed.'}, 405);
}

export function shareLinksEnabled() {
  const cfg = publicCloudConfig();
  return cfg.library || cfg.relay;
}
