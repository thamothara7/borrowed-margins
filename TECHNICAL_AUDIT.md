# Technical audit · updated 29 December 2026

This audit records the original findings and subsequent changes through 29 December 2026 (`e03c33c`). It does not claim a penetration test or a production load test. Live Sarvam smoke checks were opt-in, and the public deployment configuration was not changed during the original audit.

## Inventory and trust boundaries

| Component | Data and trust boundary |
| --- | --- |
| `client/`, `public/` | React reader and document importers run in the user's browser. Imported book text, Markdown, `.marginbook` files, audio, and OAuth responses are untrusted inputs. IndexedDB v2 is the primary library store; a short draft and OAuth access tokens are in `localStorage`. |
| `shared/` | Portable capsule/book validation, passage anchors, Markdown parsing, language rules, and reader state merge run on both sides where applicable. |
| `api/`, `backend/` | Vercel functions and the Node server share handlers for Sarvam, account backups, capsules, shares, health, and rate limiting. Bearer credentials cross this boundary and are checked against Google or Dropbox. The Sarvam key stays on the server. |
| PostgreSQL | `bm_library` and `bm_capsules` store plaintext book and note packets (cursor-paginated `bm_capsules`). `bm_reader_state` stores reading streaks, progress, favorites, profile bio, and prefs with atomic version CAS. `bm_shares` stores gzip-compressed `bm-enc-1` share packets (with `share_key` stored only for verified email-targeted Notifications shares). `bm_capsule_hidden` stores recipient-specific dismissal; `bm_rate_limits` provides atomic fixed-window limits when Redis is unavailable. |
| Redis | Shared cache and distributed sliding-window limits; the Rust relay also stores expiring book packets. Without Redis, cache data is per process. If PostgreSQL is unavailable too, rate limits fall back to per-process memory. |
| Google Drive / Dropbox | The browser handles OAuth and provider file operations. Reader state is merged through a provider-side JSON file; per-book backups and portable files are separate from that state. |
| Rust relay | UUID bearer links give access to a Redis snapshot for 24 hours. Relay is intended for the private Docker network. |

```mermaid
flowchart LR
  User --> Browser[Browser: React + IndexedDB]
  Browser -->|OAuth bearer token| API[Node / Vercel API]
  Browser -->|provider token| Cloud[Google Drive / Dropbox]
  Browser -->|local import/export| Bundle[plaintext marginbook file]
  API -->|account records| PG[(PostgreSQL)]
  API -->|cache and sliding-window limits| Redis[(Redis)]
  API -->|fixed-window fallback| PG
  API -->|server key, bounded input| Sarvam[Sarvam AI]
  API -->|optional Docker share| Relay[Rust relay]
  Relay --> Redis
```

## Prioritized findings and disposition

| Priority | Finding | Evidence | Disposition |
| --- | --- | --- | --- |
| **P1 verified** | A caller who knew a capsule UUID could resolve its sender for a reply when `recipient_email` was null. The sender could also resolve their own capsule. | Previous `replyRecipient` predicate in `backend/db.mjs` accepted either condition. | Fixed: only the verified recipient account or matching verified email can resolve the sender; the original sender and accounts that hid the note are excluded. The handler rejects unresolved replies without falling back to client-supplied addressing. PostgreSQL integration test passes. |
| **P1 verified** | A recipient deleting an inbox note deleted the single shared `bm_capsules` row, including the sender's copy. | Previous `deleteCapsule` `DELETE` matched recipient email. | Fixed: recipient deletion now inserts an account-specific tombstone. Only the sender can delete the source row. Inbox query filters tombstones, and sender deletion invalidates the recipient account cache. PostgreSQL integration test passes. |
| **P1 verified** | Passage anchors required exact UTF-16 offsets or exact legacy paragraph strings. Import normalization or scene changes could strand a note. | Previous `anchoredPassage` in `shared/core.js`. | Added NFC/whitespace-normalized quote recovery across scenes, optional quote/context fingerprints and a stable passage ID for new notes. Only one candidate may resolve; repeated candidates return `ambiguous`, missing/corrupt anchors do not attach. Portable import stores a resolved coordinate. Regression tests cover repeated text, Unicode, corruption, and moved scenes. |
| **P1 verified** | A database share fetched shortly before expiry could remain readable from the one-hour cache after PostgreSQL stopped returning it. | Previous `sharesRequest` used a fixed 3,600-second cache TTL on read. | Cache TTL now stops at link expiration and the cache namespace changed to bypass old stale entries. Unit and isolated PostgreSQL expiry tests pass. |
| **P1 verified** | The container sharing workflow stayed in progress after the backup check because the smoke script left PostgreSQL and Redis clients open. | Multiple GitHub Actions runs were still in progress at `check-library.mjs`; the script ended without closing either client. | `scripts/check-library.mjs` now closes both clients in `finally`. The isolated local check and the subsequent container workflow passed. |
| **P2 verified** | Sarvam upstream 429 responses were converted to 502, hiding the actual retry condition. | Previous `callSarvam` and HTTP adapters. | Fixed: sanitized 429 and bounded `Retry-After` reach both server paths; tests cover the response. No automatic retry is attempted for potentially billable POST requests. |
| **P2 verified** | Browser OAuth access tokens are kept in `localStorage`; same-origin script compromise could read them. | `client/lib/cloud.js` session persistence. | Documented. Moving to an HttpOnly server session is a larger migration and cannot be claimed as complete. CSP and Markdown safety reduce exposure but do not make tokens unreadable to script. |
| **P2 verified** | Reader sync stores a merged JSON file on the provider; it is not a transactional two-way log and can conflict across devices. | `shared/reader-sync.js`, `client/lib/cloud.js`, `backend/db.mjs`. | Fixed for PostgreSQL deployments: `bm_reader_state` (`/api/library?readerState=1`) uses atomic SQL version CAS (`409` → fetch-merge-retry via `runReaderStateSync`) for both Google and Dropbox without Drive scope. Drive/Dropbox JSON fallback remains for static deployments. |
| **P2 verified** | Sealed note packets and share packets contain plaintext body/audio; sealing is a reveal rule in the UI. | `shared/core.js`, `shared/exchange.js`, `shared/crypto.js`, `backend/shares.mjs`. | One-click share links now gzip-compress (`cmp: "gzip"`) and AES-256-GCM encrypt (`bm-enc-1`) on **both** PostgreSQL and Rust relay paths, keeping `#key=` in the URL fragment for `"Anyone with link"`. Email-targeted Notifications verify recipient existence in `bm_users`, block self-shares, and store `share_key` for recipient-only Bell import. Capsule packets, provider backups, and downloaded files remain plaintext JSON. |
| **P2 verified** | Spoiler Q&A and recap endpoints trust the excerpt supplied by the browser. The server cannot independently prove what a local-first reader has read. | `backend/sarvam.mjs` `/api/ask` and `/api/recap` use caller-supplied text. | Clearly documented. The client scopes excerpts to progress, but this is not an authorization boundary. |
| **P2 verified** | The initial audit found no Rust tests. | `cargo test --locked`: 0 tests. | Four Rust tests now pass. The Compose smoke test additionally checks expiry with Redis. |
| **P2 verified** | The client bundle is large and grew across the audit and reader UI updates. | Reproducible `wc -c dist/ui.js`: original baseline 894,544 bytes; 29 December build **919,261 bytes** (**297,121 bytes gzipped**). | No load-time improvement claimed. Code splitting and lazy shelf loading remain future work. |
| **P2 verified** | Runtime declarations drift: `package.json` declares Node 22.x, while both GitHub Actions workflows and Docker use Node 24. | `package.json`, `.github/workflows/`, `Dockerfile`. | Left unchanged to avoid an untested deployment runtime switch. Align the supported runtime after a Node 22/24 CI matrix run. |
| **P2 verified** | Server logs and health checks do not provide end-to-end request correlation or latency histograms. | `backend/server.mjs`, `backend/http.mjs`, `api/health.mjs`. | Health remains sanitized; structured, privacy-safe telemetry needs a separate measured rollout. |
| **P3 risk** | Hidden-note tombstones are retained after sender deletion. | `bm_capsule_hidden` has no cascade constraint. | Harmless for access control, but long-lived accounts may need bounded cleanup. |

No verified P0 issue was found in this review. The table distinguishes code-confirmed behavior from untested production-scale concerns.

### Live read-only observation

`GET https://borrowed-margins.vercel.app/api/health` returned HTTP 200 on 27 December 2026 with `ok: true`, PostgreSQL connected, Sarvam configured, and cache backend `memory`. One reported database probe took 1,904 ms. On 28 December 2026, a second read-only check reported cache backend `memory`, rate-limit backend `postgres`, `distributed: true`, and a 187 ms database probe. Neither probe is a latency benchmark; a PostgreSQL outage still causes the limiter to fall back to per-process memory.

Follow-up hardening added an atomic PostgreSQL fixed-window rate-limit fallback (`bm_rate_limits` / `databaseFixedWindow`) behind Redis and ahead of the in-memory fallback, plus `services.rateLimit` (`backend`, `distributed`) in `/api/health`, and an opt-in live Sarvam smoke script (`npm run smoke:sarvam`, skipped when `SARVAM_API_KEY` is unset).

Verification recorded on 27 December 2026:
- `npm run smoke:sarvam` (local `.env` key): **PASS** on `detect-language` (645 ms), `translate` (1293 ms), `speak` (544 ms), and `explain` (219 ms).
- Local browser E2E (`http://127.0.0.1:4291`, signed out): **PASS** across landing hydration (0 console errors), Discover books (*The Window Seat* + *Pride and Prejudice*), empty Capsules (no hardcoded sample note), *Pride and Prejudice* Scene 1 starting at `CHAPTER I.`, styled reader hint spacing, per-paragraph play button translating to Tamil (`/api/translate` 200) and playing narration (`/api/speak` 200), reload persistence, and dark/light theme toggle. *(Note: `/api/cloud-config` showed one `ERR_ABORTED` on reload; `localStorage` OAuth token migration remains blocked on `BM_GOOGLE_CLIENT_SECRET` / `BM_DROPBOX_APP_SECRET`, both unset in `.env`.)*

The 28 December health check confirms the PostgreSQL limiter is active on the live deployment while Redis is unset. Concurrent multi-instance load testing and signed-in two-device cloud sync remain unverified.

## Changes and verification

Implementation order: recipient authorization and deletion semantics; deterministic anchor recovery; Sarvam rate-limit propagation; PostgreSQL rate-limit fallback; conflict-aware reader sync; optional packet crypto; regression coverage; documentation. Later commits also changed reader typography, scene progress, jump controls, and toolbar transitions without changing the product concept.

| Check | Baseline | Current |
| --- | --- | --- |
| Node suite | 49 passed | **56 passed**, 6 integration tests skipped without `BM_TEST_DATABASE_URL` (29 December) |
| Isolated PostgreSQL tests | Not present | **6 passed** against disposable local `bm_audit_test` (auth, expiry, rate limits, 201-capsule cursor pagination, notifications, `bm_reader_state` CAS) |
| Browser E2E (Playwright) | Not present | **PASS** (`check-reader.mjs`, `check-share-reader.mjs`, 201-note pagination + offline delete/reload/reconnect, notifications, Share modal, mobile 375×812 & 768×1024) |
| Preview/portable build | Passed | Passed |
| `dist/ui.js` | 894,544 bytes | **919,261 bytes** (**297,121 bytes gzipped**) |
| Rust `cargo test --locked` | Not measured before | Passes, **4 tests** |
| `npm audit --omit=dev --audit-level=high` | Not measured before | 0 reported vulnerabilities on the audit date |

Reproduce the size comparison from the baseline commit by archiving that commit into a temporary directory, symlinking `node_modules`, running `npm run build`, and using `wc -c dist/ui.js`. Run `npm test` and `npm run build:preview` sequentially: both build into `dist/` and should not race. For database authorization, set `BM_TEST_DATABASE_URL` to a **local** PostgreSQL URL with database path `/bm_audit_test`, then run `node --test test/database-access.test.js`. The integration test refuses nonlocal URLs and other database names.

## Failure recovery and guarantees

- IndexedDB book and metadata writes share one transaction and compare a revision. A stale tab applies its edits to the latest stored shelf. The browser regression check adds books in two tabs and verifies both persist after reload.
- `.marginbook` import validates size, structure, book identity, note identity, and anchor resolution before accepting notes. Existing `bm-book-1` and `bm1` files remain readable at exact legacy positions. A moved legacy anchor without context evidence, or a newer ambiguous anchor, is rejected instead of attaching to arbitrary text. The normalized fallback is deliberately conservative and does not use unconstrained fuzzy matching.
- Sarvam transcription, translation, narration, and analysis return sanitized errors. Original typed content remains in the browser when upstream calls fail. Upstream 429 is exposed with a bounded retry delay. There is no credit accounting or global concurrency budget yet.
- PostgreSQL account backups and capsule rows are plaintext server-side. Share IDs are bearer secrets until expiration. The reader encrypts new one-click links before upload and places the key in the URL fragment. Capsule packets, provider backups, and plain book files remain readable to anyone with access to those copies. Treat imported books and AI responses as untrusted; the model's output is not an authority to disclose future text.
- Health checks report connectivity/configuration without returning credentials or book content. A green health response does not prove Sarvam model access, relay expiry, or that a user journey succeeds.
- GitHub Actions runs `npm test`, `npm run build:preview`, and a Docker Compose sharing check on pushes/PRs. The original audit ran Node, preview, Rust, and isolated PostgreSQL checks locally; a subsequent container workflow passed after the smoke-script handle fix. An opt-in live Sarvam smoke check was recorded on 27 December. Rollback is a redeploy of a prior commit; database schema additions are additive. Preserve database volumes and exported files when rolling back.
- The Docker backup smoke script was additionally run against disposable local PostgreSQL and Redis containers after closing its handles in `finally`. No existing Compose volumes were removed.

## Recommended next engineering work

1. Finish cross-device sync with signed-in two-device tests, interrupted-upload recovery, and a truly atomic Google Drive conflict strategy. Preserve `bm-state-1` compatibility.
2. Add isolated relay/Redis and cloud-provider contract tests, plus browser journeys for refresh recovery, recording, and playback. Keep live API smoke checks opt-in.
3. Introduce server-authorized read receipts or label Q&A/recap explicitly as client-scoped rather than claiming server-enforced spoiler prevention.
4. Profile first load, import, rendering, audio start, and memory on representative devices before code splitting or worker migration. Measure compressed transfer size and Core Web Vitals in addition to raw bundle size.
5. Consider server sessions for OAuth credentials. If encrypted sharing is desired, wire the existing crypto helper into share/export flows with key recovery, consent, and portable-format compatibility before claiming sealed-note confidentiality.
