import {cacheIncr} from './cache.mjs';

export async function checkRateLimit(scope, key, {limit = 30, windowSeconds = 60} = {}) {
  const count = await cacheIncr(`${scope}:${key}`, windowSeconds);
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    count
  };
}
