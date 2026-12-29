<p align="center">
  <img src="public/favicon.svg" width="52" height="52" alt="Borrowed Margins logo">
</p>

<h1 align="center">Borrowed Margins</h1>

<p align="center">
  <strong>Read together, pages apart.</strong><br>
  A local-first reader where you pin voice or text notes to passages, translate and listen across 11 Indian languages with Sarvam AI, and share spoiler-free links with friends.
</p>

<p align="center">
  <a href="https://borrowed-margins.vercel.app/">Live Demo</a> ·
  <a href="ARCHITECTURE.md">Architecture</a> ·
  <a href="TECHNICAL_AUDIT.md">Technical audit</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#environment-variables">Configuration</a>
</p>

---

## Overview

Lending a physical book is memorable because of the underlined sentences and notes left in the margins. **Borrowed Margins** brings that experience to digital reading without requiring an account to start.

- **Local-first library** — Import **PDF, EPUB, DOCX, TXT, Markdown (`.md`), pasted text, or `.marginbook`** files up to **10 million characters**. The reader saves books, covers, progress, and streaks in your browser’s IndexedDB.
- **Discover starter books** — Add *The Window Seat* (original short story with pre-generated narration) or Project Gutenberg editions of *Alice’s Adventures in Wonderland*, *Pride and Prejudice*, and *The Adventures of Sherlock Holmes* — available offline inside the portable bundle, with full Project Gutenberg licenses retained at the end.
- **Passage-pinned capsules** — Highlight a sentence or tap a paragraph bookmark to seal a written note or **20-second voice recording**. Notes stay sealed until a friend finishes the matching scene. Direct passage-linked replies sync back to the sender’s account when signed in.
- **Spoiler-free sharing** — Create **7-day one-click PostgreSQL links** (gzip-compressed **AES-256-GCM** `#book=<uuid>&key=<key>`), **email-targeted Notifications** to signed-in Borrowed Margins users (with `"User not in Borrowed Margins"` check and self-share block), **24-hour local/Docker Rust relay links**, Google Drive / Dropbox share links, or portable `.marginbook` downloads (up to 30 MB).
- **Calm reading experience** — **Figtree** + **Newsreader** typography, app-wide dark and light mode, adjustable text size and margins, **synced sentence & word-by-word tracking** during audio narration (or `ArrowUp`/`ArrowDown`), compact floating audio pill, Focus Reading Mode (`F`), **PostgreSQL-synced reading streaks** with 7-day history, auto-saved notes & drafts, keyboard shortcuts (`ArrowLeft`/`ArrowRight`, `Enter`, `F`, `Cmd/Ctrl+K`), and a quick-search command palette.

---

## Read your first book

1. Open **Discover books** on the landing page or bookshelf. Choose **The Window Seat** to try a two-scene story. The sample book does not add a capsule to your inbox.
2. Select **Add to library**, then **Read book**. You can also search the starter collection by title, author, or genre. Books you already added show **Read book**.
3. To bring in another title, open **Explore more collections** in Discover, download an EPUB or text file from one of the linked archives, then choose **Import book** on your shelf. For your own writing, choose **Paste text** in the import dialog.

To follow a passage, use the up and down arrow keys to highlight a sentence. Press `Esc` to clear the highlight. You can toggle line tracking in the reader’s **Aa** settings.

The reader shows scene progress and an estimated reading time. Click the scene number in the footer to jump to another scene; the toolbar and page controls remain in place while scenes change.

---

## Sarvam AI Integration (11 Indian Languages)

Supports **English (`en-IN`), Tamil (`ta-IN`), Hindi (`hi-IN`), Telugu (`te-IN`), Kannada (`kn-IN`), Malayalam (`ml-IN`), Bengali (`bn-IN`), Marathi (`mr-IN`), Gujarati (`gu-IN`), Punjabi (`pa-IN`), and Odia (`od-IN`)**.

| Model | Endpoint | Role in the app |
| --- | --- | --- |
| **Saaras v4** | `POST /api/transcribe`, `POST /api/align-words` | Transcribes code-mixed voice capsules, powers **Dictate** inside *Leave a note* and voice Q&A, translates spoken notes, and returns `timestamp_granularity="word"` timestamps for exact word-by-word narration highlighting. |
| **Sarvam Translate v1** | `POST /api/translate` | Parallel literary translation across 11 Indian languages with auto script detection (plus **Mayura v1** fallback for `code-mixed`), 24 h server cache, persistent IndexedDB cache, and `page +1/+2` prefetch. |
| **Bulbul v4 Flash** | `POST /api/speak`, `POST /api/translate-and-speak` | Narrates scenes and opened notes (**Listen** button in Note modal) as cached **48 kHz studio MP3** audio (1 h TTL), **12 curated audiobook/storytelling voices** (backward-compatible with legacy v3 speaker names), **Storyteller / Calm / Dramatic** `temperature` + `pace` presets, ellipsis-preserving cleanup, and an interactive landing-page sample player. |
| **Story Q&A & Recap** | `POST /api/ask`, `POST /api/recap` | **Ask the book** companion (typed or voice-dictated, spoken answers) and **Catch me up** 2–3 sentence recaps (`sarvam-105b`, `reasoning_effort: "high"`). The reader sends the excerpt read so far; the server cannot independently verify progress in a local book. Cached 24 h. |
| **Sarvam 105B (High)** | `POST /api/explain`, `POST /api/theme` | Explains highlighted passages in the selected language (`reasoning_effort: "high"`, spoiler-free, cached 24 h), and matches notes or finished scenes to 6 story themes with strict JSON schema and verbatim quote verification. |
| **Language ID** | `POST /api/detect-language` | Detects a book’s language and script on request from **Book language** in its shelf options (`/text-lid`, cached 24 h) so **Listen** and **Translate** pick accurate defaults. |
| **Transliteration** | `POST /api/transliterate` | Converts Indian-script scenes into phonetic Roman script (`Native` / `Roman` toggle, per-paragraph alignment, cached 24 h) while keeping native audio narration. |
| **Voice Cloning (Beta)** | `POST /api/voices/*` | Creates, lists, deletes, and narrates with saved custom voice profiles (`/voices/*`, 16 kHz MP3, cached 1 h) directly inside the reader's narrator menu. |
| **Sarvam Vision v1** | `POST /api/ocr/*` | Imports photographed pages (PNG/JPEG/WebP) and scanned PDFs (up to 4 MB, printed or handwritten) as readable Markdown books via `/doc-ai/v1` (`model: "sarvam-vision-v1"`). |

All Sarvam requests run through the backend (`SARVAM_API_KEY` is never exposed to the browser) with same-origin CSRF checks (`Origin` + `X-BM-Request: 1`). Rate limits use Redis when available, PostgreSQL when Redis is unavailable, and a per-process memory fallback when neither distributed store is available. The PostgreSQL fallback uses fixed windows.

---

## Quick Start

### Node.js (local reader + Sarvam AI)

The package declares **Node.js 22.x**, while CI and Docker currently use **Node.js 24**. Align these version declarations before relying on one supported runtime.

```sh
npm ci
cp -n .env.example .env   # add SARVAM_API_KEY and optional OAuth/DB vars
npm test                  # builds client and runs unit test suite
npm start                 # http://127.0.0.1:4173
```

### Docker Compose (author reader + recipient reader + Postgres + Redis + Rust relay)

```sh
docker compose up --build --wait
```

- **Author reader** (Sarvam AI + link creation): `http://localhost:4180`
- **Recipient reader** (read-only link viewer, no Sarvam routes): `http://localhost:4181`
- Optional smoke checks:
  - `node scripts/check-sharing.mjs` — verifies 24-hour relay exchange and expiration against Redis
  - `node scripts/check-sarvam.mjs` — checks the local Sarvam connection
  - `npm run smoke:sarvam` — opt-in live checks for language detection, translation, speech, and explanation; uses API credits when a key is configured

### Static & Portable Builds

```sh
npm run build:preview     # builds public site/ directory (used by Vercel)
npm run portable          # builds standalone offline portable/Borrowed_Margins.html
```

---

## Environment Variables

Configure variables in `.env` (local/Docker) or your hosting provider (Vercel). The browser only ever receives public client identifiers from `GET /api/cloud-config`.

| Variable | Required | Purpose |
| --- | --- | --- |
| `SARVAM_API_KEY` | Optional | Enables Saaras v4, Sarvam Translate v1 / Mayura v1, Bulbul v4 Flash, Sarvam 105B (High), and Sarvam Vision v1 routes. |
| `DATABASE_URL` | Optional | PostgreSQL connection string for account backups (`bm_library`), synced capsules (`bm_capsules`), reading streaks/progress/profile (`bm_reader_state`), 7-day share links & email Notifications (`bm_shares`), and distributed fixed-window limits (`bm_rate_limits`) when Redis is unavailable. |
| `REDIS_URL` | Optional | Shared Redis cache and atomic Lua sliding-window limits. Cache data falls back to a bounded in-memory store (500 entries / 16 MB); rate limits fall back to PostgreSQL, then per-process memory. |
| `BM_GOOGLE_CLIENT_ID` | Optional | Google OAuth Web client ID (`drive.file`, `openid`, `email`, `profile`). |
| `BM_GOOGLE_API_KEY` / `BM_GOOGLE_APP_ID` | Optional | Required only for legacy Google Drive Picker imports. |
| `BM_DROPBOX_APP_KEY` | Optional | Dropbox scoped PKCE app key (redirect URI must include exact trailing slash, e.g. `https://borrowed-margins.vercel.app/`). |
| `READER_ORIGIN` | Optional | Public HTTPS origin for recipient links in Docker Compose (port `4181`). |
| `TRUST_PROXY` | Optional | Set to `1` behind a trusted reverse proxy so `X-Forwarded-For` is used for rate limiting. |

Check live backend readiness at `GET /api/health`. The response distinguishes the cache backend from the rate-limit backend and reports whether limits are distributed.

---

## Cloud Backups & Sharing

- **One-click batch backup & restore**: Back up or restore all books at once across **Google Drive**, **Dropbox**, or **PostgreSQL account backups**, with a live progress bar, 4 MB PostgreSQL size pre-checks, early stop on `401`/`429`, and per-book summaries (`Done`, `Skipped`, `Failed`).
- **Capsule replies** — Open a discovered note, choose **Reply in the margin**, write or record your response, then select **Send reply**. For a synced original, the reply goes to its author’s Capsules inbox using their account ID. If the app cannot find the sender account for an imported note, ask the author to sign in and sync the original capsule.
- **Passage recovery** — New notes store quote/context fingerprints alongside exact positions. An imported note can follow a uniquely matching passage after normalization or scene movement. Repeated or missing matches remain unresolved so the app cannot attach a private note to the wrong text.
- **Privacy boundary** — “Sealed” controls when the reader displays a note. Capsule packets, account backups, recordings, and share packets are stored as plaintext by their respective storage providers. Share only with people you trust; see [the technical audit](TECHNICAL_AUDIT.md) for precise guarantees.
- **Session persistence**: Short-lived Google/Dropbox OAuth tokens persist in `localStorage` (`bm-oauth-sessions`) across reloads and sync across tabs until expiry or explicit sign-out (`401` responses disconnect immediately).
- **Email-targeted Notifications & capsule sync** — Sharing a book to a **Specific person** checks `bm_users` (returning `"User not in Borrowed Margins"` if unknown and blocking self-shares) and delivers the book straight to the recipient’s navbar **Notifications** bell. Capsule sync uses **cursor pagination** (>200 sent notes) and a **durable offline delete queue** (`pendingCapsuleDeletes`) so removed notes never reappear after reload or reconnect.
- **Reader state sync (PostgreSQL first)** — When PostgreSQL is enabled, reading streaks, book progress, favorites, profile bio, and reader preferences sync directly to **`bm_reader_state`** via `/api/library?readerState=1` with **atomic version CAS** (`409` → fetch-merge-retry via `runReaderStateSync`), working for both Google and Dropbox without requiring Drive scope. On static/Drive-only deployments, it falls back to `borrowed-margins-state.json` on Drive/Dropbox.
- **Encryption status** — One-click share links use **gzip-compressed AES-256-GCM** (`shared/crypto.js`, `bm-enc-1`, `cmp: "gzip"`), fitting large novels like 5,300+ scene EPUBs under Vercel’s `4.5 MB` body limit. **“Anyone with link”** keeps the `#key=` fragment strictly client-side (zero-knowledge). Email-targeted notification shares store the key with the recipient-scoped notification row so the recipient can decrypt from their Bell inbox. Downloaded `.margin` / `.marginbook` files, account backups, and capsule packets remain plaintext JSON.

---

## Keyboard Shortcuts

| Shortcut | Context | Action |
| --- | --- | --- |
| `Cmd+K` / `Ctrl+K` | Global | Open quick-search command palette (books, Discover, theme, profile, tools) |
| `ArrowLeft` / `ArrowRight` | Reader / Capsules / Walkthrough | Turn scenes, switch capsule tabs, or step walkthrough |
| `ArrowUp` / `ArrowDown` | Reader | Step sentence-by-sentence line tracking (`Esc` clears) |
| `F` | Reader | Toggle Focus Reading Mode (`F` or `Esc` exits) |
| `Enter` | Reader / Shelf / Capsules / Dialogs | Add note to selection or advance scene / open first item / confirm primary button |

---

## Project Structure

```text
borrowed-margins/
├── public/              # Static assets: index.html, privacy.html, style.css, favicon.svg, fonts, starter books
├── shared/              # Isomorphic domain logic: core.js, exchange.js, crypto.js, reader-sync.js, markdown.js, languages.js, stories.js
├── client/
│   ├── app.js           # App shell, IndexedDB persistence, shortcuts, dialogs, cloud sync
│   ├── components/      # Reader, LandingHero, DiscoverBooks, ImportModal, ShareModal, CloudPanel, ProfileModal, Walkthrough, SarvamPanel
│   │   ├── ui/          # shadcn-style primitives: Navbar, Footer, AudioPlayer, CommandPalette, Select, Progress, Avatar, Badge, ReadingStreak, StreakIcon
│   │   └── reactbits/   # Plain-CSS motion components: BlurText, AnimatedContent, FadeContent, CountUp, ShinyText, SpotlightCard
│   └── lib/             # Importers (PDF, EPUB, DOCX, MD), cloud OAuth, IndexedDB v2 store, starter catalog, icons
├── backend/             # server.mjs, http.mjs, db.mjs, cache.mjs, rate-limit.mjs, sarvam.mjs, library.mjs, capsules.mjs, shares.mjs
├── api/                 # Thin Vercel serverless handlers delegating to backend/
├── relay/               # Rust/Axum + Redis 24-hour expiring share link microservice
├── scripts/             # build-client.mjs, bundle.mjs, build-preview.mjs, smoke checks
├── test/                # Node test runner suite (unit + HTTP + security + Sarvam adapters)
└── dist/                # Generated build output (gitignored)
```

---

## Verification & Testing

```sh
npm test                 # builds the client and runs the automated test suite
npm run build:preview    # verifies both portable bundle and Vercel site/ output
BM_TEST_DATABASE_URL='postgres://...@127.0.0.1:5432/bm_audit_test' node --test test/database-access.test.js
```

> **Note**: Unit tests (**56 passed**) exercise domain codecs, gzip AES-256-GCM encryption, sync conflict handling, Markdown sanitization, rate limiting, CSRF/CSP parity, OAuth helpers, and mocked Sarvam adapters. Six PostgreSQL integration tests (`test/database-access.test.js`) run against a disposable local `bm_audit_test` database (recipient authorization, share expiry, rate limits, 201-capsule cursor pagination, share notifications, and `bm_reader_state` atomic CAS). Four Rust relay tests pass via `cargo test --locked`. See [TECHNICAL_AUDIT.md](TECHNICAL_AUDIT.md) for measured results and limits.

### Licenses & Credits

- Original starter story (*The Window Seat*) and bundled cover illustrations created for this project.
- Classic starter books (*Alice’s Adventures in Wonderland*, *Pride and Prejudice*, *The Adventures of Sherlock Holmes*) sourced from [Project Gutenberg](https://www.gutenberg.org/) with full licenses retained in each book file.
- Fonts: **Newsreader** and **Plus Jakarta Sans** (Google Fonts), with bundled **Fraunces** and **DM Sans** OFL fallbacks.
