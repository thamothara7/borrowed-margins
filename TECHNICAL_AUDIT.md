# Technical audit · 27 December 2026

This audit covers the repository at the start of the work and the changes in this branch. It does not claim a penetration test, a production load test, or a live Sarvam credit test. The local Docker stack and the public deployment were not modified.

## Inventory and trust boundaries

| Component | Data and trust boundary |
| --- | --- |
| `client/`, `public/` | React reader and document importers run in the user's browser. Imported book text, Markdown, `.marginbook` files, audio, and OAuth responses are untrusted inputs. IndexedDB v2 is the primary library store; a short draft and OAuth access tokens are in `localStorage`. |
| `shared/` | Portable capsule/book validation, passage anchors, Markdown parsing, language rules, and reader state merge run on both sides where applicable. |
| `api/`, `backend/` | Vercel functions and the Node server share handlers for Sarvam, account backups, capsules, shares, health, and rate limiting. Bearer credentials cross this boundary and are checked against Google or Dropbox. The Sarvam key stays on the server. |
| PostgreSQL | `bm_library` and `bm_capsules` contain plaintext book and note packets, including base64 audio; `bm_shares` stores plaintext share packets. Queries use parameters. `bm_capsule_hidden` now stores recipient-specific dismissal. |
| Redis | Cache and distributed sliding-window limits; the Rust relay also stores expiring book packets. In-memory rate limit fallback is per process, not a distributed guarantee. |
| Google Drive / Dropbox | The browser handles OAuth and provider file operations. Reader state is merged through a provider-side JSON file; per-book backups and portable files are separate from that state. |
| Rust relay | UUID bearer links give access to a Redis snapshot for 24 hours. Relay is intended for the private Docker network. |

```mermaid
flowchart LR
  User --> Browser[Browser: React + IndexedDB]
  Browser -->|OAuth bearer token| API[Node / Vercel API]
  Browser -->|provider token| Cloud[Google Drive / Dropbox]
  Browser -->|local import/export| Bundle[marginbook file]
  API -->|account records| PG[(PostgreSQL)]
  API -->|cache and rate limits| Redis[(Redis)]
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
| **P1 verified** | The container sharing workflow stayed in progress after the backup check because the smoke script left PostgreSQL and Redis clients open. | Multiple GitHub Actions runs were still in progress at `check-library.mjs`; the script ended without closing either client. | `scripts/check-library.mjs` now closes both clients in `finally`. The script exits successfully against isolated local PostgreSQL with and without Redis. The new CI run is the final verification. |
| **P2 verified** | Sarvam upstream 429 responses were converted to 502, hiding the actual retry condition. | Previous `callSarvam` and HTTP adapters. | Fixed: sanitized 429 and bounded `Retry-After` reach both server paths; tests cover the response. No automatic retry is attempted for potentially billable POST requests. |
| **P2 verified** | Browser OAuth access tokens are kept in `localStorage`; same-origin script compromise could read them. | `client/lib/cloud.js` session persistence. | Documented. Moving to an HttpOnly server session is a larger migration and cannot be claimed as complete. CSP and Markdown safety reduce exposure but do not make tokens unreadable to script. |
| **P2 verified** | Reader sync stores a merged JSON file on the provider; it is not a transactional two-way log and can conflict across devices. | `shared/reader-sync.js`, `client/lib/cloud.js`. | Mitigated: added backward-compatible `syncVersion`, conflict counting, and fetch-merge-retry (`runReaderStateSync`). Dropbox uses atomic `mode: {'.tag': 'update', update: rev}` CAS; Google Drive v3 does not enforce atomic `If-Match` on media `PATCH`, so it re-checks `headRevisionId` before write to narrow the race window. Full multi-device UI testing remains future work. |
| **P2 verified** | Sealed note packets and share packets contain plaintext body/audio; sealing is a reveal rule in the UI. | `shared/core.js` packet codec, `shared/exchange.js`, PostgreSQL packet columns. | Added optional Web Crypto AES-256-GCM helper (`shared/crypto.js`, `bm-enc-1`, random-key and PBKDF2-SHA256 passphrase modes) with round-trip and tamper-rejection tests. Existing `bm1` / `bm-book-1` formats remain plaintext and backward-compatible; wiring encryption into the share/export UI and key-recovery UX remains future work. |
| **P2 verified** | Spoiler Q&A and recap endpoints trust the excerpt supplied by the browser. The server cannot independently prove what a local-first reader has read. | `backend/sarvam.mjs` `/api/ask` and `/api/recap` use caller-supplied text. | Clearly documented. The client scopes excerpts to progress, but this is not an authorization boundary. |
| **P2 verified** | The Rust package currently has no unit tests. | `cargo test --locked`: 0 tests. | Build/test command passes; relay expiration and unauthorized access need isolated Redis integration tests. |
| **P2 verified** | The client bundle is large and grew slightly with anchor safeguards. | Reproducible `wc -c dist/ui.js`: baseline 894,544 bytes; current 897,433 bytes (uncompressed). | No performance improvement claimed. Code splitting and real browser performance measurements remain future work. |
| **P2 verified** | Runtime declarations drift: `package.json` declares Node 22.x, while both GitHub Actions workflows and Docker use Node 24. | `package.json`, `.github/workflows/`, `Dockerfile`. | Left unchanged to avoid an untested deployment runtime switch. Align the supported runtime after a Node 22/24 CI matrix run. |
| **P2 verified** | Server logs and health checks do not provide end-to-end request correlation or latency histograms. | `backend/server.mjs`, `backend/http.mjs`, `api/health.mjs`. | Health remains sanitized; structured, privacy-safe telemetry needs a separate measured rollout. |
| **P3 risk** | Hidden-note tombstones are retained after sender deletion. | `bm_capsule_hidden` has no cascade constraint. | Harmless for access control, but long-lived accounts may need bounded cleanup. |

No verified P0 issue was found in this review. The table distinguishes code-confirmed behavior from untested production-scale concerns.

### Live read-only observation

`GET https://borrowed-margins.vercel.app/api/health` returned HTTP 200 on 27 December 2026 with `ok: true`, PostgreSQL connected, Sarvam configured, and cache backend `memory`. One reported database probe took 1,904 ms; this single cold/warm unknown observation is **not** a latency benchmark.

Follow-up hardening added an atomic PostgreSQL fixed-window rate-limit fallback (`bm_rate_limits` / `databaseFixedWindow`) behind Redis and ahead of the in-memory fallback, plus `services.rateLimit` (`backend`, `distributed`) in `/api/health`, and an opt-in live Sarvam smoke script (`npm run smoke:sarvam`, skipped when `SARVAM_API_KEY` is unset).

Live verification on 27 December 2026:
- `npm run smoke:sarvam` (local `.env` key): **PASS** on `detect-language` (645 ms), `translate` (1293 ms), `speak` (544 ms), and `explain` (219 ms).
- Local browser E2E (`http://127.0.0.1:4291`, signed out): **PASS** across landing hydration (0 console errors), Discover books (*The Window Seat* + *Pride and Prejudice*), empty Capsules (no hardcoded sample note), *Pride and Prejudice* Scene 1 starting at `CHAPTER I.`, styled reader hint spacing, per-paragraph play button translating to Tamil (`/api/translate` 200) and playing narration (`/api/speak` 200), reload persistence, and dark/light theme toggle. *(Note: `/api/cloud-config` showed one `ERR_ABORTED` on reload; `localStorage` OAuth token migration remains blocked on `BM_GOOGLE_CLIENT_SECRET` / `BM_DROPBOX_APP_SECRET`, both unset in `.env`.)*

Once deployed with `DATABASE_URL` connected, global rate limiting across Vercel instances uses PostgreSQL even when `REDIS_URL` is unset. Concurrent multi-instance load testing and signed-in two-device cloud sync remain unverified.

## Changes and verification

Implementation order: recipient authorization and deletion semantics; deterministic anchor recovery; Sarvam rate-limit propagation; regression coverage; documentation. No framework migration or visual changes were made.

| Check | Baseline | Current |
| --- | --- | --- |
| Node suite | 49 passed | 53 passed, 2 integration tests skipped without `BM_TEST_DATABASE_URL` |
| Isolated PostgreSQL tests | Not present | 2 passed against a disposable local `bm_audit_test` database |
| Preview/portable build | Passed | Passed |
| `dist/ui.js` (uncompressed) | 894,544 bytes | 897,433 bytes |
| Rust `cargo test --locked` | Not measured before | Passes, 0 tests |
| `npm audit --omit=dev --audit-level=high` | Not measured before | 0 reported vulnerabilities on the audit date |

Reproduce the size comparison from the baseline commit by archiving that commit into a temporary directory, symlinking `node_modules`, running `npm run build`, and using `wc -c dist/ui.js`. Run `npm test` and `npm run build:preview` sequentially: both build into `dist/` and should not race. For database authorization, set `BM_TEST_DATABASE_URL` to a **local** PostgreSQL URL with database path `/bm_audit_test`, then run `node --test test/database-access.test.js`. The integration test refuses nonlocal URLs and other database names.

## Failure recovery and guarantees

- IndexedDB book and metadata writes share one transaction and compare a revision. A stale tab receives an error instead of overwriting the current state; automatic merge after that error is not implemented.
- `.marginbook` import validates size, structure, book identity, note identity, and anchor resolution before accepting notes. Existing `bm-book-1` and `bm1` files remain readable at exact legacy positions. A moved legacy anchor without context evidence, or a newer ambiguous anchor, is rejected instead of attaching to arbitrary text. The normalized fallback is deliberately conservative and does not use unconstrained fuzzy matching.
- Sarvam transcription, translation, narration, and analysis return sanitized errors. Original typed content remains in the browser when upstream calls fail. Upstream 429 is exposed with a bounded retry delay. There is no credit accounting or global concurrency budget yet.
- PostgreSQL account backups and capsule rows are plaintext server-side. Share IDs are bearer secrets until expiration. Neither a sealed capsule nor a link is end-to-end encrypted; anyone with access to its packet or database row can read it. Treat imported books and AI responses as untrusted; the model's output is not an authority to disclose future text.
- Health checks report connectivity/configuration without returning credentials or book content. A green health response does not prove Sarvam model access, relay expiry, or that a user journey succeeds.
- GitHub Actions runs `npm test`, `npm run build:preview`, and a Docker Compose sharing check on pushes/PRs. This audit ran the Node, preview, Rust, and isolated PostgreSQL commands locally; it did not rerun `docker compose up` because an existing local Compose stack was already running, and did not run live credentialed smoke tests. Rollback is a redeploy of a prior commit; database schema additions are additive. Preserve database volumes and exported files when rolling back.
- The Docker backup smoke script was additionally run against disposable local PostgreSQL and Redis containers after closing its handles in `finally`. No existing Compose volumes were removed.

## Recommended next engineering work

1. Add versioned, conflict-aware cross-device sync with interruption recovery and real two-device tests. Preserve existing state files through a read-compatible migration.
2. Add isolated relay/Redis and cloud-provider contract tests, plus browser journeys for refresh recovery, recording, and playback. Keep live API smoke checks opt-in.
3. Introduce server-authorized read receipts or label Q&A/recap explicitly as client-scoped rather than claiming server-enforced spoiler prevention.
4. Profile first load, import, rendering, audio start, and memory on representative devices before code splitting or worker migration. Measure compressed transfer size and Core Web Vitals in addition to raw bundle size.
5. Consider server sessions for OAuth credentials and encrypted packets for true sealed-note confidentiality. Plan key recovery and compatibility before changing the portable format.
