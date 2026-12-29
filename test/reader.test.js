import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {originals, themes} from '../shared/stories.js';
import {seed, id, packet, readPacket, receive, segment, validTheme, readScene, verifiedEvidence, due, dayMs} from '../shared/core.js';
import {sarvam, createApp} from '../backend/server.mjs';
import {cacheGet, cacheSet, cacheDel, cacheGetJson, cacheStatus, closeCache} from '../backend/cache.mjs';
import {checkRateLimit, clientIpFromNode, resetRateLimits} from '../backend/rate-limit.mjs';

const note = {id: id(), from: 'Rani', body: 'நினைவிருக்கா? Remember the seat?', theme: 'included', box: 'outgoing'};

test('each theme is reachable and every scene is tagged consistently', () => {
  const seen = new Set();
  for (const b of originals) {
    assert.equal(b.scenes.length, b.tags.length);
    for (const tags of b.tags) for (const t of tags) { assert(validTheme(t)); seen.add(t); }
    assert.equal(b.quiz.length, 3);
  }
  assert.deepEqual(seen, new Set(Object.keys(themes)));
});

test('same hidden note opens at three different locations without matching earlier words', () => {
  assert.deepEqual(seed().notes, []);
  assert.deepEqual(seed().books, []);
  const n = {box: 'waiting', theme: 'quiet'};
  assert.deepEqual(originals.map(b => b.tags.findIndex((tags, i) => readScene(n, b, i, tags)) + 1), [3, 3, 2]);
  for (const b of originals) for (const [i, t] of b.tags.entries()) {
    assert.equal(readScene({...n, box: 'open'}, b, i, t), false);
    assert.equal(readScene(note, b, i, t), false);
  }
});

test('every pin opens only on its own scene, including across story boundaries', () => {
  let checked = 0;
  for (const b of originals) for (const [i, lines] of b.scenes.entries()) for (const line of lines) {
    const n = readPacket(packet({...note, theme: undefined, anchor: {book: b.id, page: i, line}}));
    for (const other of originals) for (const [j, t] of other.tags.entries()) {
      assert.equal(readScene(n, other, j, t), other.id === b.id && i === j);
      checked++;
    }
  }
  assert(checked > 400);
});

test('reading progress supports a next-day recall prompt', () => {
  assert(!due({}, dayMs * 5));
  assert(!due({finished: 1}, dayMs));
  assert(due({finished: 1}, dayMs + 1));
  assert(!due({finished: 1, reviewed: dayMs}, dayMs + 1));
});

test('pasted text respects paragraph boundaries and the model input limit', () => {
  const s = 'பள்ளிக்கூடம். Chennai! '.repeat(190);
  const out = segment(s + '\n\n' + s);
  assert(out.length > 2);
  assert(out.every(a => a.join('\n\n').length < 1250));
  assert.deepEqual(segment('A\n\nB\r\n\r\nC'), [['A', 'B', 'C']]);
  assert.throws(() => segment('x'.repeat(1000)));
});

test('packet round-trip omits progress and playback state, preserves supplied bytes', () => {
  const n = {...note, audio: 'data:audio/webm;base64,YWJj', where: 'Secret', foundOn: 3, rev: 1};
  const raw = packet(n), m = readPacket(raw);
  assert(!raw.includes('Secret'));
  assert.equal(m.box, 'waiting');
  assert.equal(m.audio, n.audio);
  assert.equal(m.body, n.body);
  assert.throws(() => receive([m], m));
  assert.equal(receive([note], m).length, 2);
});

test('replies require the corresponding original on this device', () => {
  const reply = readPacket(packet({...note, id: id(), replyTo: note.id}));
  assert.equal(reply.box, 'open');
  assert.throws(() => receive([], reply));
  assert.equal(receive([note], reply).length, 2);
});

test('malformed capsules and unsupported media are rejected', () => {
  for (const extra of [{theme: 'constructor'}, {theme: '__proto__'}, {from: 1}, {audio: 'https://example.com/a.mp3'}, {id: '123'}, {body: 'a'.repeat(651)}, {audio: 'data:text/html;base64,YWJj'}, {anchor: {book: 'tea', page: 1, line: 'made up'}}]) {
    assert.throws(() => readPacket(JSON.stringify({format: 'bm1', ...note, ...extra})));
  }
  for (const bad of ['{}', 'null', '[1', 'x'.repeat(2200001)]) assert.throws(() => readPacket(bad));
});

test('evidence must include a real excerpt and a supported category', () => {
  const line = 'He slipped the ticket under my book.';
  assert.equal(verifiedEvidence({theme: 'none', quote: line}, line), null);
  assert.equal(verifiedEvidence({theme: 'quiet', quote: 'paid quietly'}, line), null);
  assert.equal(verifiedEvidence({theme: 'quiet', quote: '    '}, line), null);
  assert.equal(verifiedEvidence({theme: 'quiet', quote: 'the ticket'}, line).theme, 'quiet');
});

test('Saaras adapter builds expected form and reads a mixed-language transcript', async () => {
  const result = await sarvam('/api/transcribe', Buffer.from('test-only'), 'audio/webm', 'test-key', async (url, options) => {
    assert.equal(url, 'https://api.sarvam.ai/speech-to-text');
    assert.equal(options.headers['api-subscription-key'], 'test-key');
    assert.equal(options.body.get('mode'), 'codemix');
    assert.equal(options.body.get('model'), 'saaras:v4');
    assert.equal(options.body.get('file').type, 'audio/webm');
    assert.equal(options.body.get('language_code'), 'unknown');
    return Response.json({transcript: note.body});
  });
  assert.equal(result.transcript, note.body);
  assert.equal(result.costing, undefined);
});

test('105B adapter limits outbound content, checks literal evidence and ignores unexpected fields', async () => {
  const text = 'Rani quietly kept a seat for me.';
  const payload = Buffer.from(JSON.stringify({kind: 'scene', text, notes: [note], future: 'forbidden'}));
  for (const quote of ['kept a seat', 'imagined content']) {
    const result = await sarvam('/api/theme', payload, 'application/json', 'test-key', async (url, options) => {
      assert(!options.body.includes('forbidden'));
      assert(!options.body.includes('நினைவிருக்கா'));
      assert.equal(url, 'https://api.sarvam.ai/v2/chat/completions');
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'sarvam-105b');
      assert.equal(body.reasoning_effort, 'high');
      assert.equal(body.response_format.type, 'json_schema');
      return Response.json({choices: [{message: {content: JSON.stringify({theme: 'included', quote, extra: 'hidden'})}}]});
    });
    assert.deepEqual(result.match, quote === 'kept a seat' ? {theme: 'included', quote} : null);
    assert.equal(result.costing, undefined);
  }
});

test('adapter errors cannot echo the key or upstream body', async () => {
  await assert.rejects(sarvam('/api/transcribe', Buffer.from('stub'), 'audio/mp4', 'test-key', async () => new Response('test-key', {status: 429})), e => !e.message.includes('test-key') && e.status === 429 && e.retryAfter === 30);
  await assert.rejects(sarvam('/api/transcribe', Buffer.from('stub'), 'audio/mp4', 'test-key', async () => new Response('test-key', {status: 403})), e => !e.message.includes('test-key') && e.message.includes('Check the key'));
  await assert.rejects(sarvam('/api/theme', Buffer.from('{}'), 'application/json', 'test-key'), e => e.status === 400);
});

async function withApp(key, fn, extra = {}) {
  const app = createApp({apiKey: key, transport: async () => Response.json({transcript: 'file received'}), oauth: {}, ...extra});
  await new Promise(ok => app.listen(0, '127.0.0.1', ok));
  try { await fn('http://127.0.0.1:' + app.address().port); }
  finally { app.close(); }
}

test('client files, favicon, and /api/health work without a key; server code stays outside static root', async () => {
  await withApp('', async root => {
    assert.deepEqual(await (await fetch(root + '/api/status')).json(), {available: false});
    const health = await (await fetch(root + '/api/health')).json();
    assert.equal(health.ok, true);
    assert.equal(health.services.cache.connected, true);
    for (const file of ['/', '/ui.js', '/favicon.svg', '/favicon.ico', '/style.css', '/art/stories.webp', '/art/flight.webp', '/art/valley.webp', '/art/FigtreeVariable.woff2', '/pdf/pdf.min.mjs', '/pdf/pdf.worker.min.mjs']) {
      assert.equal((await fetch(root + file)).status, 200, file);
    }
    const ico = await fetch(root + '/favicon.ico');
    assert.equal(ico.headers.get('content-type'), 'image/svg+xml');
    for (const file of ['/.env', '/backend/server.mjs', '/package.json', '/art/../.env']) {
      assert.equal((await fetch(root + file)).status, 404);
    }
    assert.equal((await fetch(root + '/api/theme', {method: 'POST', headers: {Origin: root, 'x-bm-request': '1'}})).status, 503);
  });
});

test('only local same-origin posts reach configured adapter', async () => {
  await withApp('unit-test-only', async root => {
    const headers = {'x-bm-request': '1', 'content-type': 'audio/webm'};
    const call = origin => fetch(root + '/api/transcribe', {method: 'POST', headers: {...headers, origin}, body: 'stub'});
    assert.equal((await call('https://example.org')).status, 403);
    assert.equal((await call(root)).status, 200);
    assert.equal((await fetch(root + '/api/transcribe', {method: 'POST', headers: {...headers, origin: root}, body: Buffer.alloc(1500001)})).status, 413);
  });
});

test('no credential value is required in browser source files', async () => {
  for (const file of ['client/app.js', 'public/index.html', 'shared/core.js', 'shared/stories.js']) {
    const s = await readFile(file, 'utf8');
    assert(!s.includes('SARVAM_API_KEY'));
    assert(!s.includes('api-subscription-key'));
  }
});

test('author connection checks send only built-in samples and report independent model access', async () => {
  const sent = [];
  const app = createApp({
    apiKey: 'test-key',
    oauth: {},
    transport: async (url, {body}) => {
      sent.push(url);
      if (body instanceof FormData) {
        const file = body.get('file');
        assert.equal(file.type, 'audio/mpeg');
        assert(file.size > 1000);
        return Response.json({transcript: 'There is room on the bus.'});
      }
      const request = JSON.parse(body);
      const {text} = JSON.parse(request.messages.at(-1).content);
      assert(text.includes('made room for me'));
      return Response.json({choices: [{message: {content: JSON.stringify({theme: 'included', quote: 'made room for me'})}}]});
    }
  });
  await new Promise(ok => app.listen(0, '127.0.0.1', ok));
  const root = 'http://127.0.0.1:' + app.address().port;
  const check = (model, origin = root, body) => fetch(root + '/api/sarvam/check/' + model, {
    method: 'POST', headers: {Origin: origin, 'X-BM-Request': '1'}, body
  });
  try {
    assert.equal((await check('saaras', 'https://example.test')).status, 403);
    assert.equal((await check('saaras', root, 'private text')).status, 413);
    assert.equal(sent.length, 0);
    assert.deepEqual(await (await check('saaras')).json(), {transcript: 'There is room on the bus.'});
    assert.deepEqual(await (await check('105b')).json(), {match: {theme: 'included', quote: 'made room for me'}});
    assert.equal(sent.length, 2);
  } finally { app.close(); }
});

test('server exposes backend-configured OAuth IDs in /api/cloud-config and cache layer handles hit/miss/del', async () => {
  await withApp('', async root => {
    const config = await (await fetch(root + '/api/cloud-config')).json();
    assert.equal(config.oauth.google, '123-abc.apps.googleusercontent.com');
    assert.equal(config.oauth.dropbox, 'dbxkey123');
  }, {oauth: {google: '123-abc.apps.googleusercontent.com', dropbox: 'dbxkey123'}});

  await cacheSet('unit:test', {ok: true}, 30);
  assert.deepEqual(await cacheGetJson('unit:test'), {ok: true});
  await cacheDel('unit:test');
  assert.equal(await cacheGet('unit:test'), null);
  const st = await cacheStatus();
  assert.equal(st.connected, true);
  assert(st.hits >= 1);
  assert(st.misses >= 1);
  await closeCache();
});

test('sliding-window rate limiter prevents bursts, isolates keys, and sets Retry-After headers', async () => {
  resetRateLimits();
  const t0 = 1_700_000_000_000;
  // Consume 3/3 in window.
  for (let i = 0; i < 3; i++) {
    const r = await checkRateLimit('sarvam', 'user-a', {limit: 3, windowSeconds: 60, nowMs: t0 + i * 100});
    assert.equal(r.allowed, true);
    assert.equal(r.remaining, 2 - i);
  }
  // 4th request denied with positive retryAfter.
  const denied = await checkRateLimit('sarvam', 'user-a', {limit: 3, windowSeconds: 60, nowMs: t0 + 1000});
  assert.equal(denied.allowed, false);
  assert.equal(denied.remaining, 0);
  assert(denied.retryAfter >= 58 && denied.retryAfter <= 60);

  // Different key unaffected.
  const other = await checkRateLimit('sarvam', 'user-b', {limit: 3, windowSeconds: 60, nowMs: t0 + 1000});
  assert.equal(other.allowed, true);

  // Still blocked 59s later (true sliding window — no fixed-window reset burst).
  const stillBlocked = await checkRateLimit('sarvam', 'user-a', {limit: 3, windowSeconds: 60, nowMs: t0 + 59_000});
  assert.equal(stillBlocked.allowed, false);

  // Oldest event expires at +60_001ms, allowing exactly one request.
  const recovered = await checkRateLimit('sarvam', 'user-a', {limit: 3, windowSeconds: 60, nowMs: t0 + 60_001});
  assert.equal(recovered.allowed, true);

  // Cache churn does not evict rate-limit state.
  await cacheSet('churn:1', 'x', 60);
  const blockedAgain = await checkRateLimit('sarvam', 'user-a', {limit: 3, windowSeconds: 60, nowMs: t0 + 60_050});
  assert.equal(blockedAgain.allowed, false);

  // Spoofed X-Forwarded-For ignored without TRUST_PROXY.
  const prevTrust = process.env.TRUST_PROXY;
  delete process.env.TRUST_PROXY;
  assert.equal(
    clientIpFromNode({headers: {'x-forwarded-for': '1.2.3.4'}, socket: {remoteAddress: '127.0.0.1'}}),
    '127.0.0.1'
  );
  process.env.TRUST_PROXY = '1';
  assert.equal(
    clientIpFromNode({headers: {'x-forwarded-for': '1.2.3.4, 10.0.0.1'}, socket: {remoteAddress: '127.0.0.1'}}),
    '1.2.3.4'
  );
  if (prevTrust === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = prevTrust;

  // Verify HTTP headers on live app endpoint including 429 + Retry-After on sarvam-check (limit 6/min).
  resetRateLimits();
  await withApp('test-key', async root => {
    const res1 = await fetch(root + '/api/cloud-config');
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('ratelimit-limit'), '120');
    assert.equal(res1.headers.get('ratelimit-policy'), '120;w=60');
    assert(Number(res1.headers.get('ratelimit-remaining')) < 120);

    let lastStatus = 0;
    let lastRetry = null;
    for (let i = 0; i < 7; i++) {
      const r = await fetch(root + '/api/sarvam/check/saaras', {
        method: 'POST',
        headers: {Origin: root, 'X-BM-Request': '1'}
      });
      lastStatus = r.status;
      lastRetry = r.headers.get('retry-after');
    }
    assert.equal(lastStatus, 429);
    assert(Number(lastRetry) >= 1);
  });
  resetRateLimits();
  await closeCache();
});

test('/api/capsules returns 503 when DATABASE_URL is unset and 401/405 when configured without auth', async () => {
  const prevDb = process.env.DATABASE_URL;
  const prevGoogle = process.env.BM_GOOGLE_CLIENT_ID;
  delete process.env.DATABASE_URL;
  await withApp('', async root => {
    const res = await fetch(root + '/api/capsules');
    assert.equal(res.status, 503);
  });

  process.env.DATABASE_URL = 'postgres://localhost/test-unused';
  process.env.BM_GOOGLE_CLIENT_ID = '123-abc.apps.googleusercontent.com';
  try {
    await withApp('', async root => {
      assert.equal((await fetch(root + '/api/capsules')).status, 401);
      assert.equal((await fetch(root + '/api/capsules', {method: 'POST'})).status, 405);
    });
  } finally {
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
    if (prevGoogle === undefined) delete process.env.BM_GOOGLE_CLIENT_ID;
    else process.env.BM_GOOGLE_CLIENT_ID = prevGoogle;
  }
  resetRateLimits();
  await closeCache();
});

test('Sarvam text and voice translation supports Sarvam Translate v1 caching and Saaras translate chaining', async () => {
  let calls = 0;
  const mockTransport = async (url, options) => {
    calls++;
    if (url === 'https://api.sarvam.ai/translate') {
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'sarvam-translate:v1');
      assert.equal(body.source_language_code, 'ta-IN');
      assert.equal(body.target_language_code, 'hi-IN');
      return Response.json({translated_text: 'मुझे अपनी जगह मिली।', source_language_code: 'ta-IN'});
    }
    if (url === 'https://api.sarvam.ai/speech-to-text') {
      const mode = options.body.get('mode');
      return Response.json({transcript: mode === 'translate' ? 'English voice translation.' : 'நான் இங்கே இருக்கிறேன்.'});
    }
    throw Error('Unexpected URL ' + url);
  };

  // Text translation + cache hit on repeat
  const first = await sarvam('/api/translate', Buffer.from(JSON.stringify({text: 'எனக்கு இடம் கிடைத்தது.', target: 'hi-IN'})), 'application/json', 'k', mockTransport);
  assert.equal(first.translatedText, 'मुझे अपनी जगह मिली।');
  assert.equal(first.model, 'sarvam-translate:v1');
  assert.equal(calls, 1);
  const second = await sarvam('/api/translate', Buffer.from(JSON.stringify({text: 'எனக்கு இடம் கிடைத்தது.', target: 'hi-IN'})), 'application/json', 'k', mockTransport);
  assert.equal(second.cached, true);
  assert.equal(calls, 1);

  // Same-language inferred source short-circuits without hitting Sarvam (prevents 400 error)
  const sameLang = await sarvam('/api/translate', Buffer.from(JSON.stringify({text: 'Hi', target: 'en-IN'})), 'application/json', 'k', async () => {
    throw Error('Should not call Sarvam for same-language text');
  });
  assert.equal(sameLang.translatedText, 'Hi');
  assert.equal(sameLang.sourceLanguage, 'en-IN');
  assert.equal(sameLang.targetLanguage, 'en-IN');

  // Explicit code-mixed mode falls back cleanly to mayura:v1
  const codeMixed = await sarvam('/api/translate', Buffer.from(JSON.stringify({text: 'Hello friend', target: 'ta-IN', mode: 'code-mixed'})), 'application/json', 'k', async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'mayura:v1');
    assert.equal(body.mode, 'code-mixed');
    return Response.json({translated_text: 'ஹலோ நண்பா', source_language_code: 'en-IN'});
  });
  assert.equal(codeMixed.model, 'mayura:v1');

  // Direct voice -> English via saaras:v4 translate mode
  const enVoice = await sarvam('/api/transcribe', Buffer.from('audio'), 'audio/webm', 'k', mockTransport, {mode: 'translate', target: 'en-IN'});
  assert.equal(enVoice.transcript, 'English voice translation.');

  // Voice -> Hindi chains saaras:v4 codemix + sarvam-translate:v1
  const hiVoice = await sarvam('/api/transcribe', Buffer.from('audio'), 'audio/webm', 'k', async (url, options) => {
    if (url === 'https://api.sarvam.ai/speech-to-text') {
      assert.equal(options.body.get('mode'), 'codemix');
      return Response.json({transcript: 'வணக்கம் நண்பா.'});
    }
    const body = JSON.parse(options.body);
    assert.equal(body.target_language_code, 'hi-IN');
    return Response.json({translated_text: 'नमस्ते दोस्त।', source_language_code: 'ta-IN'});
  }, {mode: 'translate', target: 'hi-IN'});
  assert.equal(hiVoice.transcript, 'नमस्ते दोस्त।');
  assert.equal(hiVoice.originalTranscript, 'வணக்கம் நண்பா.');

  // Multi-paragraph scenes > 420 chars split into parallel batches with preserved order
  let batchCalls = 0;
  const multiScene = Array.from({length: 4}, (_, i) => `Paragraph ${i + 1}: ` + 'Reading together across pages. '.repeat(6).trim()).join('\n\n');
  assert(multiScene.length > 600);
  const batched = await sarvam(
    '/api/translate',
    Buffer.from(JSON.stringify({text: multiScene, target: 'ta-IN'})),
    'application/json',
    'k',
    async (url, options) => {
      batchCalls++;
      const body = JSON.parse(options.body);
      return Response.json({translated_text: 'TA:' + body.input, source_language_code: 'en-IN'});
    }
  );
  assert(batchCalls >= 2, 'expected parallel batches for long multi-paragraph scene');
  assert.equal(batched.paragraphs.length, 4);
  assert(batched.paragraphs[0].startsWith('TA:Paragraph 1:'));

  // Invalid target language rejected
  await assert.rejects(
    sarvam('/api/translate', Buffer.from(JSON.stringify({text: 'Hello', target: 'xx-XX'})), 'application/json', 'k', mockTransport),
    e => e.status === 400
  );
  await closeCache();
});

test('Sarvam Bulbul v4 Flash text-to-speech synthesizes 48kHz audio with legacy speaker mapping and caching', async () => {
  let calls = 0;
  const mockTransport = async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.sarvam.ai/text-to-speech');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'bulbul:v4-flash');
    assert.equal(body.language_code, 'ta-IN');
    assert.equal(body.speaker, 'ishita_en_stories');
    assert.equal(body.speech_sample_rate, 48000);
    assert(body.temperature >= 0.4 && body.temperature <= 1);
    assert.equal(body.output_audio_codec, 'mp3');
    return Response.json({audios: ['SUQzBAAAAAA=']});
  };

  const payload = Buffer.from(JSON.stringify({text: 'வணக்கம் நண்பர்களே.', language: 'ta-IN', speaker: 'priya'}));
  const first = await sarvam('/api/speak', payload, 'application/json', 'k', mockTransport);
  assert.equal(first.audio, 'data:audio/mpeg;base64,SUQzBAAAAAA=');
  assert.equal(first.mime, 'audio/mpeg');
  assert.equal(first.speaker, 'ishita_en_stories');
  assert.equal(calls, 1);

  const second = await sarvam('/api/speak', payload, 'application/json', 'k', mockTransport);
  assert.equal(second.cached, true);
  assert.equal(calls, 1);

  await assert.rejects(
    sarvam('/api/speak', Buffer.from(JSON.stringify({text: 'Hello', language: 'xx-XX'})), 'application/json', 'k', mockTransport),
    e => e.status === 400
  );
  await closeCache();
});

test('reading streak, 7-day history, and stats compute accurately', async () => {
  const {computeStreak, computeReadingStats, recordReadingActivity, dateKey, dayMs} = await import('../shared/core.js');
  const now = new Date(2026, 11, 26, 12, 0, 0).getTime(); // Dec 26, 2026 noon local
  let activity = {days: {}, totalScenes: 0, dailyGoal: 2};

  // Record 3 consecutive days (Dec 24, 25, 26)
  activity = recordReadingActivity(activity, now - 2 * dayMs, 1);
  activity = recordReadingActivity(activity, now - 1 * dayMs, 2);
  activity = recordReadingActivity(activity, now, 2);
  const s1 = computeStreak(activity, now);
  assert.equal(s1.current, 3);
  assert.equal(s1.best, 3);
  assert.equal(s1.todayScenes, 2);
  assert.equal(s1.goalMet, true);
  assert.equal(s1.totalScenes, 5);
  assert.equal(s1.last7Days.length, 7);
  assert.equal(s1.last7Days.at(-1).key, dateKey(now));

  // Forgiving: tomorrow (no reading yet today, read yesterday) keeps streak alive at 3
  const tomorrow = computeStreak(activity, now + dayMs);
  assert.equal(tomorrow.current, 3);
  assert.equal(tomorrow.readToday, false);

  // Two days later without reading breaks current streak, preserves best=3
  const broken = computeStreak(activity, now + 2 * dayMs);
  assert.equal(broken.current, 0);
  assert.equal(broken.best, 3);

  const stats = computeReadingStats({
    books: [{id: 'a', scenes: [['x']]}, {id: 'b', scenes: [['y']]}],
    reading: {a: {page: 1, lastReadAt: now}, b: {finished: now - 1000, lastReadAt: now - 1000}},
    notes: [{box: 'outgoing'}, {box: 'open'}, {box: 'waiting'}],
    activity
  }, now);
  assert.equal(stats.booksCount, 2);
  assert.equal(stats.finishedCount, 1);
  assert.equal(stats.inProgressCount, 1);
  assert.equal(stats.capsulesCreated, 1);
  assert.equal(stats.capsulesDiscovered, 1);
  assert.equal(stats.capsulesWaiting, 1);
  assert.equal(stats.lastReadBookId, 'a');
});

test('Sarvam 105B explains passages with caching and cleans dot leaders before TTS', async () => {
  const {cleanTextForSpeech} = await import('../backend/sarvam.mjs');
  assert.equal(
    cleanTextForSpeech('## 12. Future of Data Systems............ 489\n- [x] Read carefully'),
    '12. Future of Data Systems,\nRead carefully'
  );
  assert.equal(cleanTextForSpeech('Wait... what happened?'), 'Wait… what happened?');
  assert(!cleanTextForSpeech('Chapter 1.......... 12').includes('...'));

  let calls = 0;
  const mockTransport = async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.sarvam.ai/v2/chat/completions');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'sarvam-105b');
    return Response.json({
      choices: [{message: {content: 'Replication keeps copies of data across multiple machines so reads stay fast and faults do not lose data.'}}]
    });
  };

  const payload = Buffer.from(JSON.stringify({
    text: 'The major difference between a thing that might go wrong and a thing that cannot possibly go wrong...',
    language: 'en-IN',
    bookTitle: 'Designing Data-Intensive Applications'
  }));
  const first = await sarvam('/api/explain', payload, 'application/json', 'k', mockTransport);
  assert(first.explanation.includes('Replication'));
  assert.equal(calls, 1);

  const second = await sarvam('/api/explain', payload, 'application/json', 'k', mockTransport);
  assert.equal(second.cached, true);
  assert.equal(calls, 1);

  await assert.rejects(
    sarvam('/api/explain', Buffer.from(JSON.stringify({text: 'Hello', language: 'xx-XX'})), 'application/json', 'k', mockTransport),
    e => e.status === 400
  );
  await closeCache();
});

test('Sarvam /api/translate-and-speak chains translation + 16kHz MP3 TTS in one request with caching', async () => {
  let trCalls = 0;
  let ttsCalls = 0;
  const mockTransport = async (url, options) => {
    const body = JSON.parse(options.body);
    if (url === 'https://api.sarvam.ai/translate') {
      trCalls++;
      return Response.json({translated_text: 'நண்பா வணக்கம்.', source_language_code: 'en-IN'});
    }
    if (url === 'https://api.sarvam.ai/text-to-speech') {
      ttsCalls++;
      assert.equal(body.speech_sample_rate, 48000);
      assert.equal(body.model, 'bulbul:v4-flash');
      assert.equal(body.language_code, 'ta-IN');
      assert.equal(body.text, 'நண்பா வணக்கம்.');
      return Response.json({audios: ['SUQzBAAAAAA=']});
    }
    throw Error('Unexpected URL ' + url);
  };

  const payload = Buffer.from(JSON.stringify({text: 'Hello friend.', target: 'ta-IN', speaker: 'shubh'}));
  const first = await sarvam('/api/translate-and-speak', payload, 'application/json', 'k', mockTransport);
  assert.equal(first.translatedText, 'நண்பா வணக்கம்.');
  assert.equal(first.audio, 'data:audio/mpeg;base64,SUQzBAAAAAA=');
  assert.equal(trCalls, 1);
  assert.equal(ttsCalls, 1);

  const second = await sarvam('/api/translate-and-speak', payload, 'application/json', 'k', mockTransport);
  assert.equal(second.translationCached, true);
  assert.equal(second.audioCached, true);
  assert.equal(trCalls, 1);
  assert.equal(ttsCalls, 1);
  await closeCache();
});

test('Sarvam /api/detect-language and /api/transliterate chunk text, cache results, and validate input', async () => {
  let lidCalls = 0;
  let tlCalls = 0;
  const mockTransport = async (url, options) => {
    const body = JSON.parse(options.body);
    if (url === 'https://api.sarvam.ai/text-lid') {
      lidCalls++;
      assert(typeof body.input === 'string' && body.input.length > 0);
      return Response.json({language_code: 'ta-IN', script_code: 'Taml'});
    }
    if (url === 'https://api.sarvam.ai/transliterate') {
      tlCalls++;
      assert.equal(body.source_language_code, 'ta-IN');
      assert.equal(body.target_language_code, 'en-IN');
      assert(body.input.length <= 900);
      return Response.json({transliterated_text: 'vanakkam ' + tlCalls, source_language_code: 'ta-IN'});
    }
    throw Error('Unexpected URL ' + url);
  };

  // Language detection + cache hit
  const lidPayload = Buffer.from(JSON.stringify({text: 'வணக்கம் நண்பா எப்படி இருக்கிறீர்கள்?'}));
  const lid1 = await sarvam('/api/detect-language', lidPayload, 'application/json', 'k', mockTransport);
  assert.equal(lid1.languageCode, 'ta-IN');
  assert.equal(lid1.scriptCode, 'Taml');
  assert.equal(lidCalls, 1);
  const lid2 = await sarvam('/api/detect-language', lidPayload, 'application/json', 'k', mockTransport);
  assert.equal(lid2.cached, true);
  assert.equal(lidCalls, 1);

  // Transliteration splits oversized paragraphs cleanly while preserving exact paragraph boundaries
  const longPara = 'வணக்கம் '.repeat(130).trim();
  const secondPara = 'நண்பா எப்படி இருக்கிறீர்கள்?';
  const longText = `${longPara}\n\n${secondPara}`;
  assert(longPara.length > 900);
  const tlPayload = Buffer.from(JSON.stringify({text: longText, source: 'ta-IN', target: 'en-IN'}));
  const tl1 = await sarvam('/api/transliterate', tlPayload, 'application/json', 'k', mockTransport);
  assert(tlCalls >= 3);
  assert.equal(tl1.paragraphs.length, 2, 'oversized paragraph must rejoin into one paragraph');
  assert.equal(tl1.transliteratedText.split(/\n{2,}/).length, 2);
  assert(tl1.transliteratedText.includes('vanakkam'));
  const prevCalls = tlCalls;
  const tl2 = await sarvam('/api/transliterate', tlPayload, 'application/json', 'k', mockTransport);
  assert.equal(tl2.cached, true);
  assert.equal(tl2.paragraphs.length, 2);
  assert.equal(tlCalls, prevCalls);

  // Same source & target language returns immediately with zero upstream calls
  const same = await sarvam('/api/transliterate', Buffer.from(JSON.stringify({text: 'Hello\n\nWorld', source: 'en-IN', target: 'en-IN'})), 'application/json', 'k', mockTransport);
  assert.deepEqual(same.paragraphs, ['Hello', 'World']);
  assert.equal(tlCalls, prevCalls);

  // Reject invalid language code
  await assert.rejects(
    sarvam('/api/transliterate', Buffer.from(JSON.stringify({text: 'abc', source: 'xx-XX', target: 'en-IN'})), 'application/json', 'k', mockTransport),
    e => e.status === 400
  );
  await closeCache();
});

test('Sarvam Instant Voice Cloning and Vision OCR routes validate inputs, cache audio, and parse job results', async () => {
  let cloneCalls = 0;
  let ocrStatusCalls = 0;
  const voiceId = 'svc-12345678-1234-1234-1234-1234567890ab';
  const fakeMp3 = Buffer.from('fake-mp3-audio').toString('base64');

  const mockTransport = async (url, options = {}) => {
    if (url === 'https://api.sarvam.ai/voices' && options.method === 'GET') {
      return Response.json({data: [{id: voiceId, name: 'Amma', language: 'ta-IN', status: 'active'}]});
    }
    if (url === 'https://api.sarvam.ai/voices/create' && options.method === 'POST') {
      assert(options.body instanceof FormData);
      assert.equal(options.body.get('name'), 'Amma');
      assert.equal(options.body.get('language'), 'ta-IN');
      return Response.json({status: 'success', data: {id: voiceId, name: 'Amma', language: 'ta-IN', status: 'active'}});
    }
    if (url === 'https://api.sarvam.ai/voices/clone' && options.method === 'POST') {
      cloneCalls++;
      const body = JSON.parse(options.body);
      assert.equal(body.voice_id, voiceId);
      assert.equal(body.output_audio_codec, 'mp3');
      assert.equal(body.speech_sample_rate, 24000);
      return Response.json({audios: [fakeMp3]});
    }
    if (url === `https://api.sarvam.ai/voices/delete/${voiceId}` && options.method === 'DELETE') {
      return new Response(null, {status: 204});
    }
    if (url === 'https://api.sarvam.ai/doc-ai/v1/job/parse' && options.method === 'POST') {
      assert(options.body instanceof FormData);
      assert.equal(options.body.get('output_format'), 'md');
      assert.equal(options.body.get('content_type'), 'handwritten');
      return Response.json({job_id: 'job_abc12345', status: 'pending'});
    }
    if (url === 'https://api.sarvam.ai/doc-ai/v1/job/job_abc12345/status' && options.method === 'GET') {
      ocrStatusCalls++;
      return Response.json({job_id: 'job_abc12345', status: ocrStatusCalls === 1 ? 'running' : 'completed', usage: {pages_total: 2, pages_processed: ocrStatusCalls}});
    }
    if (url === 'https://api.sarvam.ai/doc-ai/v1/job/job_abc12345/results' && options.method === 'GET') {
      return Response.json({pages: [{blocks: [{text: '# Chapter One'}, {text: 'Scanned Tamil prose.'}]}]});
    }
    throw Error('Unexpected URL ' + url);
  };

  // Voice list, create, clone (cached), delete
  const listed = await sarvam('/api/voices/list', Buffer.from('{}'), 'application/json', 'k', mockTransport);
  assert.equal(listed.voices.length, 1);
  assert.equal(listed.voices[0].id, voiceId);

  const created = await sarvam('/api/voices/create', Buffer.from('wav-bytes'), 'audio/wav', 'k', mockTransport, {name: 'Amma', language: 'ta-IN'});
  assert.equal(created.voice.name, 'Amma');

  const clonePayload = Buffer.from(JSON.stringify({text: 'Hello from a custom voice.', voiceId, language: 'ta-IN'}));
  const c1 = await sarvam('/api/voices/clone', clonePayload, 'application/json', 'k', mockTransport);
  assert.equal(c1.mime, 'audio/mpeg');
  assert(c1.audio.startsWith('data:audio/mpeg;base64,'));
  assert.equal(cloneCalls, 1);
  const c2 = await sarvam('/api/voices/clone', clonePayload, 'application/json', 'k', mockTransport);
  assert.equal(c2.cached, true);
  assert.equal(cloneCalls, 1);

  const deleted = await sarvam('/api/voices/delete', Buffer.from(JSON.stringify({voiceId})), 'application/json', 'k', mockTransport);
  assert.equal(deleted.deleted, true);

  await assert.rejects(
    sarvam('/api/voices/delete', Buffer.from(JSON.stringify({voiceId: '../bad'})), 'application/json', 'k', mockTransport),
    e => e.status === 400
  );

  // Vision OCR start, poll running, poll completed -> auto fetch results
  const started = await sarvam('/api/ocr/parse', Buffer.from('png-bytes'), 'image/png', 'k', mockTransport, {
    filename: 'page1.png', language: 'ta-IN', contentType: 'handwritten'
  });
  assert.equal(started.jobId, 'job_abc12345');

  const running = await sarvam('/api/ocr/status', Buffer.from(JSON.stringify({jobId: 'job_abc12345'})), 'application/json', 'k', mockTransport);
  assert.equal(running.status, 'running');
  assert.equal(running.text, '');

  const done = await sarvam('/api/ocr/status', Buffer.from(JSON.stringify({jobId: 'job_abc12345'})), 'application/json', 'k', mockTransport);
  assert.equal(done.status, 'completed');
  assert.equal(done.text, '# Chapter One\n\nScanned Tamil prose.');

  await assert.rejects(
    sarvam('/api/ocr/parse', Buffer.from('bad'), 'text/plain', 'k', mockTransport),
    e => e.status === 415
  );
  await assert.rejects(
    sarvam('/api/ocr/status', Buffer.from(JSON.stringify({jobId: '../evil'})), 'application/json', 'k', mockTransport),
    e => e.status === 400
  );

  // Beta access 403 surfaces clean message without leaking key
  await assert.rejects(
    sarvam('/api/voices/list', Buffer.from('{}'), 'application/json', 'secret-key', async () => new Response('secret-key', {status: 403})),
    e => e.status === 403 && /beta access/i.test(e.message) && !e.message.includes('secret-key')
  );

  // Story recap (spoiler-free summary, cached)
  let recapCalls = 0;
  const recapPayload = Buffer.from(JSON.stringify({text: 'Rani sat by the window on the evening train.', language: 'en-IN', bookTitle: 'The Window Seat'}));
  const rc1 = await sarvam('/api/recap', recapPayload, 'application/json', 'k', async (url, options) => {
    recapCalls++;
    assert.equal(url, 'https://api.sarvam.ai/v2/chat/completions');
    return Response.json({choices: [{message: {content: 'Rani found a quiet seat by the window as the evening train pulled out.'}}]});
  });
  assert(rc1.recap.includes('Rani'));
  assert.equal(recapCalls, 1);
  const rc2 = await sarvam('/api/recap', recapPayload, 'application/json', 'k', async () => { recapCalls++; return Response.json({}); });
  assert.equal(rc2.cached, true);
  assert.equal(recapCalls, 1);

  // Word alignment via Saaras v4 timestamp_granularity="word" with caching + validation
  let alignCalls = 0;
  const alignAudio = Buffer.from('mp3-narration-bytes');
  const al1 = await sarvam('/api/align-words', alignAudio, 'audio/mpeg', 'k', async (url, options) => {
    alignCalls++;
    assert.equal(url, 'https://api.sarvam.ai/speech-to-text');
    assert.equal(options.body.get('model'), 'saaras:v4');
    assert.equal(options.body.get('mode'), 'verbatim');
    assert.equal(options.body.get('timestamp_granularity'), 'word');
    return Response.json({
      language_code: 'en-IN',
      words: [
        {text: 'Rani', start: 0.1, end: 0.4},
        {text: 'smiled', start: 0.45, end: 0.9},
        {text: 'bad', start: 2, end: 1}
      ]
    });
  }, {language: 'en-IN'});
  assert.equal(al1.words.length, 2, 'invalid negative-duration word must be filtered out');
  assert.equal(alignCalls, 1);
  const al2 = await sarvam('/api/align-words', alignAudio, 'audio/mpeg', 'k', async () => { alignCalls++; return Response.json({}); }, {language: 'en-IN'});
  assert.equal(al2.cached, true);
  assert.equal(alignCalls, 1);
  await assert.rejects(
    sarvam('/api/align-words', Buffer.from('bad'), 'text/plain', 'k', mockTransport),
    e => e.status === 415
  );

  // Spoiler-free Ask the book (/api/ask) with caching + validation
  let askCalls = 0;
  const askPayload = Buffer.from(JSON.stringify({
    question: 'Why did Rani move her bag?',
    excerpt: 'When I had nowhere to sit, Rani moved her bag and made room for me on the bench.',
    language: 'en-IN',
    bookTitle: 'The Window Seat'
  }));
  const a1 = await sarvam('/api/ask', askPayload, 'application/json', 'k', async (url, options) => {
    askCalls++;
    assert.equal(url, 'https://api.sarvam.ai/v2/chat/completions');
    const body = JSON.parse(options.body);
    assert(body.messages[0].content.includes('ONLY the provided story excerpt'));
    return Response.json({choices: [{message: {content: 'Rani moved her bag so you would have somewhere to sit on the bench.'}}]});
  });
  assert(a1.answer.includes('Rani'));
  assert.equal(askCalls, 1);
  const a2 = await sarvam('/api/ask', askPayload, 'application/json', 'k', async () => { askCalls++; return Response.json({}); });
  assert.equal(a2.cached, true);
  assert.equal(askCalls, 1);
  await assert.rejects(
    sarvam('/api/ask', Buffer.from(JSON.stringify({question: '', excerpt: 'text'})), 'application/json', 'k', mockTransport),
    e => e.status === 400
  );
  await closeCache();
});

test('reader-sync merges streaks, progress, favorites, and profile safely across devices', async () => {
  const {extractReaderSyncPayload, mergeReaderState, parseReaderSyncPayload} = await import('../shared/reader-sync.js');
  const local = {
    stateUpdatedAt: 1000,
    activity: {days: {'2026-12-26': 3, '2026-12-27': 1}, totalScenes: 4, dailyGoal: 2},
    reading: {
      b1: {page: 2, lastReadAt: 1000, favorite: false, favoriteAt: 1000},
      b2: {page: 5, lastReadAt: 2000, finished: 1900}
    },
    bio: 'Local note',
    prefs: {size: 1, margin: 'medium', night: false}
  };
  const remote = extractReaderSyncPayload({
    stateUpdatedAt: 2500,
    activity: {days: {'2026-12-26': 1, '2026-12-27': 4}, totalScenes: 5, dailyGoal: 3},
    reading: {
      b1: {page: 8, lastReadAt: 2400, favorite: true, favoriteAt: 2400},
      b2: {page: 3, lastReadAt: 1500},
      b3: {page: 1, lastReadAt: 2100}
    },
    bio: 'Synced from phone',
    prefs: {size: 2, night: true}
  });
  const parsed = parseReaderSyncPayload(JSON.stringify(remote));
  assert(parsed && parsed.format === 'bm-state-1');
  assert.equal(parseReaderSyncPayload('{"format":"wrong"}'), null);

  const {nextState, changed, shouldPush} = mergeReaderState(local, parsed);
  assert.equal(changed, true);
  assert.equal(shouldPush, true);
  assert.equal(nextState.activity.days['2026-12-26'], 3);
  assert.equal(nextState.activity.days['2026-12-27'], 4);
  assert.equal(nextState.activity.totalScenes, 7);
  assert.equal(nextState.activity.dailyGoal, 3);
  assert.equal(nextState.reading.b1.page, 8);
  assert.equal(nextState.reading.b1.favorite, true);
  assert.equal(nextState.reading.b2.page, 5);
  assert.equal(nextState.reading.b2.finished, 1900);
  assert.equal(nextState.reading.b3.page, 1);
  assert.equal(nextState.bio, 'Synced from phone');
  assert.equal(nextState.prefs.night, true);
  assert.equal(nextState.prefs.margin, 'medium');
});

test('runReaderStateSync retries on conflict, re-merges concurrent remote edits, and increments syncVersion', async () => {
  const {mergeReaderState, withNextSyncVersion, extractReaderSyncPayload} = await import('../shared/reader-sync.js');
  const {runReaderStateSync} = await import('../client/lib/cloud.js');

  let local = {
    rev: 1,
    syncVersion: 2,
    stateUpdatedAt: 2000,
    activity: {days: {'2026-12-27': 3}, totalScenes: 3, dailyGoal: 2},
    reading: {b1: {page: 4, lastReadAt: 2000}},
    bio: 'Local bio',
    prefs: {size: 1}
  };
  let remote = {
    rev: 'r1',
    payload: extractReaderSyncPayload({
      syncVersion: 2,
      stateUpdatedAt: 1500,
      activity: {days: {'2026-12-26': 2}, totalScenes: 2, dailyGoal: 2},
      reading: {b2: {page: 7, lastReadAt: 1500}},
      bio: 'Old bio',
      prefs: {size: 1}
    })
  };
  let saveAttempts = 0;
  const result = await runReaderStateSync({
    loadRemote: async () => remote,
    getLocal: () => local,
    merge: mergeReaderState,
    nextVersion: (state, baseVersion) => withNextSyncVersion(extractReaderSyncPayload(state), baseVersion),
    onMerged: async next => { local = {...next, rev: local.rev}; },
    saveRemote: async (payload, expectedRev) => {
      saveAttempts++;
      if (saveAttempts === 1 && expectedRev === 'r1') {
        // Simulate another device writing first before our upload lands.
        remote = {
          rev: 'r2',
          payload: extractReaderSyncPayload({
            syncVersion: 3,
            stateUpdatedAt: 2500,
            activity: {days: {'2026-12-26': 2, '2026-12-27': 5}, totalScenes: 7, dailyGoal: 2},
            reading: {b2: {page: 9, lastReadAt: 2500, finished: 2500}},
            bio: 'Phone bio',
            prefs: {size: 2}
          })
        };
        return {ok: false, conflict: true, rev: 'r2'};
      }
      remote = {rev: 'r3', payload};
      return {ok: true, conflict: false, rev: 'r3'};
    }
  });

  assert.equal(saveAttempts, 2);
  assert.equal(result.status, 'pushed');
  assert.equal(result.syncVersion, 4);
  assert.equal(remote.payload.activity.days['2026-12-27'], 5);
  assert.equal(remote.payload.activity.days['2026-12-26'], 2);
  assert.equal(remote.payload.reading.b1.page, 4);
  assert.equal(remote.payload.reading.b2.finished, 2500);
  assert.equal(remote.payload.bio, 'Phone bio');
});

test('createApp supports Render/proxy hosted mode with host, HTTPS origin, and ALLOWED_ORIGINS checks', async () => {
  const {request: httpRequest} = await import('node:http');
  const app = createApp({
    apiKey: 'test-key-render',
    oauth: {},
    allowedHosts: ['borrowed-margins.onrender.com'],
    allowedOrigins: ['https://borrowed-margins.vercel.app'],
    trustProxy: true,
    transport: async () => Response.json({translated_text: 'வணக்கம்'})
  });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const {port} = app.address();
  const call = (path, {method = 'GET', headers = {}, body} = {}) => new Promise((resolve, reject) => {
    const req = httpRequest({host: '127.0.0.1', port, path, method, headers}, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({status: res.statusCode, body: data}));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
  try {
    const badHost = await call('/api/cloud-config', {headers: {Host: 'evil.example'}});
    assert.equal(badHost.status, 403);

    const okHealth = await call('/api/health', {headers: {Host: 'borrowed-margins.onrender.com', 'X-Forwarded-Proto': 'https'}});
    assert.equal(okHealth.status, 200);

    const internalHealth = await call('/api/health', {headers: {Host: `10.0.0.1:${port}`}});
    assert.equal(internalHealth.status, 200);
    const healthJson = JSON.parse(internalHealth.body);
    assert.equal(typeof healthJson.services?.rateLimit?.distributed, 'boolean');
    assert(['redis', 'postgres', 'memory'].includes(healthJson.services?.rateLimit?.backend));

    const html = await call('/', {headers: {Host: 'borrowed-margins.onrender.com', 'X-Forwarded-Proto': 'https'}});
    assert.equal(html.status, 200);
    assert.equal(html.body.includes('name="author-server"'), false);

    const badOrigin = await call('/api/translate', {
      method: 'POST',
      headers: {
        Host: 'borrowed-margins.onrender.com',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://evil.example',
        'X-BM-Request': '1',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({text: 'Hello', target: 'ta-IN'})
    });
    assert.equal(badOrigin.status, 403);

    const sameHttps = await call('/api/translate', {
      method: 'POST',
      headers: {
        Host: 'borrowed-margins.onrender.com',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://borrowed-margins.onrender.com',
        'X-BM-Request': '1',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({text: 'Hello', target: 'ta-IN'})
    });
    assert.equal(sameHttps.status, 200);

    const proxiedOrigin = await call('/api/translate', {
      method: 'POST',
      headers: {
        Host: 'borrowed-margins.onrender.com',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://borrowed-margins.vercel.app',
        'X-BM-Request': '1',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({text: 'Hello', target: 'ta-IN'})
    });
    assert.equal(proxiedOrigin.status, 200);
  } finally {
    await new Promise(resolve => app.close(resolve));
  }
});
