import {sarvam} from '../backend/sarvam.mjs';
import {maxAudio} from '../shared/core.js';
import {checkRateLimit, clientIpFromRequest, rateLimitHeaders, rateLimitResponse} from '../backend/rate-limit.mjs';

export default {
  async fetch(request) {
    if (request.method !== 'POST') {
      return Response.json({error: 'Method not allowed.'}, {status: 405, headers: {'Cache-Control': 'no-store'}});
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
    if (Number(request.headers.get('content-length')) > maxAudio) {
      return Response.json({error: 'Audio clip is too large (max 1.5 MB).'}, {status: 413, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
    }
    try {
      const buf = Buffer.from(await request.arrayBuffer());
      if (buf.byteLength > maxAudio) {
        return Response.json({error: 'Audio clip is too large (max 1.5 MB).'}, {status: 413, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
      }
      const type = (request.headers.get('content-type') || '').split(';')[0];
      const mode = request.headers.get('x-bm-mode') || new URL(request.url).searchParams.get('mode') || 'codemix';
      const target = request.headers.get('x-bm-target') || new URL(request.url).searchParams.get('target') || '';
      const data = await sarvam('/api/transcribe', buf, type, apiKey, fetch, {mode, target});
      return Response.json(data, {headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}});
    } catch (error) {
      const status = error.status || 502;
      return Response.json(
        {error: error.status ? error.message : 'Transcription unavailable right now.'},
        {status, headers: {'Cache-Control': 'no-store', ...rateLimitHeaders(rate)}}
      );
    }
  }
};
