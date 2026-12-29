import {randomUUID} from 'node:crypto';
import {bookPacket, maxBookPacket, readBookPacket} from '../shared/exchange.js';
import {json, publicCloudConfig} from './cloud-config.mjs';
import {cacheGet, cacheSet} from './cache.mjs';
import {getShareRecord, isDatabaseConfigured, recordShareMetadata} from './db.mjs';
import {verifyProviderAccount} from './library.mjs';
import {checkRateLimit, clientIpFromRequest, rateLimitHeaders, rateLimitResponse} from './rate-limit.mjs';
import {isSameOriginRequest} from './http.mjs';

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SHARE_TTL_SECONDS = 7 * 86400; // 7 days for database shares
const maxDbShareBytes = 4_000_000;
const shareCacheKey = id => `share:v2:${id}`;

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
    const provider = request.headers.get('X-BM-Provider');
    const auth = request.headers.get('Authorization');
    if (['google', 'dropbox'].includes(provider) && /^Bearer [^\s]+$/.test(auth || '')) {
      const account = await verifyProviderAccount(provider, auth, transport).catch(() => null);
      if (account) senderOwner = account.owner;
    }

    const shareId = randomUUID();
    const expiresAt = new Date(Date.now() + SHARE_TTL_SECONDS * 1000).toISOString();
    await recordShareMetadata({
      shareId,
      provider: isEncrypted ? (provider || 'encrypted-link') : (shareMeta?.provider || provider || 'link'),
      senderOwner,
      senderId: isEncrypted ? null : (shareMeta?.from || null),
      receiverId: isEncrypted ? null : (shareMeta?.to || null),
      bookId: isEncrypted ? 'encrypted' : parsed.book.id,
      title: isEncrypted ? 'Encrypted book share' : parsed.book.title,
      packet: canonical,
      expiresAt
    });
    await cacheSet(shareCacheKey(shareId), canonical, Math.min(3600, SHARE_TTL_SECONDS));

    const origin = url.origin;
    return Response.json(
      {id: shareId, url: `${origin}/#book=${shareId}`, encrypted: isEncrypted, expiresAt},
      {status: 201, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}}
    );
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
