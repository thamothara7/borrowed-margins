import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {id} from '../shared/core.js';
import {CSP, createSarvamHandler, healthPayload, isSameOriginRequest} from '../backend/http.mjs';
import {validateCapsulePayload, capsulesRequest} from '../backend/capsules.mjs';
import {sharesRequest, shareCacheSeconds} from '../backend/shares.mjs';
import {libraryRequest} from '../backend/library.mjs';
import {
  MAX_MEMORY_BYTES, MAX_MEMORY_ENTRY_BYTES, cacheGet, cacheSet, cacheStatus, closeCache
} from '../backend/cache.mjs';
import {resetRateLimits} from '../backend/rate-limit.mjs';
import sarvamRoute, {SARVAM_ROUTES} from '../api/sarvam.mjs';
import healthRoute from '../api/health.mjs';

const origin = 'https://borrowed-margins.example';

test('share cache lifetime never exceeds a link expiry', () => {
  const now = Date.UTC(2026, 11, 27);
  assert.equal(shareCacheSeconds(new Date(now + 7500), now), 7);
  assert.equal(shareCacheSeconds(new Date(now + 7200000), now), 3600);
  assert.equal(shareCacheSeconds(new Date(now - 1000), now), 0);
});

test('CSP in backend/http.mjs matches vercel.json header config', async () => {
  const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const headers = vercel.headers.flatMap(entry => entry.headers);
  const cspHeader = headers.find(h => h.key === 'Content-Security-Policy');
  assert.equal(cspHeader?.value, CSP);
});

test('isSameOriginRequest enforces both matching Origin and X-BM-Request header', () => {
  const make = headers => new Request(origin + '/api/explain', {method: 'POST', headers});
  assert.equal(isSameOriginRequest(make({})), false);
  assert.equal(isSameOriginRequest(make({Origin: origin})), false);
  assert.equal(isSameOriginRequest(make({'X-BM-Request': '1'})), false);
  assert.equal(isSameOriginRequest(make({Origin: 'https://evil.example', 'X-BM-Request': '1'})), false);
  assert.equal(isSameOriginRequest(make({Origin: origin, 'X-BM-Request': '1'})), true);
});

test('all Vercel Sarvam API routes enforce method, CSRF checks, and vercel.json rewrites', async () => {
  resetRateLimits();
  const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const ops = Object.keys(SARVAM_ROUTES);
  for (const op of ops) {
    const rewrite = vercel.rewrites.find(r => r.destination === `/api/sarvam?op=${op}`);
    assert(rewrite?.source?.startsWith('/api/'), `missing vercel rewrite for ${op}`);
  }
  const unknown = await sarvamRoute.fetch(new Request(origin + '/api/sarvam?op=constructor', {method: 'POST'}));
  assert.equal(unknown.status, 404);

  for (const op of ops) {
    const path = `/api/${op}`;
    const rewritten = `${origin}/api/sarvam?op=${op}`;
    const getRes = await sarvamRoute.fetch(new Request(rewritten, {method: 'GET'}));
    assert.equal(getRes.status, 405, path);

    const noOrigin = await sarvamRoute.fetch(new Request(rewritten, {
      method: 'POST',
      headers: {'X-BM-Request': '1', 'Content-Type': 'application/json'},
      body: '{}'
    }));
    assert.equal(noOrigin.status, 403, path + ' missing origin');

    const crossOrigin = await sarvamRoute.fetch(new Request(rewritten, {
      method: 'POST',
      headers: {Origin: 'https://attacker.example', 'X-BM-Request': '1', 'Content-Type': 'application/json'},
      body: '{}'
    }));
    assert.equal(crossOrigin.status, 403, path + ' cross origin');

    const noHeader = await sarvamRoute.fetch(new Request(rewritten, {
      method: 'POST',
      headers: {Origin: origin, 'Content-Type': 'application/json'},
      body: '{}'
    }));
    assert.equal(noHeader.status, 403, path + ' missing x-bm-request');
  }
  resetRateLimits();
});

test('createSarvamHandler enforces key check, size limit, and forwards valid same-origin calls', async () => {
  resetRateLimits();
  const prevKey = process.env.SARVAM_API_KEY;
  delete process.env.SARVAM_API_KEY;

  const handler = createSarvamHandler('/api/translate', {
    maxBytes: 256,
    tooLargeMessage: 'Too big.',
    fallbackError: 'Down.'
  });
  const baseHeaders = {Origin: origin, 'X-BM-Request': '1', 'Content-Type': 'application/json'};

  try {
    const unconfigured = await handler.fetch(new Request(origin + '/api/translate', {
      method: 'POST', headers: baseHeaders, body: JSON.stringify({text: 'hi', target: 'hi-IN'})
    }));
    assert.equal(unconfigured.status, 503);

    process.env.SARVAM_API_KEY = 'unit-test-key';
    const tooLarge = await handler.fetch(new Request(origin + '/api/translate', {
      method: 'POST', headers: baseHeaders, body: JSON.stringify({text: 'x'.repeat(300), target: 'hi-IN'})
    }));
    assert.equal(tooLarge.status, 413);

    const ok = await handler.fetch(
      new Request(origin + '/api/translate', {
        method: 'POST', headers: baseHeaders, body: JSON.stringify({text: 'Hello', target: 'ta-IN'})
      }),
      {
        transport: async () => Response.json({translated_text: 'வணக்கம்', source_language_code: 'en-IN'})
      }
    );
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.equal((await ok.json()).translatedText, 'வணக்கம்');
    const limited = await handler.fetch(
      new Request(origin + '/api/translate', {
        method: 'POST', headers: baseHeaders, body: JSON.stringify({text: 'Another phrase', target: 'ta-IN'})
      }),
      {transport: async () => new Response('', {status: 429, headers: {'Retry-After': '7'}})}
    );
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('Retry-After'), '7');
    assert.equal((await limited.json()).retryAfter, 7);
  } finally {
    if (prevKey === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = prevKey;
    resetRateLimits();
    await closeCache();
  }
});

test('api/health.mjs matches shared healthPayload structure', async () => {
  resetRateLimits();
  const res = await healthRoute.fetch(new Request(origin + '/api/health'));
  assert.equal(res.status, 200);
  const fromRoute = await res.json();
  const direct = await healthPayload();
  assert.equal(fromRoute.ok, direct.ok);
  assert.deepEqual(Object.keys(fromRoute.services).sort(), Object.keys(direct.services).sort());
  resetRateLimits();
});

test('validateCapsulePayload validates audio, anchor shape, theme, and target rules', () => {
  const cid = id();
  const wrap = (note, extra = {}) => ({packet: JSON.stringify({format: 'bm1', id: cid, from: 'Rani', body: 'Note', ...note}), ...extra});

  // Valid themed capsule
  const themed = validateCapsulePayload(wrap({theme: 'quiet'}), cid);
  assert.equal(themed.theme, 'quiet');
  assert.equal(themed.replyTo, null);
  assert.equal(themed.bookId, null);

  // Valid anchored capsule strips extra properties from anchor
  const anchored = validateCapsulePayload(wrap({
    anchor: {book: 'tea', page: 0, paragraph: 1, start: 0, end: 5, line: 'Hello', extra: 'drop-me'}
  }), cid);
  assert.equal(anchored.bookId, 'tea');
  assert.equal(JSON.parse(anchored.packet).anchor.extra, undefined);

  // Valid voice capsule
  const voice = validateCapsulePayload(wrap({
    body: '', audio: 'data:audio/webm;base64,YWJj', theme: 'included'
  }), cid);
  assert.equal(JSON.parse(voice.packet).audio, 'data:audio/webm;base64,YWJj');

  // Valid reply capsule
  const parentId = id();
  const reply = validateCapsulePayload(wrap({replyTo: parentId}), cid);
  assert.equal(reply.replyTo, parentId);
  assert.equal(reply.box, 'open');

  // Invalid audio URLs / non-audio MIME types
  assert.throws(() => validateCapsulePayload(wrap({theme: 'quiet', audio: 'https://evil.example/a.mp3'}), cid));
  assert.throws(() => validateCapsulePayload(wrap({theme: 'quiet', audio: 'data:text/html;base64,YWJj'}), cid));
  assert.throws(() => validateCapsulePayload(wrap({theme: 'quiet', audio: 'data:audio/webm;base64,***'}), cid));

  // Invalid anchors
  assert.throws(() => validateCapsulePayload(wrap({anchor: {book: '../bad', page: 0, line: 'Hello'}}), cid));
  assert.throws(() => validateCapsulePayload(wrap({anchor: {book: 'tea', page: -1, line: 'Hello'}}), cid));
  assert.throws(() => validateCapsulePayload(wrap({anchor: {book: 'tea', page: 0, start: 0, end: 10, line: 'Hi'}}), cid));

  // Unknown theme or missing target
  assert.throws(() => validateCapsulePayload(wrap({theme: 'unknown'}), cid));
  assert.throws(() => validateCapsulePayload(wrap({}), cid));
});

test('sharesRequest enforces same-origin CSRF on POST and UUID check on GET', async () => {
  resetRateLimits();
  const cross = await sharesRequest(new Request(origin + '/api/shares', {
    method: 'POST',
    headers: {Origin: 'https://evil.example', 'X-BM-Request': '1', 'Content-Type': 'application/json'},
    body: '{}'
  }));
  assert.equal(cross.status, 403);

  const missingHeader = await sharesRequest(new Request(origin + '/api/shares', {
    method: 'POST',
    headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: '{}'
  }));
  assert.equal(missingHeader.status, 403);

  const badGet = await sharesRequest(new Request(origin + '/api/shares/not-a-uuid', {method: 'GET'}));
  assert.equal(badGet.status, 400);

  const {parseSharePacket} = await import('../backend/shares.mjs');
  const {encryptPacket, decryptPacket} = await import('../shared/crypto.js');
  const {bookPacket} = await import('../shared/exchange.js');
  const plain = bookPacket({id: id(), title: 'Private Story', scenes: [['A secret line.']]}, []);
  const enc = await encryptPacket(plain);
  const accepted = parseSharePacket(enc.envelope);
  assert.equal(accepted.isEncrypted, true);
  assert.equal(accepted.canonical.includes('Private Story'), false);
  assert.equal(await decryptPacket(accepted.canonical, {key: enc.key}), plain);
  assert.throws(() => parseSharePacket(JSON.stringify({format: 'bm-enc-1', alg: 'AES-256-GCM', iv: 'bad', ct: 'bad'})));
  assert.throws(() => parseSharePacket(JSON.stringify({...JSON.parse(enc.envelope), kdf: {name: 'PBKDF2-SHA256'}})));
  resetRateLimits();
});

test('libraryRequest and capsulesRequest enforce config, method, and auth gates', async () => {
  resetRateLimits();
  const prevDb = process.env.DATABASE_URL;
  const prevGoogle = process.env.BM_GOOGLE_CLIENT_ID;
  delete process.env.DATABASE_URL;

  try {
    assert.equal((await libraryRequest(new Request(origin + '/api/library'))).status, 503);
    assert.equal((await capsulesRequest(new Request(origin + '/api/capsules'))).status, 503);

    process.env.DATABASE_URL = 'postgres://localhost/unused';
    process.env.BM_GOOGLE_CLIENT_ID = 'client-id.apps.googleusercontent.com';

    assert.equal((await libraryRequest(new Request(origin + '/api/library', {method: 'POST'}))).status, 405);
    assert.equal((await libraryRequest(new Request(origin + '/api/library'))).status, 401);
    assert.equal((await capsulesRequest(new Request(origin + '/api/capsules', {method: 'POST'}))).status, 405);
    assert.equal((await capsulesRequest(new Request(origin + '/api/capsules'))).status, 401);
  } finally {
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
    if (prevGoogle === undefined) delete process.env.BM_GOOGLE_CLIENT_ID;
    else process.env.BM_GOOGLE_CLIENT_ID = prevGoogle;
    resetRateLimits();
  }
});

test('memory cache enforces per-entry and total byte caps with LRU eviction', async () => {
  await closeCache();
  const prevRedis = process.env.REDIS_URL;
  delete process.env.REDIS_URL;

  try {
    // Entry exceeding MAX_MEMORY_ENTRY_BYTES is rejected cleanly
    const tooBig = 'a'.repeat(MAX_MEMORY_ENTRY_BYTES + 1);
    assert.equal(await cacheSet('oversized', tooBig, 60), false);
    assert.equal(await cacheGet('oversized'), null);

    // Fill past MAX_MEMORY_BYTES using 3 MB chunks (6 * 3 MB = 18 MB > 16 MB)
    const chunk = 'b'.repeat(3 * 1024 * 1024);
    for (let i = 0; i < 6; i++) {
      assert.equal(await cacheSet(`big:${i}`, chunk, 60), true);
    }
    const status = await cacheStatus();
    assert(status.bytes <= MAX_MEMORY_BYTES, `expected ${status.bytes} <= ${MAX_MEMORY_BYTES}`);
    // Oldest entry evicted, newest preserved
    assert.equal(await cacheGet('big:0'), null);
    assert.equal((await cacheGet('big:5'))?.length, chunk.length);
  } finally {
    if (prevRedis === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = prevRedis;
    await closeCache();
  }
});

test('connectGoogle handles granular OAuth consent without discarding valid identity sign-in', async () => {
  const {connectGoogle, disconnect, hasGoogleDriveScope, listBackups} = await import('../client/lib/cloud.js');
  const prevWindow = globalThis.window;
  const prevFetch = globalThis.fetch;
  let nextResponse = null;
  let capturedConfig = null;
  let capturedPrompt = null;

  globalThis.window = {
    google: {
      accounts: {
        oauth2: {
          initTokenClient(config) {
            capturedConfig = config;
            return {
              requestAccessToken(opts) {
                capturedPrompt = opts;
                config.callback(nextResponse);
              }
            };
          },
          hasGrantedAllScopes(res, scope) {
            return typeof res.scope === 'string' && res.scope.split(/\s+/).includes(scope);
          }
        }
      }
    }
  };
  globalThis.fetch = async url => {
    if (String(url).includes('userinfo')) {
      return Response.json({sub: 'u1', email: 'reader@example.com', name: 'Rani'});
    }
    throw Error('Unexpected fetch: ' + url);
  };

  try {
    // 1. User approves Google sign-in (identity scopes) but leaves Drive checkbox unchecked.
    nextResponse = {access_token: 'tok-id-only', expires_in: 3600, scope: 'openid https://www.googleapis.com/auth/userinfo.email'};
    const user = await connectGoogle('client-123');
    assert.equal(capturedConfig.include_granted_scopes, true);
    assert.equal(capturedPrompt.prompt, 'select_account');
    assert.equal(user.email, 'reader@example.com');
    assert.equal(hasGoogleDriveScope(), false);

    // Drive API calls fail cleanly with DRIVE_SCOPE_REQUIRED instead of disconnecting the user.
    await assert.rejects(() => listBackups('google'), err => err.code === 'DRIVE_SCOPE_REQUIRED');

    // 2. When Drive is explicitly required and still unchecked, surface actionable error and use consent prompt on hint.
    await assert.rejects(
      () => connectGoogle('client-123', 'reader@example.com', {requireDrive: true}),
      err => err.code === 'DRIVE_SCOPE_REQUIRED' && /checkbox/i.test(err.message)
    );
    assert.equal(capturedPrompt.prompt, 'consent');

    // 3. When Drive checkbox IS ticked, hasGoogleDriveScope() becomes true.
    nextResponse = {
      access_token: 'tok-with-drive',
      expires_in: 3600,
      scope: 'openid https://www.googleapis.com/auth/drive.file'
    };
    await connectGoogle('client-123', 'reader@example.com', {requireDrive: true});
    assert.equal(hasGoogleDriveScope(), true);

    // 4. Actual access_denied reports cancellation rather than falsely claiming Drive was declined.
    nextResponse = {error: 'access_denied'};
    await assert.rejects(() => connectGoogle('client-123'), /cancelled/i);
  } finally {
    disconnect('google');
    globalThis.window = prevWindow;
    globalThis.fetch = prevFetch;
  }
});
