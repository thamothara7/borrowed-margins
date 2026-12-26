import {json, publicCloudConfig} from '../backend/cloud-config.mjs';
import {checkRateLimit, clientIpFromRequest, rateLimitHeaders, rateLimitResponse} from '../backend/rate-limit.mjs';

export default {
  async fetch(request) {
    if (request.method !== 'GET') return json({error: 'Method not allowed.'}, 405);
    const rate = await checkRateLimit('public-config', clientIpFromRequest(request));
    if (!rate.allowed) return rateLimitResponse(rate);
    return Response.json(publicCloudConfig(), {
      headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}
    });
  }
};
