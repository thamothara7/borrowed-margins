import {json} from '../backend/cloud-config.mjs';
import {healthPayload} from '../backend/http.mjs';
import {checkRateLimit, clientIpFromRequest, rateLimitHeaders, rateLimitResponse} from '../backend/rate-limit.mjs';

export default {
  async fetch(request) {
    if (request.method !== 'GET') return json({error: 'Method not allowed.'}, 405);
    const rate = await checkRateLimit('public-config', clientIpFromRequest(request));
    if (!rate.allowed) return rateLimitResponse(rate);
    const health = await healthPayload();
    return Response.json(health, {
      status: health.ok ? 200 : 503,
      headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}
    });
  }
};
