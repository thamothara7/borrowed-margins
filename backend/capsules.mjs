import {createHash} from 'node:crypto';
import {isValidAudioDataUrl, validTheme, validateAnchorShape} from '../shared/core.js';
import {json, publicCloudConfig} from './cloud-config.mjs';
import {cacheDel, cacheGetJson, cacheSet} from './cache.mjs';
import {decodeCapsuleCursor, deleteCapsule, listCapsulesForAccount, saveCapsule, replyRecipient, upsertUser} from './db.mjs';
import {verifyProviderAccount} from './library.mjs';
import {checkRateLimit, clientIpFromRequest, rateLimitHeaders, rateLimitResponse} from './rate-limit.mjs';

export const maxCapsuleBytes = 2_250_000;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const allowedBoxes = new Set(['waiting', 'open', 'outgoing']);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAPSULES_TTL = 25;

const emailCacheKey = email =>
  `capsules:inbox:${createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 20)}`;
const ownerCacheKey = (provider, owner) => `capsules:own:${provider}:${owner}`;

export function validateCapsulePayload(payload, expectedId) {
  if (!payload || typeof payload !== 'object') throw Error('Invalid capsule payload.');
  const rawPacket = payload.packet;
  if (typeof rawPacket !== 'string' || rawPacket.length > maxCapsuleBytes) throw Error('Invalid capsule packet.');
  let n;
  try { n = JSON.parse(rawPacket); } catch { throw Error('Invalid capsule JSON.'); }
  if (!n || n.format !== 'bm1' || typeof n.id !== 'string' || !uuidPattern.test(n.id) || n.id !== expectedId) {
    throw Error('Capsule ID mismatch.');
  }
  if (typeof n.from !== 'string' || !n.from.trim() || n.from.length > 40) throw Error('Missing sender name.');
  if (typeof n.body !== 'string' || n.body.length > 650) throw Error('Invalid message body.');
  if (!n.body.trim() && !n.audio) throw Error('Capsule must contain text or audio.');
  if (n.audio !== undefined && n.audio !== null && !isValidAudioDataUrl(n.audio)) {
    throw Error('Invalid audio clip format.');
  }

  let replyTo = null;
  let anchor = null;
  let theme = null;
  if (n.replyTo !== undefined && n.replyTo !== null) {
    if (typeof n.replyTo !== 'string' || !uuidPattern.test(n.replyTo)) {
      throw Error('Invalid reply reference.');
    }
    replyTo = n.replyTo;
  } else if (n.anchor !== undefined && n.anchor !== null) {
    anchor = validateAnchorShape(n.anchor);
    if (!anchor) throw Error('Invalid passage anchor.');
  } else if (validTheme(n.theme)) {
    theme = n.theme;
  } else {
    throw Error('Capsule must include a valid theme, anchor, or reply reference.');
  }

  const box = allowedBoxes.has(payload.box) ? payload.box : (replyTo ? 'open' : 'outgoing');
  const recipientEmail = typeof payload.recipientEmail === 'string' && payload.recipientEmail.trim()
    ? payload.recipientEmail.trim().toLowerCase()
    : null;
  if (recipientEmail && (recipientEmail.length > 254 || !emailPattern.test(recipientEmail))) {
    throw Error('Enter a valid recipient email.');
  }

  return {
    capsuleId: n.id,
    senderName: n.from.trim(),
    recipientEmail,
    box,
    theme,
    replyTo,
    bookId: anchor ? anchor.book : null,
    foundIn: typeof payload.foundIn === 'string' ? payload.foundIn.slice(0, 64) : null,
    foundOn: Number.isInteger(payload.foundOn) ? payload.foundOn : null,
    whereLabel: typeof payload.where === 'string' ? payload.where.slice(0, 180) : null,
    packet: JSON.stringify({
      format: 'bm1',
      id: n.id,
      from: n.from.trim(),
      body: n.body.trim(),
      ...(n.audio ? {audio: n.audio} : {}),
      ...(theme ? {theme} : {}),
      ...(anchor ? {anchor} : {}),
      ...(replyTo ? {replyTo} : {})
    })
  };
}

export async function capsulesRequest(request, {transport = fetch, clientIp} = {}) {
  const config = publicCloudConfig();
  if (!config.library) return json({error: 'Cloud capsule sync is unavailable on this server.'}, 503);
  if (!['GET', 'PUT', 'DELETE'].includes(request.method)) return json({error: 'Method not allowed.'}, 405);

  const ip = clientIp || clientIpFromRequest(request);
  const authLimit = await checkRateLimit('library-auth', ip);
  if (!authLimit.allowed) return rateLimitResponse(authLimit);

  const provider = request.headers.get('X-BM-Provider');
  const authorization = request.headers.get('Authorization');
  if (!['google', 'dropbox'].includes(provider) || !config.oauth[provider] ||
      !/^Bearer [^\s]+$/.test(authorization || '')) {
    return json({error: 'Sign in to sync capsules.'}, 401);
  }

  try {
    const account = await verifyProviderAccount(provider, authorization, transport);
    if (!account) return json({error: 'Reconnect to sync capsules.'}, 401);
    const {owner, email} = account;

    const opScope = request.method === 'PUT' ? 'library-write' : request.method === 'DELETE' ? 'library-delete' : 'library-read';
    const userLimit = await checkRateLimit(opScope, `${provider}:${owner}`);
    if (!userLimit.allowed) return rateLimitResponse(userLimit);
    const rlHeaders = rateLimitHeaders(userLimit);

    await upsertUser(account).catch(() => {});
    const id = new URL(request.url).searchParams.get('id') || '';
    const ownKey = ownerCacheKey(provider, owner);
    const inboxKey = `capsules:account-inbox:${provider}:${owner}`;

    if (request.method === 'PUT') {
      if (!uuidPattern.test(id)) {
        return Response.json({error: 'Invalid capsule ID.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      if (!request.headers.get('content-type')?.startsWith('application/json')) {
        return Response.json({error: 'Expected JSON capsule payload.'}, {status: 415, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      if (Number(request.headers.get('content-length')) > maxCapsuleBytes) {
        return Response.json({error: 'Capsule exceeds size limit.'}, {status: 413, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      const buffer = await request.arrayBuffer();
      if (buffer.byteLength > maxCapsuleBytes) {
        return Response.json({error: 'Capsule exceeds size limit.'}, {status: 413, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }

      let record;
      try {
        record = validateCapsulePayload(JSON.parse(new TextDecoder().decode(buffer)), id);
      } catch (err) {
        return Response.json({error: err.message || 'Invalid capsule.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }

      if (record.replyTo) {
        const recipient = await replyRecipient({capsuleId: record.replyTo, provider, owner, email});
        if (!recipient) {
          return json({error: 'Could not deliver this reply. Replies work when the note was sent to your account or inside a book shared with your email.'}, 403);
        }
        record.recipientProvider=recipient.provider;
        record.recipientOwner=recipient.owner;
        record.recipientEmail=null;
      }

      const saved = await saveCapsule({
        ...record,
        senderProvider: provider,
        senderOwner: owner,
        senderEmail: email || null
      });
      if (!saved) {
        return Response.json({error: 'Cannot overwrite another user’s capsule.'}, {status: 403, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      const keysToClear = [ownKey];
      if (record.recipientEmail) keysToClear.push(emailCacheKey(record.recipientEmail));
      if (record.recipientOwner) keysToClear.push(`capsules:account-inbox:${record.recipientProvider}:${record.recipientOwner}`);
      await cacheDel(...keysToClear);
      return Response.json(
        {saved: true, id: record.capsuleId, delivered: Boolean(record.recipientEmail || record.recipientOwner)},
        {headers: {'Cache-Control': 'no-store', ...rlHeaders}}
      );
    }

    if (request.method === 'DELETE') {
      if (!uuidPattern.test(id)) {
        return Response.json({error: 'Invalid capsule ID.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      const {deleted, recipientEmail, recipientProvider, recipientOwner} = await deleteCapsule({provider, owner, email, capsuleId: id});
      const keysToClear = [ownKey];
      if (inboxKey) keysToClear.push(inboxKey);
      if (recipientEmail) keysToClear.push(emailCacheKey(recipientEmail));
      if (recipientOwner) keysToClear.push(`capsules:account-inbox:${recipientProvider}:${recipientOwner}`);
      await cacheDel(...keysToClear);
      if (!deleted) {
        return Response.json({error: 'Capsule not found.'}, {status: 404, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
      }
      return Response.json({deleted: true, id}, {headers: {'Cache-Control': 'no-store', ...rlHeaders}});
    }

    // GET capsules (own + received inbox) with cursor pagination
    const params = new URL(request.url).searchParams;
    const rawOwnCursor = params.get('ownCursor') || '';
    const rawInboxCursor = params.get('inboxCursor') || '';
    const rawScope = params.get('scope') || 'all';
    const scope = ['all', 'own', 'inbox'].includes(rawScope) ? rawScope : 'all';
    const ownCursor = rawOwnCursor ? decodeCapsuleCursor(rawOwnCursor) : null;
    const inboxCursor = rawInboxCursor ? decodeCapsuleCursor(rawInboxCursor) : null;
    if ((rawOwnCursor && !ownCursor) || (rawInboxCursor && !inboxCursor)) {
      return Response.json({error: 'Invalid pagination cursor.'}, {status: 400, headers: {'Cache-Control': 'no-store', ...rlHeaders}});
    }
    const rawOwnLimit = params.get('ownLimit');
    const rawInboxLimit = params.get('inboxLimit');
    const ownLimit = rawOwnLimit ? Math.max(1, Math.min(200, Math.floor(Number(rawOwnLimit) || 200))) : 200;
    const inboxLimit = rawInboxLimit ? Math.max(1, Math.min(100, Math.floor(Number(rawInboxLimit) || 100))) : 100;
    const useCache = scope === 'all' && !rawOwnCursor && !rawInboxCursor && !rawOwnLimit && !rawInboxLimit;

    if (useCache) {
      const cachedOwn = await cacheGetJson(ownKey);
      const cachedInbox = await cacheGetJson(inboxKey);
      if (cachedOwn && Array.isArray(cachedOwn.rows) && cachedInbox && Array.isArray(cachedInbox.rows)) {
        return Response.json(
          {
            own: cachedOwn.rows,
            inbox: cachedInbox.rows,
            ownNextCursor: cachedOwn.nextCursor || null,
            inboxNextCursor: cachedInbox.nextCursor || null
          },
          {headers: {'Cache-Control': 'no-store', 'X-Cache': 'HIT', ...rlHeaders}}
        );
      }
    }

    const {own, inbox, ownNextCursor, inboxNextCursor} = await listCapsulesForAccount({
      provider, owner, email, ownCursor, inboxCursor, ownLimit, inboxLimit, scope
    });
    if (useCache) {
      await cacheSet(ownKey, {rows: own, nextCursor: ownNextCursor}, CAPSULES_TTL);
      if (inboxKey) await cacheSet(inboxKey, {rows: inbox, nextCursor: inboxNextCursor}, CAPSULES_TTL);
    }
    return Response.json(
      {own, inbox, ownNextCursor, inboxNextCursor},
      {headers: {'Cache-Control': 'no-store', 'X-Cache': 'MISS', ...rlHeaders}}
    );
  } catch {
    return json({error: 'Cloud capsules are temporarily unavailable.'}, 503);
  }
}
