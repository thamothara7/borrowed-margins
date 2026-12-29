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
      ALTER TABLE bm_shares ADD COLUMN IF NOT EXISTS recipient_provider text;
      ALTER TABLE bm_shares ADD COLUMN IF NOT EXISTS recipient_owner text;
      ALTER TABLE bm_shares ADD COLUMN IF NOT EXISTS sender_name text;
      ALTER TABLE bm_shares ADD COLUMN IF NOT EXISTS book_title text;
      ALTER TABLE bm_shares ADD COLUMN IF NOT EXISTS note_count integer NOT NULL DEFAULT 0;
      ALTER TABLE bm_shares ADD COLUMN IF NOT EXISTS share_key text;
      ALTER TABLE bm_shares ADD COLUMN IF NOT EXISTS dismissed_at timestamptz;

      CREATE INDEX IF NOT EXISTS bm_shares_receiver_idx
        ON bm_shares (lower(receiver_id), created_at DESC);

      CREATE INDEX IF NOT EXISTS bm_shares_recipient_account_idx
        ON bm_shares (recipient_provider, recipient_owner, created_at DESC)
        WHERE dismissed_at IS NULL;

      CREATE TABLE IF NOT EXISTS bm_capsules (
        capsule_id uuid PRIMARY KEY,
        sender_provider text NOT NULL,
        sender_owner text NOT NULL,
        sender_email text,
        sender_name text NOT NULL,
        recipient_email text,
        box text NOT NULL DEFAULT 'outgoing',
        theme text,
        reply_to uuid,
        book_id text,
        found_in text,
        found_on integer,
        where_label text,
        packet text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      ALTER TABLE bm_capsules ADD COLUMN IF NOT EXISTS recipient_provider text;
      ALTER TABLE bm_capsules ADD COLUMN IF NOT EXISTS recipient_owner text;
      CREATE INDEX IF NOT EXISTS bm_capsules_account_recipient_idx
        ON bm_capsules (recipient_provider, recipient_owner);

      CREATE INDEX IF NOT EXISTS bm_capsules_sender_idx
        ON bm_capsules (sender_provider, sender_owner, updated_at DESC);

      CREATE INDEX IF NOT EXISTS bm_capsules_sender_cursor_idx
        ON bm_capsules (sender_provider, sender_owner, updated_at DESC, capsule_id DESC);

      CREATE INDEX IF NOT EXISTS bm_capsules_recipient_idx
        ON bm_capsules (lower(recipient_email), created_at DESC);

      CREATE INDEX IF NOT EXISTS bm_capsules_recipient_cursor_idx
        ON bm_capsules (lower(recipient_email), created_at DESC, capsule_id DESC);

      CREATE TABLE IF NOT EXISTS bm_capsule_hidden (
        capsule_id uuid NOT NULL,
        recipient_provider text NOT NULL,
        recipient_owner text NOT NULL,
        PRIMARY KEY (capsule_id, recipient_provider, recipient_owner)
      );

      CREATE TABLE IF NOT EXISTS bm_rate_limits (
        rate_key text NOT NULL,
        bucket bigint NOT NULL,
        count integer NOT NULL DEFAULT 1,
        expires_at timestamptz NOT NULL,
        PRIMARY KEY (rate_key, bucket)
      );

      CREATE INDEX IF NOT EXISTS bm_rate_limits_expires_idx
        ON bm_rate_limits (expires_at);

      CREATE TABLE IF NOT EXISTS bm_reader_state (
        provider text NOT NULL,
        owner text NOT NULL,
        sync_version integer NOT NULL DEFAULT 0,
        state_json jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (provider, owner)
      );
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

export async function findUserByEmail(email) {
  const clean = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!clean) return null;
  const db = await ensureSchema();
  const {rows} = await db.query(`
    SELECT provider, owner, email, display_name AS "displayName"
    FROM bm_users
    WHERE lower(email) = $1
    ORDER BY last_seen_at DESC
    LIMIT 1
  `, [clean]);
  return rows[0] || null;
}

export async function recordShareMetadata({
  shareId, provider, senderOwner = null, senderId = null, senderName = null,
  receiverId = null, recipientProvider = null, recipientOwner = null,
  bookId, title, bookTitle = null, noteCount = 0, shareKey = null,
  packet = null, expiresAt = null
}) {
  if (!isDatabaseConfigured()) return;
  const db = await ensureSchema();
  await db.query(`
    INSERT INTO bm_shares (
      share_id, provider, sender_owner, sender_id, sender_name,
      receiver_id, recipient_provider, recipient_owner,
      book_id, title, book_title, note_count, share_key, packet, expires_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
    ON CONFLICT (share_id) DO NOTHING
  `, [
    shareId, provider, senderOwner, senderId, senderName,
    receiverId ? receiverId.toLowerCase() : null, recipientProvider, recipientOwner,
    bookId, title, bookTitle, Math.max(0, Math.floor(Number(noteCount) || 0)), shareKey, packet, expiresAt
  ]);
}

export async function listShareNotifications({provider, owner, email = ''}) {
  if (!isDatabaseConfigured()) return [];
  const cleanEmail = email ? email.trim().toLowerCase() : '';
  const db = await ensureSchema();
  const {rows} = await db.query(`
    SELECT share_id AS id,
           COALESCE(book_title, title) AS title,
           sender_id AS "senderEmail",
           sender_name AS "senderName",
           note_count AS "noteCount",
           share_key AS "shareKey",
           created_at AS "createdAt",
           expires_at AS "expiresAt"
    FROM bm_shares
    WHERE dismissed_at IS NULL
      AND (expires_at IS NULL OR expires_at > now())
      AND (
        (recipient_provider = $1 AND recipient_owner = $2)
        OR ($3 <> '' AND lower(receiver_id) = $3)
      )
      AND NOT (sender_owner IS NOT NULL AND sender_owner = $2)
    ORDER BY created_at DESC
    LIMIT 50
  `, [provider, owner, cleanEmail]);
  return rows;
}

export async function dismissShareNotification({provider, owner, email = '', shareId}) {
  if (!isDatabaseConfigured()) return false;
  const cleanEmail = email ? email.trim().toLowerCase() : '';
  const db = await ensureSchema();
  const result = await db.query(`
    UPDATE bm_shares
    SET dismissed_at = now()
    WHERE share_id = $1
      AND dismissed_at IS NULL
      AND (
        (recipient_provider = $2 AND recipient_owner = $3)
        OR ($4 <> '' AND lower(receiver_id) = $4)
      )
    RETURNING share_id
  `, [shareId, provider, owner, cleanEmail]);
  return result.rowCount > 0;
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

export async function replyRecipient({capsuleId, provider, owner, email}) {
  const db = await ensureSchema();
  const cleanEmail = email || '';
  const {rows} = await db.query(`
    SELECT sender_provider AS provider, sender_owner AS owner FROM bm_capsules
    WHERE capsule_id = $1 AND NOT (sender_provider = $3 AND sender_owner = $4)
      AND (recipient_provider = $3 AND recipient_owner = $4
        OR ($2 <> '' AND lower(recipient_email) = lower($2)))
      AND NOT EXISTS (
        SELECT 1 FROM bm_capsule_hidden hidden
        WHERE hidden.capsule_id = bm_capsules.capsule_id
          AND hidden.recipient_provider = $3 AND hidden.recipient_owner = $4
      )
  `, [capsuleId, cleanEmail, provider, owner]);
  if (rows[0]) return rows[0];

  // Fallback: allow replying to a margin note that arrived inside an email-targeted book share (bm_shares).
  const {rows: shareRows} = await db.query(`
    SELECT c.sender_provider AS provider, c.sender_owner AS owner
    FROM bm_capsules c
    WHERE c.capsule_id = $1
      AND NOT (c.sender_provider = $3 AND c.sender_owner = $4)
      AND NOT EXISTS (
        SELECT 1 FROM bm_capsule_hidden hidden
        WHERE hidden.capsule_id = c.capsule_id
          AND hidden.recipient_provider = $3 AND hidden.recipient_owner = $4
      )
      AND EXISTS (
        SELECT 1 FROM bm_shares s
        WHERE s.note_count > 0
          AND (
            (s.recipient_provider = $3 AND s.recipient_owner = $4)
            OR ($2 <> '' AND lower(s.receiver_id) = lower($2))
          )
          AND (
            (s.sender_owner IS NOT NULL AND s.sender_owner = c.sender_owner)
            OR (s.sender_id IS NOT NULL AND c.sender_email IS NOT NULL AND lower(s.sender_id) = lower(c.sender_email))
          )
          AND (s.book_id = 'encrypted' OR c.book_id IS NULL OR s.book_id = c.book_id)
      )
    LIMIT 1
  `, [capsuleId, cleanEmail, provider, owner]);
  return shareRows[0] || null;
}

export async function saveCapsule({
  capsuleId, senderProvider, senderOwner, senderEmail = null, senderName,
  recipientEmail = null, recipientProvider = null, recipientOwner = null, box = 'outgoing', theme = null, replyTo = null,
  bookId = null, foundIn = null, foundOn = null, whereLabel = null, packet
}) {
  const db = await ensureSchema();
  const result = await db.query(`
    INSERT INTO bm_capsules (
      capsule_id, sender_provider, sender_owner, sender_email, sender_name,
      recipient_email, box, theme, reply_to, book_id, found_in, found_on,
      where_label, packet, recipient_provider, recipient_owner, updated_at
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,now())
    ON CONFLICT (capsule_id) DO UPDATE SET
      recipient_provider = COALESCE(excluded.recipient_provider, bm_capsules.recipient_provider),
      recipient_owner = COALESCE(excluded.recipient_owner, bm_capsules.recipient_owner),
      sender_email = COALESCE(excluded.sender_email, bm_capsules.sender_email),
      recipient_email = COALESCE(excluded.recipient_email, bm_capsules.recipient_email),
      box = excluded.box,
      found_in = excluded.found_in,
      found_on = excluded.found_on,
      where_label = excluded.where_label,
      packet = excluded.packet,
      updated_at = now()
    WHERE bm_capsules.sender_provider = excluded.sender_provider
      AND bm_capsules.sender_owner = excluded.sender_owner
    RETURNING capsule_id AS id
  `, [
    capsuleId, senderProvider, senderOwner, senderEmail || null, senderName,
    recipientEmail ? recipientEmail.toLowerCase() : null, box, theme, replyTo,
    bookId, foundIn, Number.isInteger(foundOn) ? foundOn : null, whereLabel, packet, recipientProvider, recipientOwner
  ]);
  return result.rowCount > 0;
}

function encodeCapsuleCursor(timestamp, id) {
  const iso = timestamp instanceof Date ? timestamp.toISOString() : String(timestamp || '');
  if (!iso || !id) return null;
  return Buffer.from(JSON.stringify({t: iso, id}), 'utf8').toString('base64url');
}

export function decodeCapsuleCursor(raw) {
  if (!raw || typeof raw !== 'string' || raw.length > 200) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.t !== 'string' || typeof parsed.id !== 'string') return null;
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(parsed.id)) return null;
    const ms = Date.parse(parsed.t);
    if (!Number.isFinite(ms)) return null;
    return {t: parsed.t, id: parsed.id};
  } catch {
    return null;
  }
}

export async function listCapsulesForAccount({
  provider,
  owner,
  email = '',
  ownCursor = null,
  inboxCursor = null,
  ownLimit = 200,
  inboxLimit = 100,
  scope = 'all'
}) {
  const db = await ensureSchema();
  const cleanEmail = email ? email.trim().toLowerCase() : '';
  const safeOwnLimit = Math.max(1, Math.min(200, Math.floor(Number(ownLimit) || 200)));
  const safeInboxLimit = Math.max(1, Math.min(100, Math.floor(Number(inboxLimit) || 100)));

  let own = [];
  let ownNextCursor = null;
  if (scope === 'all' || scope === 'own') {
    const params = [provider, owner, safeOwnLimit + 1];
    let cursorClause = '';
    if (ownCursor) {
      params.push(ownCursor.t, ownCursor.id);
      cursorClause = 'AND (updated_at, capsule_id) < ($4::timestamptz, $5::uuid)';
    }
    const {rows: ownRows} = await db.query(`
      SELECT capsule_id AS id, sender_name AS "senderName", sender_email AS "senderEmail",
             (recipient_email IS NOT NULL OR recipient_owner IS NOT NULL) AS delivered,
             recipient_email AS "recipientEmail", box, theme, reply_to AS "replyTo",
             book_id AS "bookId", found_in AS "foundIn", found_on AS "foundOn",
             where_label AS "where", packet, updated_at AS "updatedAt"
      FROM bm_capsules
      WHERE sender_provider = $1 AND sender_owner = $2
        ${cursorClause}
      ORDER BY updated_at DESC, capsule_id DESC
      LIMIT $3
    `, params);
    if (ownRows.length > safeOwnLimit) {
      own = ownRows.slice(0, safeOwnLimit);
      const last = own[own.length - 1];
      ownNextCursor = encodeCapsuleCursor(last.updatedAt, last.id);
    } else {
      own = ownRows;
    }
  }

  let inbox = [];
  let inboxNextCursor = null;
  if (scope === 'all' || scope === 'inbox') {
    const params = [cleanEmail, provider, owner, safeInboxLimit + 1];
    let cursorClause = '';
    if (inboxCursor) {
      params.push(inboxCursor.t, inboxCursor.id);
      cursorClause = 'AND (created_at, capsule_id) < ($5::timestamptz, $6::uuid)';
    }
    const res = await db.query(`
      SELECT capsule_id AS id, sender_name AS "senderName", sender_email AS "senderEmail",
             recipient_email AS "recipientEmail", 'waiting' AS box, theme, reply_to AS "replyTo",
             book_id AS "bookId", NULL AS "foundIn", NULL AS "foundOn",
             NULL AS "where", packet, created_at AS "updatedAt"
      FROM bm_capsules
      WHERE ((($1 <> '' AND lower(recipient_email) = $1)
        OR (recipient_provider = $2 AND recipient_owner = $3)))
        AND NOT (sender_provider = $2 AND sender_owner = $3)
        AND NOT EXISTS (
          SELECT 1 FROM bm_capsule_hidden hidden
          WHERE hidden.capsule_id = bm_capsules.capsule_id
            AND hidden.recipient_provider = $2 AND hidden.recipient_owner = $3
        )
        ${cursorClause}
      ORDER BY created_at DESC, capsule_id DESC
      LIMIT $4
    `, params);
    if (res.rows.length > safeInboxLimit) {
      inbox = res.rows.slice(0, safeInboxLimit);
      const last = inbox[inbox.length - 1];
      inboxNextCursor = encodeCapsuleCursor(last.updatedAt, last.id);
    } else {
      inbox = res.rows;
    }
  }

  return {own, inbox, ownNextCursor, inboxNextCursor};
}

export async function deleteCapsule({provider, owner, email = '', capsuleId}) {
  const db = await ensureSchema();
  const cleanEmail = email ? email.trim().toLowerCase() : '';
  const hidden = await db.query(`
    INSERT INTO bm_capsule_hidden (capsule_id, recipient_provider, recipient_owner)
    SELECT capsule_id, $2, $3 FROM bm_capsules
    WHERE capsule_id = $1 AND NOT (sender_provider = $2 AND sender_owner = $3)
      AND (($4 <> '' AND lower(recipient_email) = $4)
        OR (recipient_provider = $2 AND recipient_owner = $3))
    ON CONFLICT DO NOTHING RETURNING capsule_id
  `, [capsuleId, provider, owner, cleanEmail]);
  if (hidden.rowCount) return {deleted: true, recipientEmail: null};
  const result = await db.query(`
    DELETE FROM bm_capsules
    WHERE capsule_id = $1 AND sender_provider = $2 AND sender_owner = $3
    RETURNING recipient_email AS "recipientEmail", recipient_provider AS "recipientProvider",
              recipient_owner AS "recipientOwner"
  `, [capsuleId, provider, owner]);
  return {deleted: result.rowCount > 0, recipientEmail: result.rows[0]?.recipientEmail || null,
    recipientProvider: result.rows[0]?.recipientProvider || null, recipientOwner: result.rows[0]?.recipientOwner || null};
}

export async function databaseFixedWindow(key, windowSeconds, limit, nowMs = Date.now()) {
  if (!isDatabaseConfigured()) return null;
  const winSec = Math.max(1, Math.floor(windowSeconds));
  const winMs = winSec * 1000;
  const bucket = Math.floor(nowMs / winMs);
  const resetAt = (bucket + 1) * winSec;
  const expiresAt = new Date((bucket + 2) * winMs).toISOString();
  try {
    const db = await ensureSchema();
    const res = await db.query(`
      INSERT INTO bm_rate_limits (rate_key, bucket, count, expires_at)
      VALUES ($1, $2, 1, $3)
      ON CONFLICT (rate_key, bucket)
      DO UPDATE SET count = bm_rate_limits.count + 1
      RETURNING count
    `, [key, bucket, expiresAt]);
    const count = Number(res.rows[0]?.count || 1);
    if (Math.random() < 0.02) {
      db.query('DELETE FROM bm_rate_limits WHERE expires_at < now()').catch(() => {});
    }
    const allowed = count <= limit;
    return {
      allowed,
      count,
      remaining: Math.max(0, limit - count),
      limit,
      resetAt,
      retryAfter: allowed ? 0 : Math.max(1, resetAt - Math.floor(nowMs / 1000)),
      backend: 'postgres'
    };
  } catch {
    return null;
  }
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

export async function getReaderState(provider, owner) {
  const db = await ensureSchema();
  const {rows} = await db.query(
    'SELECT sync_version AS "syncVersion", state_json AS state FROM bm_reader_state WHERE provider = $1 AND owner = $2',
    [provider, owner]
  );
  if (!rows[0]) return null;
  return {
    syncVersion: Number(rows[0].syncVersion) || 0,
    payload: rows[0].state
  };
}

export async function saveReaderState({provider, owner, syncVersion, expectedVersion = null, payload}) {
  const db = await ensureSchema();
  if (expectedVersion === null || expectedVersion === undefined) {
    const inserted = await db.query(`
      INSERT INTO bm_reader_state (provider, owner, sync_version, state_json, updated_at)
      VALUES ($1, $2, $3, $4::jsonb, now())
      ON CONFLICT (provider, owner) DO NOTHING
      RETURNING sync_version AS "syncVersion"
    `, [provider, owner, syncVersion, JSON.stringify(payload)]);
    if (inserted.rowCount > 0) return {ok: true, conflict: false, syncVersion: Number(inserted.rows[0].syncVersion)};
    return {ok: false, conflict: true};
  }
  const updated = await db.query(`
    UPDATE bm_reader_state
    SET sync_version = $3, state_json = $4::jsonb, updated_at = now()
    WHERE provider = $1 AND owner = $2 AND sync_version = $5
    RETURNING sync_version AS "syncVersion"
  `, [provider, owner, syncVersion, JSON.stringify(payload), expectedVersion]);
  if (updated.rowCount > 0) return {ok: true, conflict: false, syncVersion: Number(updated.rows[0].syncVersion)};
  return {ok: false, conflict: true};
}

export async function closeDatabase() {
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
    schemaPromise = null;
  }
}
