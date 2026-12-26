import {createClient} from 'redis';

const MAX_MEMORY_ENTRIES = 500;
const memoryStore = new Map();
const stats = {hits: 0, misses: 0, sets: 0, deletes: 0};

let redisClient = null;
let redisPromise = null;
let redisUrl = '';

function pruneMemory() {
  const now = Date.now();
  for (const [key, entry] of memoryStore) {
    if (entry.expiresAt <= now) memoryStore.delete(key);
  }
  while (memoryStore.size >= MAX_MEMORY_ENTRIES) {
    const oldest = memoryStore.keys().next().value;
    if (oldest === undefined) break;
    memoryStore.delete(oldest);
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
    if (entry) memoryStore.delete(key);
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

  pruneMemory();
  memoryStore.set(key, {value: serialized, expiresAt: Date.now() + ttl * 1000});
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
  for (const key of keys) memoryStore.delete(key);
}

export async function cacheGetJson(key) {
  const raw = await cacheGet(key);
  if (raw === null) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export async function cacheIncr(key, windowSeconds = 60) {
  const ttl = Math.max(1, Math.floor(windowSeconds));
  const client = await getRedis();
  if (client) {
    try {
      const fullKey = 'bm:rl:' + key;
      const count = await client.incr(fullKey);
      if (count === 1) await client.expire(fullKey, ttl);
      return count;
    } catch {}
  }

  const now = Date.now();
  const memKey = 'rl:' + key;
  const entry = memoryStore.get(memKey);
  if (!entry || entry.expiresAt <= now) {
    pruneMemory();
    memoryStore.set(memKey, {value: 1, expiresAt: now + ttl * 1000});
    return 1;
  }
  entry.value += 1;
  return entry.value;
}

export async function cacheStatus() {
  const configured = Boolean(process.env.REDIS_URL?.trim());
  if (!configured) {
    return {backend: 'memory', connected: true, entries: memoryStore.size, ...stats};
  }
  const start = Date.now();
  const client = await getRedis();
  if (!client) {
    return {backend: 'memory-fallback', configured: true, connected: false, entries: memoryStore.size, ...stats};
  }
  try {
    await client.ping();
    return {backend: 'redis', configured: true, connected: true, latencyMs: Date.now() - start, ...stats};
  } catch {
    return {backend: 'memory-fallback', configured: true, connected: false, entries: memoryStore.size, ...stats};
  }
}

export async function closeCache() {
  if (redisClient?.isOpen) {
    await redisClient.quit().catch(() => {});
  }
  redisClient = null;
  memoryStore.clear();
}
