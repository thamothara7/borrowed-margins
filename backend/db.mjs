import pg from 'pg';

let pool = null;
let schemaPromise = null;
let currentUrl = '';

export function isDatabaseConfigured() {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getPool() {
  const url = process.env.DATABASE_URL?.trim() || '';
  if (!url) throw Error('DATABASE_URL is not configured.');
  if (!pool || currentUrl !== url) {
    currentUrl = url;
    schemaPromise = null;
    pool = new pg.Pool({
      connectionString: url,
      max: Number(process.env.DB_POOL_MAX) || 5,
      connectionTimeoutMillis: 4000,
      idleTimeoutMillis: 15000,
      statement_timeout: 8000
    });
  }
  return pool;
}

export async function ensureSchema() {
  const db = getPool();
  schemaPromise ??= (async () => {
    await db.query(`
      CREATE TABLE IF NOT EXISTS bm_users (
        provider text NOT NULL,
        owner text NOT NULL,
        email text,
        display_name text,
        avatar_url text,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (provider, owner)
      );

      CREATE TABLE IF NOT EXISTS bm_library (
        provider text NOT NULL,
        owner text NOT NULL,
        book_id text NOT NULL,
        title text NOT NULL,
        author text,
        source_format text,
        word_count integer NOT NULL DEFAULT 0,
        size_bytes integer NOT NULL DEFAULT 0,
        packet text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (provider, owner, book_id)
      );

      ALTER TABLE bm_library ADD COLUMN IF NOT EXISTS author text;
      ALTER TABLE bm_library ADD COLUMN IF NOT EXISTS source_format text;
      ALTER TABLE bm_library ADD COLUMN IF NOT EXISTS word_count integer NOT NULL DEFAULT 0;
      ALTER TABLE bm_library ADD COLUMN IF NOT EXISTS size_bytes integer NOT NULL DEFAULT 0;

      CREATE INDEX IF NOT EXISTS bm_library_owner_updated_idx
        ON bm_library (provider, owner, updated_at DESC);

      CREATE TABLE IF NOT EXISTS bm_shares (
        share_id uuid PRIMARY KEY,
        provider text NOT NULL,
        sender_owner text,
        sender_id text,
        receiver_id text,
        book_id text NOT NULL,
        title text NOT NULL,
        packet text,
        expires_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      ALTER TABLE bm_shares ADD COLUMN IF NOT EXISTS packet text;

      CREATE INDEX IF NOT EXISTS bm_shares_receiver_idx
        ON bm_shares (lower(receiver_id), created_at DESC);
    `);
  })().catch(error => {
    schemaPromise = null;
    throw error;
  });
  await schemaPromise;
  return db;
}

export async function upsertUser({provider, owner, email = '', name = '', avatar = ''}) {
  const db = await ensureSchema();
  await db.query(`
    INSERT INTO bm_users (provider, owner, email, display_name, avatar_url, last_seen_at)
    VALUES ($1, $2, $3, $4, $5, now())
    ON CONFLICT (provider, owner) DO UPDATE SET
      email = COALESCE(NULLIF(excluded.email, ''), bm_users.email),
      display_name = COALESCE(NULLIF(excluded.display_name, ''), bm_users.display_name),
      avatar_url = COALESCE(NULLIF(excluded.avatar_url, ''), bm_users.avatar_url),
      last_seen_at = now()
  `, [provider, owner, email.slice(0, 255), name.slice(0, 120), avatar.slice(0, 500)]);
}

export async function listLibraryBooks(provider, owner) {
  const db = await ensureSchema();
  const {rows} = await db.query(`
    SELECT book_id AS id, title AS name, author, source_format AS "sourceFormat",
           word_count AS words, size_bytes AS size, updated_at AS "modifiedTime"
    FROM bm_library
    WHERE provider = $1 AND owner = $2
    ORDER BY updated_at DESC
    LIMIT 101
  `, [provider, owner]);
  return {files: rows.slice(0, 100), truncated: rows.length > 100};
}

export async function getLibraryBook(provider, owner, bookId) {
  const db = await ensureSchema();
  const {rows} = await db.query(
    'SELECT packet FROM bm_library WHERE provider = $1 AND owner = $2 AND book_id = $3',
    [provider, owner, bookId]
  );
  return rows[0]?.packet ?? null;
}

export async function saveLibraryBook({provider, owner, bookId, title, author = '', sourceFormat = '', words = 0, size = 0, packet}) {
  const db = await ensureSchema();
  await db.query(`
    INSERT INTO bm_library (provider, owner, book_id, title, author, source_format, word_count, size_bytes, packet, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
    ON CONFLICT (provider, owner, book_id) DO UPDATE SET
      title = excluded.title,
      author = excluded.author,
      source_format = excluded.source_format,
      word_count = excluded.word_count,
      size_bytes = excluded.size_bytes,
      packet = excluded.packet,
      updated_at = now()
  `, [provider, owner, bookId, title, author || null, sourceFormat || null, words, size, packet]);
}

export async function deleteLibraryBook(provider, owner, bookId) {
  const db = await ensureSchema();
  const result = await db.query(
    'DELETE FROM bm_library WHERE provider = $1 AND owner = $2 AND book_id = $3',
    [provider, owner, bookId]
  );
  return result.rowCount > 0;
}

export async function recordShareMetadata({shareId, provider, senderOwner = null, senderId = null, receiverId = null, bookId, title, packet = null, expiresAt = null}) {
  if (!isDatabaseConfigured()) return;
  const db = await ensureSchema();
  await db.query(`
    INSERT INTO bm_shares (share_id, provider, sender_owner, sender_id, receiver_id, book_id, title, packet, expires_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    ON CONFLICT (share_id) DO NOTHING
  `, [shareId, provider, senderOwner, senderId, receiverId, bookId, title, packet, expiresAt]);
}

export async function getShareRecord(shareId) {
  if (!isDatabaseConfigured()) return null;
  const db = await ensureSchema();
  const {rows} = await db.query(`
    SELECT share_id AS id, provider, sender_id AS "senderId", receiver_id AS "receiverId",
           book_id AS "bookId", title, packet, expires_at AS "expiresAt"
    FROM bm_shares
    WHERE share_id = $1 AND (expires_at IS NULL OR expires_at > now())
  `, [shareId]);
  return rows[0] || null;
}

export async function databaseStatus() {
  if (!isDatabaseConfigured()) return {configured: false, connected: false};
  const start = Date.now();
  try {
    const db = getPool();
    await db.query('SELECT 1');
    return {configured: true, connected: true, latencyMs: Date.now() - start};
  } catch {
    return {configured: true, connected: false};
  }
}

export async function closeDatabase() {
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
    schemaPromise = null;
  }
}
