const DB_NAME = 'bm-translations-v1';
const STORE = 'entries';
const MAX_ENTRIES = 400;

let dbPromise = null;

function openCacheDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, {keyPath: 'k'});
          store.createIndex('byBook', 'bookId', {unique: false});
          store.createIndex('byTime', 'at', {unique: false});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function loadBookTranslationCache(bookId) {
  const translations = {};
  const transliterations = {};
  if (!bookId) return {translations, transliterations};
  const db = await openCacheDb();
  if (!db) return {translations, transliterations};
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const idx = tx.objectStore(STORE).index('byBook');
      const req = idx.getAll(bookId);
      req.onsuccess = () => {
        for (const row of req.result || []) {
          if (!Array.isArray(row?.parts) || !row.parts.length) continue;
          if (row.kind === 'tr') translations[row.key] = row.parts;
          else if (row.kind === 'tl') transliterations[row.key] = row.parts;
        }
        resolve({translations, transliterations});
      };
      req.onerror = () => resolve({translations, transliterations});
    } catch {
      resolve({translations, transliterations});
    }
  });
}

export async function putTranslationCache(kind, bookId, key, parts) {
  if (!bookId || !key || !Array.isArray(parts) || !parts.length) return;
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.put({k: `${kind}:${key}`, kind, bookId, key, parts, at: Date.now()});
    const countReq = store.count();
    countReq.onsuccess = () => {
      const excess = (countReq.result || 0) - MAX_ENTRIES;
      if (excess <= 0) return;
      let removed = 0;
      const cursorReq = store.index('byTime').openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor || removed >= excess) return;
        cursor.delete();
        removed++;
        cursor.continue();
      };
    };
  } catch {
    // Cache writes are best-effort only.
  }
}

export async function deleteBookTranslationCache(bookId) {
  if (!bookId) return;
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const req = store.index('byBook').openKeyCursor(bookId);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      store.delete(cursor.primaryKey);
      cursor.continue();
    };
  } catch {
    // Best-effort cleanup only.
  }
}
