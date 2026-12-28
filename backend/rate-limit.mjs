import {createHash} from 'node:crypto';
import {cacheSlidingWindow} from './cache.mjs';
import {databaseFixedWindow} from './db.mjs';

export const RATE_LIMITS = {
  'sarvam':         {limit: 15,  windowSeconds: 60},
  'sarvam-check':   {limit: 6,   windowSeconds: 60},
  'share-create':   {limit: 10,  windowSeconds: 60},
  'share-read':     {limit: 60,  windowSeconds: 60},
  'library-auth':   {limit: 60,  windowSeconds: 60},
  'library-read':   {limit: 120, windowSeconds: 60},
  'library-write':  {limit: 20,  windowSeconds: 60},
  'library-delete': {limit: 20,  windowSeconds: 60},
  'public-config':  {limit: 120, windowSeconds: 60}
};

// Isolated from the data cache so cache churn cannot evict active rate-limit state.
const MAX_TRACKED_KEYS = 2000;
const memoryWindows = new Map();

function hashKey(raw) {
  return createHash('sha256').update(String(raw || 'unknown')).digest('hex').slice(0, 20);
}

function pruneMemory(nowMs) {
  for (const [k, entry] of memoryWindows) {
    const cutoff = nowMs - entry.windowMs;
    while (entry.timestamps.length && entry.timestamps[0] <= cutoff) {
      entry.timestamps.shift();
    }
    if (!entry.timestamps.length) memoryWindows.delete(k);
  }
  while (memoryWindows.size >= MAX_TRACKED_KEYS) {
    const oldest = memoryWindows.keys().next().value;
    if (oldest === undefined) break;
    memoryWindows.delete(oldest);
  }
}

function memorySlidingWindow(id, limit, windowSeconds, nowMs) {
  const windowMs = Math.max(1000, Math.floor(windowSeconds) * 1000);
  const cutoff = nowMs - windowMs;
  let entry = memoryWindows.get(id);
  if (!entry) {
    pruneMemory(nowMs);
    entry = {windowMs, timestamps: []};
    memoryWindows.set(id, entry);
  } else {
    entry.windowMs = windowMs;
    while (entry.timestamps.length && entry.timestamps[0] <= cutoff) {
      entry.timestamps.shift();
    }
    // Refresh recency for LRU eviction.
    memoryWindows.delete(id);
    memoryWindows.set(id, entry);
  }

  if (entry.timestamps.length >= limit) {
    const oldest = entry.timestamps[0];
    const resetAtMs = oldest + windowMs;
    return {
      allowed: false,
      count: entry.timestamps.length,
      remaining: 0,
      limit,
      windowSeconds,
      resetAt: Math.ceil(resetAtMs / 1000),
      retryAfter: Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000)),
      backend: 'memory'
    };
  }

  entry.timestamps.push(nowMs);
  const resetAtMs = entry.timestamps[0] + windowMs;
  return {
    allowed: true,
    count: entry.timestamps.length,
    remaining: Math.max(0, limit - entry.timestamps.length),
    limit,
    windowSeconds,
    resetAt: Math.ceil(resetAtMs / 1000),
    retryAfter: 0,
    backend: 'memory'
  };
}

export function clientIpFromNode(req) {
  const trustProxy = process.env.TRUST_PROXY === '1' || Boolean(process.env.VERCEL);
  if (trustProxy) {
    const vercelIp = req.headers['x-vercel-forwarded-for'];
    if (typeof vercelIp === 'string' && vercelIp.trim()) return vercelIp.split(',')[0].trim();
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'local';
}

export function clientIpFromRequest(request) {
  const trustProxy = process.env.TRUST_PROXY === '1' || Boolean(process.env.VERCEL);
  if (trustProxy) {
    const vercelIp = request.headers.get('x-vercel-forwarded-for');
    if (vercelIp?.trim()) return vercelIp.split(',')[0].trim();
    const realIp = request.headers.get('x-real-ip');
    if (realIp?.trim()) return realIp.trim();
    const forwarded = request.headers.get('x-forwarded-for');
    if (forwarded?.trim()) return forwarded.split(',')[0].trim();
  }
  return 'local';
}

export function rateLimitHeaders(result) {
  const headers = {
    'RateLimit-Limit': String(result.limit),
    'RateLimit-Remaining': String(result.remaining),
    'RateLimit-Reset': String(Math.max(1, result.resetAt - Math.floor(Date.now() / 1000))),
    'RateLimit-Policy': `${result.limit};w=${result.windowSeconds}`
  };
  if (!result.allowed) {
    headers['Retry-After'] = String(Math.max(1, result.retryAfter));
  }
  return headers;
}

export function rateLimitResponse(result) {
  const retryAfter = Math.max(1, result.retryAfter);
  return Response.json(
    {error: `Too many requests. Try again in ${retryAfter}s.`, retryAfter},
    {
      status: 429,
      headers: {
        'Cache-Control': 'no-store',
        ...rateLimitHeaders(result)
      }
    }
  );
}

export async function checkRateLimit(scope, rawKey, options = {}) {
  const policy = RATE_LIMITS[scope] || {limit: 30, windowSeconds: 60};
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : policy.limit;
  const windowSeconds = Number.isInteger(options.windowSeconds) && options.windowSeconds > 0
    ? options.windowSeconds
    : policy.windowSeconds;
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const key = `${scope}:${hashKey(rawKey)}`;

  // Use deterministic memory window when explicit nowMs is supplied (unit tests).
  // Lightweight read-only 'public-config' skips PostgreSQL so page loads never stall on cold DB connects.
  // All other scopes prefer Redis sliding window, then atomic PostgreSQL fixed window, then memory fallback.
  if (options.nowMs === undefined) {
    const redisResult = await cacheSlidingWindow(key, windowSeconds, limit, nowMs);
    if (redisResult) return {...redisResult, windowSeconds};
    if (scope !== 'public-config') {
      const dbResult = await databaseFixedWindow(key, windowSeconds, limit, nowMs);
      if (dbResult) return {...dbResult, windowSeconds};
    }
  }
  return memorySlidingWindow(key, limit, windowSeconds, nowMs);
}

export function resetRateLimits() {
  memoryWindows.clear();
}
