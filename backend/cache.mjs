import {createClient} from 'redis';

export const MAX_MEMORY_ENTRIES = 500;
export const MAX_MEMORY_BYTES = 16 * 1024 * 1024;
export const MAX_MEMORY_ENTRY_BYTES = 4 * 1024 * 1024;
const memoryStore = new Map();
let memoryBytes = 0;
const stats = {hits: 0, misses: 0, sets: 0, deletes: 0};

let redisClient = null;
let redisPromise = null;
let redisUrl = '';

function deleteMemoryKey(key) {
  const entry = memoryStore.get(key);
  if (!entry) return;
  memoryBytes = Math.max(0, memoryBytes - (entry.bytes || 0));
  memoryStore.delete(key);
}

function pruneMemory(neededBytes = 0) {
  const now = Date.now();
  for (const [key, entry] of memoryStore) {
    if (entry.expiresAt <= now) deleteMemoryKey(key);
  }
  while (memoryStore.size >= MAX_MEMORY_ENTRIES || memoryBytes + neededBytes > MAX_MEMORY_BYTES) {
    const oldest = memoryStore.keys().next().value;
    if (oldest === undefined) break;
    deleteMemoryKey(oldest);
  }
}

async function getRedis() {
  const configured = process.env.REDIS_URL?.trim() || '';
  if (!configured) return null;
  if (redisClient && redisClient.isOpen && redisUrl === configured) return redisClient;
  if (redisPromise && redisUrl === configured) return redisPromise;

  redisUrl = configured;
  redisPromise = (async () => {
    try {
      const client = createClient({
        url: configured,
        socket: {
          connectTimeout: 2000,
          reconnectStrategy: retries => (retries > 3 ? false : Math.min(retries * 200, 1000))
        }
      });
      client.on('error', () => {});
      await client.connect();
      redisClient = client;
      return client;
    } catch {
      redisClient = null;
      return null;
    } finally {
      redisPromise = null;
    }
  })();

  return redisPromise;
}

export async function cacheGet(key) {
  const client = await getRedis();
  if (client) {
    try {
      const value = await client.get('bm:' + key);
      if (value !== null) {
        stats.hits++;
        return value;
      }
      stats.misses++;
      return null;
    } catch {}
  }

  const entry = memoryStore.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    if (entry) deleteMemoryKey(key);
    stats.misses++;
    return null;
  }
  // Refresh LRU recency.
  memoryStore.delete(key);
  memoryStore.set(key, entry);
  stats.hits++;
  return entry.value;
}

export async function cacheSet(key, value, ttlSeconds = 60) {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  const ttl = Math.max(1, Math.floor(ttlSeconds));
  stats.sets++;

  const client = await getRedis();
  if (client) {
    try {
      await client.set('bm:' + key, serialized, {EX: ttl});
      return true;
    } catch {}
  }

  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > MAX_MEMORY_ENTRY_BYTES || bytes > MAX_MEMORY_BYTES) {
    deleteMemoryKey(key);
    return false;
  }
  deleteMemoryKey(key);
  pruneMemory(bytes);
  memoryStore.set(key, {value: serialized, expiresAt: Date.now() + ttl * 1000, bytes});
  memoryBytes += bytes;
  return true;
}

export async function cacheDel(...keys) {
  if (!keys.length) return;
  stats.deletes += keys.length;
  const client = await getRedis();
  if (client) {
    try {
      await client.del(keys.map(k => 'bm:' + k));
    } catch {}
  }
  for (const key of keys) deleteMemoryKey(key);
}

export async function cacheGetJson(key) {
  const raw = await cacheGet(key);
  if (raw === null) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

const SLIDING_WINDOW_LUA = `
local cur = redis.call('INCR', KEYS[1])
if cur == 1 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]) * 2)
end
local prev = tonumber(redis.call('GET', KEYS[2]) or '0')
local windowMs = tonumber(ARGV[1])
local elapsed = tonumber(ARGV[2]) % windowMs
local weight = (windowMs - elapsed) / windowMs
return {cur, prev, math.floor(prev * weight + cur)}
`;

export async function cacheSlidingWindow(key, windowSeconds = 60, limit = 30, nowMs = Date.now()) {
  const windowMs = Math.max(1000, Math.floor(windowSeconds) * 1000);
  const bucket = Math.floor(nowMs / windowMs);
  const elapsed = nowMs % windowMs;
  const resetAtMs = (bucket + 1) * windowMs;
  const retryAfter = Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));

  const client = await getRedis();
  if (client) {
    try {
      const curKey = `bm:rl:${key}:${bucket}`;
      const prevKey = `bm:rl:${key}:${bucket - 1}`;
      const result = await client.eval(SLIDING_WINDOW_LUA, {
        keys: [curKey, prevKey],
        arguments: [String(windowMs), String(nowMs)]
      });
      const count = Number(result?.[2] ?? 1);
      // Roll back the increment if already over limit so denied bursts don't extend forever.
      if (count > limit) {
        await client.decr(curKey).catch(() => {});
        const capped = count - 1;
        return {
          allowed: false,
          count: capped,
          remaining: 0,
          limit,
          resetAt: Math.ceil(resetAtMs / 1000),
          retryAfter,
          backend: 'redis'
        };
      }
      return {
        allowed: true,
        count,
        remaining: Math.max(0, limit - count),
        limit,
        resetAt: Math.ceil(resetAtMs / 1000),
        retryAfter: 0,
        backend: 'redis'
      };
    } catch {}
  }

  // Fallback handled by caller's isolated in-memory sliding window log.
  return null;
}

export async function cacheIncr(key, windowSeconds = 60) {
  const res = await cacheSlidingWindow(key, windowSeconds, Number.MAX_SAFE_INTEGER);
  if (res) return res.count;
  const ttl = Math.max(1, Math.floor(windowSeconds));
  const now = Date.now();
  const memKey = 'rl:' + key;
  const entry = memoryStore.get(memKey);
  if (!entry || entry.expiresAt <= now) {
    deleteMemoryKey(memKey);
    pruneMemory(8);
    memoryStore.set(memKey, {value: 1, expiresAt: now + ttl * 1000, bytes: 8});
    memoryBytes += 8;
    return 1;
  }
  entry.value += 1;
  return entry.value;
}

export async function cacheStatus() {
  const configured = Boolean(process.env.REDIS_URL?.trim());
  if (!configured) {
    return {backend: 'memory', connected: true, entries: memoryStore.size, bytes: memoryBytes, ...stats};
  }
  const start = Date.now();
  const client = await getRedis();
  if (!client) {
    return {backend: 'memory-fallback', configured: true, connected: false, entries: memoryStore.size, bytes: memoryBytes, ...stats};
  }
  try {
    await client.ping();
    return {backend: 'redis', configured: true, connected: true, latencyMs: Date.now() - start, ...stats};
  } catch {
    return {backend: 'memory-fallback', configured: true, connected: false, entries: memoryStore.size, bytes: memoryBytes, ...stats};
  }
}

export async function closeCache() {
  if (redisClient?.isOpen) {
    await redisClient.quit().catch(() => {});
  }
  redisClient = null;
  memoryStore.clear();
  memoryBytes = 0;
}
