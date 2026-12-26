import {databaseStatus} from '../backend/db.mjs';
import {cacheStatus} from '../backend/cache.mjs';
import {json, publicCloudConfig} from '../backend/cloud-config.mjs';
import {checkRateLimit, clientIpFromRequest, rateLimitHeaders, rateLimitResponse} from '../backend/rate-limit.mjs';

export default {
  async fetch(request) {
    if (request.method !== 'GET') return json({error: 'Method not allowed.'}, 405);
    const rate = await checkRateLimit('public-config', clientIpFromRequest(request));
    if (!rate.allowed) return rateLimitResponse(rate);
    const [db, cache] = await Promise.all([databaseStatus(), cacheStatus()]);
    const config = publicCloudConfig();
    const ok = !db.configured || db.connected;
    return Response.json({
      ok,
      services: {
        database: db,
        cache,
        relay: {configured: config.relay},
        oauth: {google: Boolean(config.oauth.google), dropbox: Boolean(config.oauth.dropbox)},
        ai: {configured: config.ai}
      }
    }, {status: ok ? 200 : 503, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
  }
};
