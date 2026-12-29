import {createHash} from 'node:crypto';
import {bookPacket, countWords, readBookPacket} from '../shared/exchange.js';
import {MAX_STATE_SYNC_BYTES, parseReaderSyncPayload} from '../shared/reader-sync.js';
import {json, publicCloudConfig} from './cloud-config.mjs';
import {cacheDel, cacheGet, cacheGetJson, cacheSet} from './cache.mjs';
import {checkRateLimit, clientIpFromRequest, rateLimitHeaders, rateLimitResponse} from './rate-limit.mjs';
import {
  deleteLibraryBook, getLibraryBook, getReaderState, listLibraryBooks, saveLibraryBook, saveReaderState, upsertUser
} from './db.mjs';

export const maxBackupBytes = 4_000_000;
const validId = /^[a-z0-9-]{1,64}$/i;
const AUTH_TTL = 120;
const LIST_TTL = 60;
const BOOK_TTL = 300;

function tokenCacheKey(provider, authorization) {
  const digest = createHash('sha256').update(authorization).digest('hex').slice(0, 32);
  return `auth:${provider}:${digest}`;
}

export async function verifyProviderAccount(provider, authorization, transport = fetch) {
  const key = tokenCacheKey(provider, authorization);
  const cached = await cacheGetJson(key);
  if (cached?.owner) return cached;

  const identity = await transport(
    provider === 'google'
      ? 'https://openidconnect.googleapis.com/v1/userinfo'
      : 'https://api.dropboxapi.com/2/users/get_current_account',
    {
      method: provider === 'google' ? 'GET' : 'POST',
      headers: {Authorization: authorization},
      redirect: 'error',
      signal: AbortSignal.timeout(6000)
    }
  );
  if (!identity.ok) return null;
  const data = await identity.json();
  const owner = provider === 'google' ? data.sub : data.account_id;
  if (typeof owner !== 'string' || !owner || owner.length > 255) return null;

  const profile = {
    provider,
    owner,
    email: typeof data.email === 'string' ? data.email : '',
    name: provider === 'google' ? (data.name || '') : (data.name?.display_name || ''),
    avatar: provider === 'google' ? (data.picture || '') : ''
  };
  await cacheSet(key, profile, AUTH_TTL);
  return profile;
}

export async function libraryRequest(request, {transport = fetch, clientIp} = {}) {
  const config = publicCloudConfig();
  if (!config.library) return json({error: 'Account backups are unavailable on this server.'}, 503);
  if (!['GET', 'PUT', 'DELETE'].includes(request.method)) return json({error: 'Method not allowed.'}, 405);

  // Pre-auth IP limit prevents unauthenticated Bearer spam against OAuth userinfo APIs.
  const ip = clientIp || clientIpFromRequest(request);
  const authLimit = await checkRateLimit('library-auth', ip);
  if (!authLimit.allowed) return rateLimitResponse(authLimit);

  const provider = request.headers.get('X-BM-Provider');
  const authorization = request.headers.get('Authorization');
  if (!['google', 'dropbox'].includes(provider) || !config.oauth[provider] ||
      !/^Bearer [^\s]+$/.test(authorization || '')) {
    return json({error: 'Sign in to access account backups.'}, 401);
  }

  try {
    const account = await verifyProviderAccount(provider, authorization, transport);
    if (!account) return json({error: 'Reconnect with account access to use backups.'}, 401);
    const {owner} = account;

    const opScope = request.method === 'PUT' ? 'library-write' : request.method === 'DELETE' ? 'library-delete' : 'library-read';
    const userLimit = await checkRateLimit(opScope, `${provider}:${owner}`);
    if (!userLimit.allowed) return rateLimitResponse(userLimit);
    const rlHeaders = rateLimitHeaders(userLimit);

    const params = new URL(request.url).searchParams;
    const isReaderState = params.get('readerState') === '1';
    const id = params.get('id');
    if (id && !validId.test(id)) return Response.json({error: 'Invalid book ID.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rlHeaders}});

    await upsertUser(account).catch(() => {});

    if (isReaderState) {
      const stateKey = `rstate:v1:${provider}:${owner}`;
      if (request.method === 'GET') {
        const cached = await cacheGetJson(stateKey);
        if (cached !== null) {
          return Response.json(cached, {headers: {'Cache-Control': 'no-store', 'X-Cache': 'HIT', ...rlHeaders}});
        }
        const record = await getReaderState(provider, owner);
        const body = record ? {payload: record.payload, syncVersion: record.syncVersion} : {payload: null, syncVersion: 0};
        await cacheSet(stateKey, body, 20);
        return Response.json(body, {headers: {'Cache-Control': 'no-store', 'X-Cache': 'MISS', ...rlHeaders}});
      }
      if (request.method === 'PUT') {
        if (!request.headers.get('content-type')?.startsWith('application/json')) {
          return Response.json({error: 'Expected JSON reader state.'}, {status: 415, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
        }
        const buf = await request.arrayBuffer();
        if (buf.byteLength > MAX_STATE_SYNC_BYTES) {
          return Response.json({error: 'Reader state exceeds size limit.'}, {status: 413, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
        }
        const payload = parseReaderSyncPayload(new TextDecoder().decode(buf));
        if (!payload) {
          return Response.json({error: 'Invalid reader state payload.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
        }
        const rawExpected = request.headers.get('X-BM-Expected-Version');
        const expectedVersion = rawExpected !== null && rawExpected !== '' && /^\d+$/.test(rawExpected)
          ? Number(rawExpected) : null;
        const result = await saveReaderState({
          provider, owner, syncVersion: payload.syncVersion, expectedVersion, payload
        });
        await cacheDel(stateKey);
        if (result.conflict) {
          return Response.json({error: 'Reader state changed on another device.', conflict: true}, {status: 409, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
        }
        return Response.json({ok: true, syncVersion: result.syncVersion}, {headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      return Response.json({error: 'Method not allowed.'}, {status: 405, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
    }

    const listKey = `lib:list:${provider}:${owner}`;
    const bookKey = id ? `lib:book:${provider}:${owner}:${id}` : '';

    if (request.method === 'PUT') {
      if (!id || !request.headers.get('content-type')?.startsWith('application/json')) {
        return Response.json({error: 'Expected a JSON book package.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      if (Number(request.headers.get('content-length')) > maxBackupBytes) {
        return Response.json({error: 'Account backups are limited to 4 MB per book. Use Google Drive, Dropbox, or file export for larger books.'}, {status: 413, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      const buffer = await request.arrayBuffer();
      if (buffer.byteLength > maxBackupBytes) {
        return Response.json({error: 'Account backups are limited to 4 MB per book. Use Google Drive, Dropbox, or file export for larger books.'}, {status: 413, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      let parsed, packet;
      try {
        parsed = readBookPacket(new TextDecoder().decode(buffer));
        if (parsed.book.id !== id) {
          return Response.json({error: 'Book ID does not match the backup payload.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
        }
        packet = bookPacket(parsed.book, parsed.notes);
      } catch (err) {
        return Response.json({error: err?.message || 'Invalid book package.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      const size = Buffer.byteLength(packet, 'utf8');
      await saveLibraryBook({
        provider,
        owner,
        bookId: id,
        title: parsed.book.title,
        author: parsed.book.author || '',
        sourceFormat: parsed.book.sourceFormat || '',
        words: parsed.book.words ?? countWords(parsed.book.scenes),
        size,
        packet
      });
      await cacheDel(listKey, bookKey);
      return Response.json({saved: true, id, size}, {headers: {'Cache-Control': 'no-store', ...rlHeaders}});
    }

    if (request.method === 'DELETE') {
      if (!id) return Response.json({error: 'Specify a book ID to delete.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      const deleted = await deleteLibraryBook(provider, owner, id);
      await cacheDel(listKey, bookKey);
      if (!deleted) return Response.json({error: 'Backup not found.'}, {status: 404, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      return Response.json({deleted: true, id}, {headers: {'Cache-Control': 'no-store', ...rlHeaders}});
    }

    // GET single book (cache-aside)
    if (id) {
      const cached = await cacheGet(bookKey);
      if (cached !== null) {
        return new Response(cached, {
          headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Cache': 'HIT', ...rlHeaders}
        });
      }
      const packet = await getLibraryBook(provider, owner, id);
      if (packet === null) return Response.json({error: 'Backup not found.'}, {status: 404, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      await cacheSet(bookKey, packet, BOOK_TTL);
      return new Response(packet, {
        headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Cache': 'MISS', ...rlHeaders}
      });
    }

    // GET library list (cache-aside)
    const cachedList = await cacheGetJson(listKey);
    if (cachedList) {
      return Response.json(cachedList, {
        headers: {'Cache-Control': 'no-store', 'X-Cache': 'HIT', ...rlHeaders}
      });
    }
    const result = await listLibraryBooks(provider, owner);
    await cacheSet(listKey, result, LIST_TTL);
    return Response.json(result, {
      headers: {'Cache-Control': 'no-store', 'X-Cache': 'MISS', ...rlHeaders}
    });
  } catch {
    return json({error: 'Account backups are temporarily unavailable.'}, 503);
  }
}
