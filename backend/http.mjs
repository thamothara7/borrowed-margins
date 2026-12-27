import {sarvam} from './sarvam.mjs';
import {databaseStatus} from './db.mjs';
import {cacheStatus} from './cache.mjs';
import {publicCloudConfig} from './cloud-config.mjs';
import {checkRateLimit, clientIpFromRequest, rateLimitHeaders, rateLimitResponse} from './rate-limit.mjs';

export const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://accounts.google.com/gsi/ https://apis.google.com/; connect-src 'self' https://accounts.google.com https://www.googleapis.com https://openidconnect.googleapis.com https://api.dropboxapi.com https://content.dropboxapi.com; frame-src https://accounts.google.com https://docs.google.com; img-src 'self' blob: data: https://lh3.googleusercontent.com; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/ https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

export function isSameOriginRequest(request) {
  if (request.headers.get('x-bm-request') !== '1') return false;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function healthPayload() {
  const [db, cache] = await Promise.all([databaseStatus(), cacheStatus()]);
  const config = publicCloudConfig();
  const rateBackend = cache.backend === 'redis' && cache.connected
    ? 'redis'
    : db.connected
      ? 'postgres'
      : 'memory';
  return {
    ok: !db.configured || db.connected,
    services: {
      database: db,
      cache,
      rateLimit: {
        backend: rateBackend,
        distributed: rateBackend === 'redis' || rateBackend === 'postgres'
      },
      relay: {configured: config.relay},
      oauth: {google: Boolean(config.oauth.google), dropbox: Boolean(config.oauth.dropbox)},
      ai: {configured: config.ai}
    }
  };
}

export function createSarvamHandler(
  route,
  {
    maxBytes = 16384,
    tooLargeMessage = 'Request body is too large.',
    fallbackError = 'Sarvam AI is unavailable right now.',
    readOptions
  } = {}
) {
  return {
    async fetch(request, {transport = fetch} = {}) {
      if (request.method !== 'POST') {
        return Response.json({error: 'Method not allowed.'}, {status: 405, headers: {'Cache-Control': 'no-store'}});
      }
      if (!isSameOriginRequest(request)) {
        return Response.json({error: 'Open the app from this site to use Sarvam AI.'}, {status: 403, headers: {'Cache-Control': 'no-store'}});
      }
      const originSecret = process.env.CLOUDFLARE_ORIGIN_SECRET;
      if (originSecret && request.headers.get('x-bm-edge-auth') !== originSecret) {
        return Response.json({error: 'Use the protected site to access Sarvam AI.'}, {
          status: 403, headers: {'Cache-Control': 'no-store'}
        });
      }
      const rate = await checkRateLimit('sarvam', clientIpFromRequest(request));
      if (!rate.allowed) return rateLimitResponse(rate);

      const apiKey = process.env.SARVAM_API_KEY?.trim();
      if (!apiKey) {
        return Response.json(
          {error: 'Sarvam AI is not configured on this server yet.'},
          {status: 503, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}}
        );
      }
      if (Number(request.headers.get('content-length')) > maxBytes) {
        return Response.json({error: tooLargeMessage}, {status: 413, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
      }
      try {
        const buf = Buffer.from(await request.arrayBuffer());
        if (buf.byteLength > maxBytes) {
          return Response.json({error: tooLargeMessage}, {status: 413, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
        }
        const type = (request.headers.get('content-type') || '').split(';')[0];
        const options = readOptions ? readOptions(request) : {};
        const data = await sarvam(route, buf, type, apiKey, transport, options);
        return Response.json(data, {headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
      } catch (error) {
        const status = error.status || 502;
        return Response.json(
          {error: error.status ? error.message : fallbackError,
            ...(status === 429 && error.retryAfter ? {retryAfter: error.retryAfter} : {})},
          {status, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate),
            ...(status === 429 && error.retryAfter ? {'Retry-After': String(error.retryAfter)} : {})}}
        );
      }
    }
  };
}
