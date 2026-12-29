# Borrowed Margins · Architecture

System architecture, security boundaries, caching strategy, and product design notes for **Borrowed Margins**.

---

## 1. System Overview

Borrowed Margins pairs a **local-first React 19 reader** (backed by IndexedDB v2) with a **stateless Node.js / Vercel serverless backend**, optional **PostgreSQL** persistence, **Redis** caching and rate limiting, a PostgreSQL rate-limit fallback, and an optional **Rust/Axum** 24-hour expiring share relay for Docker Compose deployments. If neither distributed limiter is available, limits are per process.

```mermaid
flowchart LR
  U["Browser Reader (React 19 + IndexedDB v2)"]
  CDN["Static Site (Vercel site/ or local Node)"]
  API["Backend API (backend/server.mjs or api/*.mjs)"]
  CACHE["Redis cache and sliding-window limits; memory cache fallback"]
  DB["PostgreSQL (users, library, capsules, shares, fixed-window limits)"]
  RELAY["Rust/Axum Relay (24 h Redis TTL)"]
  OAUTH["Google Drive / Dropbox OAuth"]
  AI["Sarvam AI (Saaras v4, Translate v1, Bulbul v4 Flash, 105B High)"]

  U --> CDN
  U --> API
  U --> OAUTH
  API --> CACHE
  API --> DB
  API --> RELAY
  RELAY --> CACHE
  API --> AI
```

### Layer Responsibilities

| Layer | Path | Responsibility |
| --- | --- | --- |
| Static assets & styles | `public/` | `index.html`, `privacy.html`, `style.css`, `favicon.svg`, offline fonts (`Fraunces`, `DM Sans`), starter books (`public/books/*.txt`) |
| Isomorphic domain | `shared/` | Core capsule/streak/stats logic (`core.js`), `.marginbook` codec (`exchange.js`), gzip AES-256-GCM crypto (`crypto.js`), reader sync merge (`reader-sync.js`), Markdown AST parser (`markdown.js`), 11-language registry & v4 speaker resolver (`languages.js`), Gutenberg cleanup (`gutenberg.js`), story themes (`stories.js`) |
| Frontend client | `client/` | Shell (`app.js`), React 19 views (`components/`), shadcn-style UI (`components/ui/`), plain-CSS React Bits motion (`components/reactbits/`), PDF/EPUB/DOCX/MD importers, IndexedDB v2 (`lib/library-store.js`), OAuth (`lib/cloud.js`) |
| Backend services | `backend/` | HTTP server (`server.mjs`), shared CSRF/CSP/body helpers (`http.mjs`), PostgreSQL repository (`db.mjs`), Redis/LRU cache (`cache.mjs`), sliding-window limiter (`rate-limit.mjs`), Sarvam adapter (`sarvam.mjs`), library/capsules/shares handlers |
| Serverless adapters | `api/` | 6 Vercel functions (`cloud-config`, `health`, `library`, `capsules`, `shares`, and consolidated `sarvam` router via `vercel.json` rewrites) delegating directly to `backend/` |
| Expiring share relay | `relay/` | Rust/Axum microservice storing book snapshots keyed by UUID in Redis (`SET book:<uuid> NX EX 86400`) |
| Build & tests | `scripts/`, `test/` | esbuild client bundler, portable single-file HTML generator, preview assembler, and the Node test suite |

---

## 2. API Surface

All `POST` Sarvam and share-creation routes enforce same-origin CSRF checks (`Origin` matches host + `X-BM-Request: 1`) on **both** `backend/server.mjs` and `api/*.mjs` (via `backend/http.mjs`). Only the backend reads `SARVAM_API_KEY`, `DATABASE_URL`, and `REDIS_URL`.

### Sarvam AI Routes

| Route | Limit / Input | Upstream Call | Response / Cache |
| --- | --- | --- | --- |
| `POST /api/transcribe` | `1.5 MB` audio | `/speech-to-text` (`saaras:v4`, `codemix` or `translate`) + optional Translate v1 chaining | `{transcript, originalTranscript?, sourceLanguage?, targetLanguage?}` |
| `POST /api/translate` | `16 KB` JSON (≤ 2,000 chars, parallel batches) | `/translate` (`sarvam-translate:v1` with script/LID inference; `mayura:v1` for `code-mixed`) | `{translatedText, paragraphs, sourceLanguage, targetLanguage, model}` · 24 h cache |
| `POST /api/speak` | `16 KB` JSON (≤ 2,500 chars) | `/text-to-speech` (`bulbul:v4-flash`, 48 kHz `mp3`, 12 audiobook/narrator personas, legacy v3 mapping, `temperature` + `pace` presets) | `{audio, mime, languageCode, speaker}` · 1 h cache (≤ 1.2 MB) |
| `POST /api/translate-and-speak` | `16 KB` JSON (≤ 2,000 chars) | `/translate` + `/text-to-speech` in one round trip (used by Reader & Note modal **Listen**) | `{translatedText, paragraphs, sourceLanguage, targetLanguage, audio, mime, speaker}` |
| `POST /api/detect-language` | `16 KB` JSON (≤ 1,000 char sample) | `/text-lid` (explicitly triggered from Book language options or Devanagari disambiguation) | `{languageCode, scriptCode?}` · 24 h cache |
| `POST /api/transliterate` | `16 KB` JSON (≤ 4,000 chars, parallel per-paragraph chunks) | `/transliterate` | `{transliteratedText, paragraphs, sourceLanguage, targetLanguage}` · 24 h cache |
| `POST /api/voices/list` · `/create` · `/delete` · `/clone` | `1.5 MB` ref clip / `16 KB` JSON (≤ 1,000 chars) | `/voices`, `/voices/create`, `/voices/delete/:id`, `/voices/clone` | Saved custom voices (Beta) & cached MP3 narration (1 h TTL) |
| `POST /api/ocr/parse` · `/status` | `4 MB` PDF/PNG/JPEG/WebP / `1 KB` JSON | `/doc-ai/v1/job/parse` (`model: "sarvam-vision-v1"`), `/status`, `/results` | Async Sarvam Vision OCR → Markdown text for book import |
| `POST /api/recap` | `16 KB` JSON (≤ 6,000 chars) | `/v2/chat/completions` (`sarvam-105b`, `reasoning_effort: "high"`, `max_tokens: 1024`) | `{recap, languageCode}` · 24 h cache |
| `POST /api/ask` | `16 KB` JSON (≤ 400 q / 6,000 excerpt) | `/v2/chat/completions` (`sarvam-105b`, `reasoning_effort: "high"`, `max_tokens: 1024`) | `{answer, languageCode}` · 24 h cache |
| `POST /api/align-words` | `1.5 MB` audio | `/speech-to-text` (`saaras:v4`, `verbatim`, `timestamp_granularity="word"`) | `{words: [{text, start, end}], languageCode}` · 1 h cache |
| `POST /api/explain` | `16 KB` JSON (≤ 1,000 chars) | `/v2/chat/completions` (`sarvam-105b`, `reasoning_effort: "high"`, `max_tokens: 1024`) | `{explanation, languageCode}` · 24 h cache |
| `POST /api/theme` | `8 KB` JSON (≤ 650 note / 1,250 scene) | `/v2/chat/completions` (`sarvam-105b`, `reasoning_effort: "high"`, strict JSON schema) | `{match: {theme, quote} \| null}` — quote verified verbatim on both server & client |
| `POST /api/sarvam/check/:model` | Empty body (local author server only) | Built-in demo clip/scene for `saaras` or `105b` | Connection health check |

### Cloud, Sync & Status Routes

| Route | Auth | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Reports PostgreSQL, cache backend, distributed rate-limit backend, relay, OAuth, and Sarvam configuration. It does not test every model. |
| `GET /api/cloud-config` | Public | Exposes public OAuth client IDs and feature flags (never secrets). |
| `GET / PUT / DELETE /api/library` | Verified Bearer token (`X-BM-Provider`) | Per-account book snapshot backups (≤ 4 MB per book, cache-aside) and `?readerState=1` reading streak/progress/favorites/profile sync (`bm_reader_state`, atomic version CAS). |
| `GET / PUT / DELETE /api/capsules` | Verified Bearer token (`X-BM-Provider`) | Cursor-paginated sync for outgoing capsules (`ownCursor`, 200/page) and incoming inbox (`inboxCursor`, 100/page), plus `scope=all\|own\|inbox`. Client maintains durable offline delete queue. |
| `POST /api/shares` · `GET /api/shares/:id` · `?notifications=1` · `DELETE ?notificationId=` | Same-origin CSRF on `POST`; Bearer auth for notifications & email-targeted shares | Creates/fetches gzip-compressed `bm-enc-1` 7-day PostgreSQL share links (≤ 4 MB) or 24 h Rust relay links (≤ 30 MB). Email-targeted shares verify recipient exists in `bm_users` (404 `USER_NOT_FOUND`), block self-shares (400 `SELF_SHARE`), and deliver to the recipient's Bell **Notifications**. |

---

## 3. Caching & Rate Limiting

### Cache-Aside Policy (`backend/cache.mjs`)

- Connects to Redis when `REDIS_URL` is configured; otherwise falls back to a bounded in-memory LRU (**500 entries / 16 MB total cap** with per-entry size guard). Cache storage and rate limiting have separate fallback behavior.
- Every key is prefixed with `bm:` in Redis.

| Cache Key | TTL | Invalidation / Notes |
| --- | --- | --- |
| `bm:auth:<provider>:<sha256>` | 120 s | Avoids redundant OAuth userinfo calls |
| `bm:lib:list:<provider>:<owner>` | 60 s | Cleared on `PUT` / `DELETE /api/library` |
| `bm:lib:book:<provider>:<owner>:<id>` | 300 s | Cleared on `PUT` / `DELETE /api/library?id=<id>` |
| `bm:capsules:own:<provider>:<owner>` | 25 s | Unpaginated first page (`{rows, nextCursor}`); cleared on `PUT` / `DELETE /api/capsules` |
| `bm:capsules:account-inbox:<provider>:<owner>` | 25 s | Unpaginated first inbox page; invalidated on send/delete |
| `bm:rstate:v1:<provider>:<owner>` | 20 s | Cached `bm_reader_state` streaks/progress snapshot; invalidated on `PUT` |
| `bm:notif:v1:<provider>:<owner>` | 20 s | Recipient shared-book notifications; invalidated on share create/dismiss |
| `bm:share:v2:<uuid>` | At most 1 h and never beyond link expiry | Cached PostgreSQL book share; versioned namespace avoids old overlong entries |
| `bm:tr:v2:<model>:<target>:<mode>:<sha256(text)>` | 24 h | Sarvam Translate v1 / Mayura v1 translations |
| `bm:lid:<sha256(sample)>` | 24 h | Sarvam Language ID (`/text-lid`) detections |
| `bm:tl:<src>:<target>:<sha256(text)>` | 24 h | Sarvam Transliteration (`/transliterate`) phonetic conversions |
| `bm:tts:v4:<lang>:<speaker>:<pace>:<temp>:<sha256(text)>` | 1 h | Bulbul v4 Flash 48 kHz MP3 data URLs (≤ 1.2 MB) |
| `bm:vclone:<voiceId>:<lang>:<sha256(text)>` | 1 h | Instant Voice Cloning MP3 data URLs (≤ 800 KB) |
| `bm:ex:<lang>:<sha256(text\|book)>` | 24 h | Sarvam 105B passage explanations |
| `bm:rl:<scope>:<sha256>:<bucket>` | `2 × window` | Atomic Redis Lua sliding-window counter; PostgreSQL fixed-window fallback is in `bm_rate_limits`, then per-process memory |
| `book:<uuid>` (relay) | 24 h | `SET NX EX 86400`, no-eviction 256 MB Redis instance |

### Rate Limits (`backend/rate-limit.mjs`)

Redis uses an atomic sliding-window counter. If Redis is unavailable and `DATABASE_URL` is configured, an atomic PostgreSQL fixed-window counter provides distributed limits. Otherwise the fallback is an isolated per-process memory window. Responses include `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`, and `RateLimit-Policy`; rejected requests include `Retry-After`. Keys are SHA-256 hashed; `X-Forwarded-For` is trusted only when `TRUST_PROXY=1` or running on Vercel.

| Scope | Endpoints | Limit | Key |
| --- | --- | --- | --- |
| `sarvam` | `/api/transcribe`, `/api/align-words`, `/api/translate`, `/api/speak`, `/api/translate-and-speak`, `/api/detect-language`, `/api/transliterate`, `/api/voices/*`, `/api/ocr/*`, `/api/ask`, `/api/recap`, `/api/explain`, `/api/theme` | 15 / 60 s | Client IP |
| `sarvam-check` | `/api/sarvam/check/*` | 6 / 60 s | Client IP |
| `share-create` | `POST /api/shares` | 10 / 60 s | Client IP |
| `share-read` | `GET /api/shares/:id` | 60 / 60 s | Client IP |
| `library-auth` | `/api/library`, `/api/capsules` (pre-auth gate) | 60 / 60 s | Client IP |
| `library-read` | `GET /api/library` | 120 / 60 s | `provider:owner` |
| `library-write` | `PUT /api/library` | 20 / 60 s | `provider:owner` |
| `library-delete` | `DELETE /api/library` | 20 / 60 s | `provider:owner` |
| `public-config` | `/api/cloud-config`, `/api/health`, `/api/status` | 120 / 60 s | Client IP |

---

## 4. Storage, Formats & Security Model

### Local Persistence (`client/lib/library-store.js`)

- **IndexedDB v2** stores each book as its own record (`books` object store) and keeps reading order, notes, progress, preferences, profile, and reading streak activity in `shelf`.
- IndexedDB transactions compare the last aligned revision and merge independent tab edits into the latest saved shelf. Other tabs see the combined shelf on reload. A failed write leaves a retry action available.
- In-progress **Leave a note** drafts persist in `localStorage` (`bm-note-draft`) and clear automatically when sealed.
- OAuth access tokens (`bm-oauth-sessions`) stay in `localStorage` only until expiry or sign-out, syncing across tabs via the `storage` event; any `401` disconnects immediately.

### Reader state across devices

When PostgreSQL is configured (`libraryEnabled()`), the browser syncs `bm-state-1` (reading streaks, per-book progress, favorites, profile bio, and reader preferences) directly to **`bm_reader_state`** via `GET / PUT /api/library?readerState=1`, using atomic version CAS (`sync_version`) — working for **both Google and Dropbox without requiring Drive scope**. On static/Drive-only deployments, it falls back to `borrowed-margins-state.json` inside the provider’s app folder. `runReaderStateSync` fetches, merges monotonically (`activity.days` takes max per day), and retries on `409 Conflict`. Restoring book files is separate. See [the merge implementation](shared/reader-sync.js) and [provider/DB operations](client/lib/cloud.js).

### Starter catalog

The Discover view searches the four bundled titles locally. Each entry has a stable book ID, which the bookshelf uses to offer **Read book** for an existing copy. Adding *The Window Seat* does not insert a sample note into the user's Capsules inbox. On the web, the client loads the selected classic from `/books/`. The portable build embeds the same texts in the HTML so readers can add them offline. See [the catalog](client/lib/discover-books.js) and [portable build](scripts/bundle.mjs).

### Book & Capsule Codecs (`shared/exchange.js`, `shared/core.js`)

- **Import limits**: up to **25 MB** source file, **60 MB** expanded EPUB/DOCX archive, **10M characters** / **30,000 scenes** per book, and **30 MB** `.marginbook` packets.
- **Starter books**: Project Gutenberg preambles are moved behind the story body so reading begins at Chapter I while retaining the complete Project Gutenberg license at the end.
- **Safe Markdown rendering**: `shared/markdown.js` parses headings, emphasis, strikethrough, inline/fenced code, blockquotes, lists, tasks, tables, and safe `http(s)` links directly into React elements (zero raw HTML injection).
- **Audio capsules (`bm1`)**: capped at **1.5 MB** raw / 20 s clips, strict MIME allowlist, and base64 validation. Note sealing is a reading experience — exported `.margin` / `.marginbook` files are unencrypted JSON, so users are warned to share only with trusted recipients.
- **Passage anchors**: new notes record an exact UTF-16 selection, a normalized quote fingerprint, 32-character prefix/suffix context, and a context-derived passage ID. Exact coordinates resolve first. If import normalization moves text, NFC/whitespace-normalized quote matching searches the book and only a single context-compatible candidate can relocate the note. Multiple matches are explicitly ambiguous and do not reveal a note. Legacy `bm1` files remain readable at their exact location; without context evidence they do not relocate after an exact miss. This is conservative recovery, not unrestricted fuzzy attachment.
- **Capsule access**: a synced reply can address its parent author only when the caller's verified account or verified email is the parent recipient. A recipient deleting a note records a `bm_capsule_hidden` tombstone; only the original sender can delete the shared row. PostgreSQL integration coverage uses a disposable local database.
- **Privacy limits**: account backups, notes, recordings, and shares are plaintext in PostgreSQL; portable files are plaintext JSON; expiring links are bearer links. OAuth access tokens persist in browser `localStorage` until expiration or sign-out. Sealing and spoiler controls are product behavior, not cryptographic confidentiality. Q&A and recap receive excerpts selected by the client; the server cannot independently establish read progress for a local-only book.
- **Encrypted one-click share links (`bm-enc-1`)**: `shared/crypto.js` gzip-compresses (`cmp: "gzip"` via `CompressionStream('gzip')`) before AES-256-GCM encrypting one-click share links on **both** the PostgreSQL and Rust relay paths (with bounded `45 MB` decompression guard). **“Anyone with link”** keeps the `#key=` fragment strictly client-side (zero-knowledge). Email-targeted notification shares store `share_key` on the recipient-scoped `bm_shares` row so the recipient can decrypt from their Bell inbox. Legacy `bm1` / `bm-book-1` downloads and `bm_capsules` / `bm_library` rows remain plaintext and compatible.
- **Reader controls**: scene progress includes an estimated reading time, the scene number opens a jump control, and reader chrome stays in place across scene changes. These are client presentation behaviors and do not alter stored book or capsule formats.
- **CSP parity**: `backend/http.mjs`, `backend/server.mjs`, and `vercel.json` share an identical Content Security Policy (tested automatically in `test/`), allowing Google Fonts, Google Identity Services, Google Picker, and Dropbox APIs with `object-src 'none'`, `base-uri 'none'`, and `frame-ancestors 'none'`.

### Passage and sync data flows

```mermaid
sequenceDiagram
  participant Reader as Browser reader
  participant IDB as IndexedDB v2
  participant API as Account API
  participant PG as PostgreSQL
  Reader->>IDB: Save book + note with revision check
  Reader->>API: Sync capsule with verified OAuth bearer
  API->>PG: Parameterized sender-owned upsert
  PG-->>API: Source row + recipient address
  API-->>Reader: Saved / conflict / unavailable
  Reader->>IDB: Preserve local source on failure
  Reader->>Reader: Resolve exact anchor, then unique normalized match
```

The account capsule sync and provider reader-state merge are separate channels. IndexedDB compares revisions and applies local changes to the latest shelf; provider revision checks detect some cloud conflicts but do not guarantee atomic Google Drive writes or recovery of every interrupted upload. See [TECHNICAL_AUDIT.md](TECHNICAL_AUDIT.md) for measured results and open work.

---

## 5. Key Engineering Decisions

| Decision | Why | Tradeoff / Next Step |
| --- | --- | --- |
| **Zero-Tailwind custom CSS** | Full typographic control (`Figtree` + `Newsreader`), CSP compatibility, and light/dark cobalt archival tokens. | Maintain media queries carefully across breakpoints; the current client bundle is **919 KB** uncompressed (**297 KB** gzipped). |
| **Record-per-book IndexedDB v2** | Importing a 4M+ character novel writes once; page turns and streak updates stay instant. | Base64 audio inside JSON adds ~33% overhead; move media to object storage (R2/S3) if libraries grow media-heavy. |
| **Narration tracking** | The reader uses word timestamps when available and estimates position from paragraph playback progress otherwise. Browsers with CSS Custom Highlight support paint sentence and word ranges over the existing text nodes, preserving wrapping and inline formatting. | Estimated timing can drift around pauses. Romanized text uses weighted timing. |
| **Dual share backends** | Postgres `/api/shares` works on Vercel (7-day TTL, ≤ 4 MB); Rust/Axum + Redis relay handles Docker self-hosting (24 h TTL, ≤ 30 MB). | The crypto helper is not wired into sharing; links and stored packets remain plaintext bearer material. |
| **Backend-only configuration** | Keeps the Sarvam key and database credentials out of the browser. | Redis enables shared caching and sliding-window limits; PostgreSQL provides a distributed fixed-window fallback when Redis is unavailable. |
