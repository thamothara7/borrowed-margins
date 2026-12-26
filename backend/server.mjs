import {pipeline} from 'node:stream/promises';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {bookPacket, maxBookPacket, readBookPacket} from '../shared/exchange.js';
import {maxAudio} from '../shared/core.js';
import {sarvam, checkSarvam} from './sarvam.mjs';
import {bad} from './http-error.mjs';
import {publicCloudConfig} from './cloud-config.mjs';
import {libraryRequest, maxBackupBytes} from './library.mjs';
import {capsulesRequest, maxCapsuleBytes} from './capsules.mjs';
import {databaseStatus, isDatabaseConfigured, recordShareMetadata} from './db.mjs';
import {sharesRequest} from './shares.mjs';
import {cacheStatus} from './cache.mjs';
import {checkRateLimit, clientIpFromNode, rateLimitHeaders} from './rate-limit.mjs';

export {sarvam};

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const types = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  ttf: 'font/ttf',
  txt: 'text/plain; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  bcmap: 'application/octet-stream',
  wasm: 'application/wasm',
  pfb: 'application/octet-stream',
  icc: 'application/octet-stream',
  bin: 'application/octet-stream',
  otf: 'font/otf'
};

const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://accounts.google.com/gsi/ https://apis.google.com/; connect-src 'self' https://accounts.google.com https://www.googleapis.com https://openidconnect.googleapis.com https://api.dropboxapi.com https://content.dropboxapi.com; frame-src https://accounts.google.com https://docs.google.com; img-src 'self' blob: data: https://lh3.googleusercontent.com; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/ https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

async function bytes(req, limit) {
  function tooLarge() {
    req.resume();
    bad(413, 'File too large.');
  }
  if (Number(req.headers['content-length']) > limit) tooLarge();
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > limit) tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function healthPayload() {
  const [db, cache] = await Promise.all([databaseStatus(), cacheStatus()]);
  const config = publicCloudConfig();
  return {
    ok: !db.configured || db.connected,
    services: {
      database: db,
      cache,
      relay: {configured: config.relay},
      oauth: {google: Boolean(config.oauth.google), dropbox: Boolean(config.oauth.dropbox)},
      ai: {configured: config.ai}
    }
  };
}

export function createApp({apiKey = process.env.SARVAM_API_KEY, transport = fetch, relayUrl, readerOrigin, recipientOnly = false, oauth} = {}) {
  const recipient = readerOrigin && new URL(readerOrigin);
  if (recipient && (!['https:', 'http:'].includes(recipient.protocol) || recipient.origin !== readerOrigin)) {
    throw Error('READER_ORIGIN must be a full HTTP or HTTPS origin with no path.');
  }
  apiKey = apiKey?.trim();
  let activeShares = 0;

  const resolveOauth = () => {
    const base = oauth ?? publicCloudConfig().oauth;
    return Object.fromEntries(Object.entries(base).filter(([, value]) => Boolean(value)));
  };

  return createServer(async (req, res) => {
    const json = (status, data, extraHeaders = {}) => {
      res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extraHeaders});
      res.end(JSON.stringify(data));
    };
    const enforceLimit = async (scope, key, options) => {
      const result = await checkRateLimit(scope, key, options);
      const headers = rateLimitHeaders(result);
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      if (!result.allowed) {
        json(429, {error: `Too many requests. Try again in ${result.retryAfter}s.`, retryAfter: result.retryAfter});
        return false;
      }
      return true;
    };
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', CSP);

    try {
      const port = req.socket.localPort;
      const validHost = recipientOnly
        ? req.headers.host === recipient?.host
        : ['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host);
      if (!validHost) bad(403, 'Unknown reader address.');

      const path = new URL(req.url, 'http://localhost').pathname;
      const clientIp = clientIpFromNode(req);

      if (path === '/api/health' && req.method === 'GET') {
        if (!await enforceLimit('public-config', clientIp)) return;
        const health = await healthPayload();
        return json(health.ok ? 200 : 503, health);
      }

      if (path === '/api/cloud-config' && req.method === 'GET') {
        if (!await enforceLimit('public-config', clientIp)) return;
        const config = publicCloudConfig();
        return json(200, {
          ...config,
          oauth: oauth ? {...config.oauth, ...oauth} : config.oauth
        });
      }

      if (path === '/api/library') {
        const payload = req.method === 'PUT' ? await bytes(req, maxBackupBytes) : undefined;
        const response = await libraryRequest(new Request('http://' + req.headers.host + req.url, {
          method: req.method, headers: req.headers, body: payload
        }), {transport, clientIp});
        res.writeHead(response.status, Object.fromEntries(response.headers));
        return res.end(Buffer.from(await response.arrayBuffer()));
      }

      if (path === '/api/capsules') {
        const payload = req.method === 'PUT' ? await bytes(req, maxCapsuleBytes) : undefined;
        const response = await capsulesRequest(new Request('http://' + req.headers.host + req.url, {
          method: req.method, headers: req.headers, body: payload
        }), {transport, clientIp});
        res.writeHead(response.status, Object.fromEntries(response.headers));
        return res.end(Buffer.from(await response.arrayBuffer()));
      }

      if (path === '/api/status' && req.method === 'GET') {
        if (!await enforceLimit('public-config', clientIp)) return;
        const publicOauth = resolveOauth();
        return json(200, {
          available: !recipientOnly && Boolean(apiKey),
          ...(relayUrl && !recipientOnly ? {shareOrigin: readerOrigin} : {}),
          ...(Object.keys(publicOauth).length ? {oauth: publicOauth} : {})
        });
      }

      if (path === '/api/shares' || path.startsWith('/api/shares/')) {
        if (!relayUrl || !recipient) {
          if (!isDatabaseConfigured()) bad(404, 'Link sharing is unavailable.');
          const payload = req.method === 'POST' ? await bytes(req, maxBookPacket) : undefined;
          const response = await sharesRequest(new Request('http://' + req.headers.host + req.url, {
            method: req.method, headers: req.headers, body: payload
          }), {transport, clientIp});
          res.writeHead(response.status, Object.fromEntries(response.headers));
          return res.end(Buffer.from(await response.arrayBuffer()));
        }
        const create = path === '/api/shares' && req.method === 'POST';
        const token = /^\/api\/shares\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(path)?.[1];
        if (create && (recipientOnly || req.headers.origin !== 'http://' + req.headers.host ||
          req.headers['x-bm-request'] !== '1')) bad(403, 'Create links in the local reader.');
        if (!create && (!token || req.method !== 'GET')) bad(404, 'Unknown share.');
        if (!await enforceLimit(create ? 'share-create' : 'share-read', clientIp)) return;
        if (activeShares >= 4) bad(503, 'The sharing service is busy. Try again shortly.');
        activeShares++;
        try {
          const options = {signal: AbortSignal.timeout(20000), redirect: 'error'};
          if (create) {
            if (req.headers['content-type']?.split(';')[0] !== 'application/json') bad(415, 'Expected a book package.');
            const raw = await bytes(req, maxBookPacket);
            let parsed, canonical;
            try {
              parsed = readBookPacket(raw.toString('utf8'));
              canonical = bookPacket(parsed.book, parsed.notes, parsed.share);
            } catch { bad(400, 'Invalid book package.'); }
            const result = await transport(relayUrl + '/books', {...options, method: 'POST', body: canonical});
            if (result.status !== 201) bad(503, 'Link storage is unavailable. Try downloading the book.');
            const id = await result.text();
            if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) bad(502, 'Invalid link response.');
            await recordShareMetadata({
              shareId: id,
              provider: parsed.share?.provider || 'relay',
              senderId: parsed.share?.from || null,
              receiverId: parsed.share?.to || null,
              bookId: parsed.book.id,
              title: parsed.book.title,
              expiresAt: new Date(Date.now() + 86400 * 1000).toISOString()
            }).catch(() => {});
            return json(201, {url: recipient.origin + '/#book=' + id});
          }
          const result = await transport(relayUrl + '/books/' + token, options);
          if (result.status === 404) bad(404, 'This book link has expired or is unavailable.');
          if (!result.ok || !result.body) bad(503, 'Link storage is unavailable.');
          res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
          await pipeline(result.body, res);
          return;
        } finally { activeShares--; }
      }

      if (recipientOnly && path.startsWith('/api/')) bad(403, 'Unavailable in the recipient reader.');
      if (path.startsWith('/api/')) {
        if (req.method !== 'POST' || req.headers.origin !== 'http://' + req.headers.host || req.headers['x-bm-request'] !== '1') {
          bad(403, 'Open the app on this computer.');
        }
        const check = /^\/api\/sarvam\/check\/(saaras|105b)$/.exec(path)?.[1];
        if (!check && path !== '/api/transcribe' && path !== '/api/theme' && path !== '/api/translate' && path !== '/api/speak' && path !== '/api/explain') bad(404, 'Unknown operation.');
        if (!apiKey) bad(503, 'No Sarvam key is configured. Add it locally and restart the reader.');
        if (!await enforceLimit(check ? 'sarvam-check' : 'sarvam', clientIp)) return;
        if (check) {
          await bytes(req, 0);
          return json(200, await checkSarvam(check, apiKey, transport));
        }
        const limit = path === '/api/transcribe' ? maxAudio : (path === '/api/translate' || path === '/api/speak' || path === '/api/explain' ? 16384 : 8192);
        const buf = await bytes(req, limit);
        const options = path === '/api/transcribe'
          ? {
            mode: typeof req.headers['x-bm-mode'] === 'string' ? req.headers['x-bm-mode'] : 'codemix',
            target: typeof req.headers['x-bm-target'] === 'string' ? req.headers['x-bm-target'] : ''
          }
          : {};
        const data = await sarvam(path, buf, (req.headers['content-type'] || '').split(';')[0], apiKey, transport, options);
        return json(200, data);
      }

      let file = path === '/' ? 'index.html' : path.slice(1);
      if (file === 'favicon.ico') file = 'favicon.svg';
      const pdfAsset = /^pdf\/(?:[a-z_]+\/)?[a-z0-9_.-]+\.(?:mjs|js|bcmap|wasm|pfb|icc|bin|ttf|otf|txt)$/i.test(file);
      if (req.method !== 'GET' || (!pdfAsset && !/^(art\/)?[a-z0-9_-]+\.(html|js|css|svg|ttf|txt|webp)$/i.test(file))) {
        bad(404, 'Missing file.');
      }
      const payload = await readFile(root + file);
      res.writeHead(200, {'Content-Type': types[file.split('.').pop()]});
      res.end(
        file === 'index.html'
          ? payload.toString().replace(
            '<head>',
            '<head><meta name="local-server" content="yes">' + (recipientOnly ? '' : '<meta name="author-server" content="yes">')
          )
          : payload
      );
    } catch (e) {
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      const status = e.status || (e.code === 'ENOENT' ? 404 : 502);
      json(status, {error: e.status ? e.message : status === 404 ? 'Missing file.' : 'Service unavailable. Try manual mode.'});
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {RELAY_URL: relayUrl, READER_ORIGIN: readerOrigin} = process.env;
  const port = Number(process.env.APP_PORT || 4173);
  const bind = process.env.APP_BIND || '127.0.0.1';
  createApp({relayUrl, readerOrigin}).listen(port, bind, () => console.log('Borrowed Margins on port', port));
  if (relayUrl && readerOrigin) {
    const recipientPort = Number(process.env.READER_PORT || 4181);
    createApp({apiKey: '', relayUrl, readerOrigin, recipientOnly: true}).listen(recipientPort, bind);
  }
}
