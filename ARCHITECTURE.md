# Borrowed Margins · Architecture and interaction design

Design review for the Sarvam Year-End Hackathon, 25 December 2026

## Product decision

A friend knows the memory they want to share. They may never have read your book. They record the memory and choose the kind of scene it belongs to. When you finish a scene with that meaning, you can hear their real recording, explain the connection and send a reply. A specific paragraph can also carry a note in a shared story.

[BookClub](https://www.bookclub.com/) describes voice notes at audiobook timestamps. [Gloss](https://apps.apple.com/in/app/gloss-read-with-friends/id6762062764) describes friends' notes at the same page. [Avid](https://avid.chat/features/cross-book-connections) surfaces candidate connections across books. The experiment here is whether a personal note attached to an event can travel across stories and motivate someone to read again. These examples are a limited feature comparison. Originality across the whole market is unverified.

## Architecture decision

> Note: The initial prototype used vanilla JS and two Sarvam endpoints. The current implementation pairs an imperative shell (`client/app.js`) with **React 19** views, **esbuild**, four Sarvam models (`saaras:v4`, `mayura:v1`, `bulbul:v3`, `sarvam-105b`), **Vercel serverless routes** (`api/*.mjs` via `backend/http.mjs`), **PostgreSQL**, **Redis** (with a byte-capped in-memory fallback: 500 entries / 16 MB), and a **Rust/Axum** 24-hour relay (PostgreSQL share links expire after 7 days). See the updated layer table below.

Use native browser APIs and a small Node.js adapter. One process serves the interface and Sarvam calls on the same origin (or Vercel serves `site/` + `api/*.mjs`). Both `backend/server.mjs` and `api/*.mjs` enforce `Origin` + `X-BM-Request: 1` CSRF checks on Sarvam and share-creation routes. The portable edition works offline without a server-side account.

| Decision | Reason | Cost or trigger for change |
| --- | --- | --- |
| Browser JavaScript | Recording, permissions, audio playback, forms and local storage already live here. | Extract view components if the app grows beyond these screens. |
| Node.js 24 | Built-in fetch, FormData and test runner. One language for both sides with a shared validator. | The server is for one computer. A public service would need authentication, abuse controls and per-user limits. |
| Defer Rust | The decisions per scene are tiny. Speech recognition and language inference occur remotely. The client still needs browser bindings with Rust. | Profile large-book parsing, on-device search or audio conversion on actual phones first. Consider a worker thread, then a small Rust/Wasm library for a measured bottleneck. |
| IndexedDB | Notes, reading progress and stories survive reload without a remote account. Audio is a size-limited data URL for portable JSON export. | The small prototype rewrites one revision-checked snapshot. Large libraries should use a record per book and separate Blob records. Base64 adds roughly a third to raw size. |
| File exchange | The recipient needs no cloud account. There is no shared directory of people or uploaded voice archive. | File possession grants access. Without a returned file, no sender learns about a discovery. |
| Six actions | Both languages can map to a common key. Scene checks are predictable, cheap and testable. | Fixed categories miss subtle meaning. Validate additional categories with real mismatches. |

Engineering sources include [Rust](https://rust-lang.org/), [Rust and WebAssembly](https://rust-lang.org/what/wasm/), [Node globals](https://nodejs.org/download/docs/v24.15.0/api/globals.html), [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API), [microphone permissions](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) and [recording type support](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static). This is an architectural judgment. No Rust versus JavaScript performance benchmark was run.

## End-to-end sequence

1. **Capture** — The sender taps Record, gives the browser permission, records up to 20 seconds and reviews the result. File import and text remain available. A typed caption is useful when a friend's browser cannot play the original codec.
2. **Understand** — On the configured local server, explicit Transcribe sends only the clip. The user can correct the result. Suggest moment sends only the text they see. Classify once at creation. With a paragraph pin the sender specifies the destination directly.
3. **Seal** — Save a created note locally. An export contains the original clip, caption, display name, random ID, format version and either a category, an anchor or a parent ID. A pin includes one paragraph from a bundled story. Progress, credentials and other notes are excluded.
4. **Import** — Reject oversized data, unsupported media, unknown categories, invalid paragraph references and duplicate incoming IDs. Strip extra properties. Outgoing and incoming copies stay distinct. A reply requires the original outgoing ID, which is a pairing check only.
5. **Read** — A scene becomes eligible only when the reader finishes it. Bundled stories use a short editorial list per scene. Pasted prose is segmented into roughly 820-character chunks at paragraph or word boundaries. The reader chooses a matching action manually or asks for a suggestion on the current chunk.
6. **Discover** — On an exact action match, or the same story, scene and paragraph, move waiting notes into Discovered. Present a quiet invitation. Playback needs a tap. If several notes qualify, each remains accessible. A dismissed note stays in the library.
7. **Reply and recall** — The modal obscures the page. The friend can describe the scene from memory and export the reply. Three optional recall prompts follow an included story. The next review appears after 24 hours. Pasted stories have one general question with a beginning/end comparison. Results are self-reported.

## What the AI actually does

The taxonomy is shared between `stories.js` and the server. Examples include thanking someone, quietly helping, finding something lost and switching roles. The model never selects a recipient, accesses sealed notes in bulk or plays audio. Users decide which suggested action to keep.

| Route | Input and upstream service | Return or fallback |
| --- | --- | --- |
| GET `/api/status` | No upstream request | Availability flag, share origin, public OAuth IDs |
| POST `/api/transcribe` | Up to 1.5 MB of audio. Multipart data for `/speech-to-text` with `saaras:v4` (`codemix` or `translate`) and optional Mayura chaining. | Editable transcript. If unclear, record again or type. |
| POST `/api/theme` | One note (≤ 650 chars) or finished scene (≤ 1,250 chars). `/v2/chat/completions` with `sarvam-105b`, strict JSON schema. | Single action and verbatim evidence, or `null`. Both client and server verify the quote. |
| POST `/api/translate` | Up to 2,000 chars of text. `/translate` with `mayura:v1` across 11 Indian languages (cached 24 h). | Translated text (`modern-colloquial` or `formal`). |
| POST `/api/speak` | Up to 2,500 chars of text. `/text-to-speech` with `bulbul:v3` MP3 output (cached 1 h up to 800 KB). | Base64 audio data URL. |
| POST `/api/explain` | Up to 1,000 chars of passage + optional book title. `/v2/chat/completions` with `sarvam-105b` (cached 24 h). | Short spoiler-free explanation in the selected language. |

Both `backend/server.mjs` and `api/*.mjs` (via `backend/http.mjs`) enforce same-origin `Origin` + `X-BM-Request: 1`, sliding-window rate limits, body limits, timeouts, fixed upstream endpoints, no automatic retries, and generic errors. Only the server reads the subscription key. The optional tooling sends data to a third party. Use consented recordings and material you have permission to process. A press of Stop releases the microphone. Closing a dialog ignores late results but cannot undo an API request already sent.

[Sarvam's REST guide](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/rest-api) gives the 30-second transcription limit and supported containers. The app targets 20 seconds for short messages. The local adapter caps bytes and trusts the browser for duration. [Saaras modes](https://docs.sarvam.ai/api/api-guides-tutorials/models/saaras) describe the mixed-script output. [Chat Completions](https://docs.sarvam.ai/api/token-factory/chat-completions) documents V2, JSON schema and the reasoning control. Live account and language quality checks are pending.

### Why an exact quote is only a first check

A passage saying “Nobody helped him” contains the word “helped”. A matching quotation can still describe a negation. Suggestions must show the reader the evidence and permit a correction or skip. The current design can classify one action per pasted passage. Multiple overlapping actions in the bundled stories use editorial tags. Forcing a suggestion could reveal a personal note too early.

## UI and UX specification

- **Shelf** — A quiet ivory background, deep green actions, one warm accent, original illustrated covers and a short note hint. At small widths the cover sits beside the summary. The primary action is always available from the header.
- **Reader** — A narrow text column, generous line spacing, four sizes and a dark page option. Only a small bookmark at each included paragraph. A scene break is an explicit button and remains usable when speech is unavailable.
- **Composer** — Name, audio or text, optional reviewed transcript and a trigger. A pinned note shows its passage. Replies go directly to their parent. Permission prompts appear on user action. A stop button, timer and discard option keep the recording under the sender's control.
- **Capsules** — Sealed hides content. Discovered allows replay. Created allows export and a same-browser trial. The seal is a reading interaction. The files are unencrypted and sender names are self-declared.
- **Accessibility** — Labelled native controls, focus rings, alternative text entry, no autoplay, reduced motion support and mobile reflow. Check keyboard-only, VoiceOver, zoom, Tamil line breaks and color contrast on target devices before claiming [WCAG 2.2](https://www.w3.org/TR/wcag/) conformance.
- **Storage failure** — If IndexedDB is blocked or another tab overwrites the revision, switch to a visible temporary session. Export important new capsules before leaving. There is no automated backup or cloud recovery.

## Test the product claim

The [retrieval practice study](https://pubmed.ncbi.nlm.nih.gov/16507066/) found an advantage on delayed prose recall after testing. A [meta-analysis of self-reference](https://pubmed.ncbi.nlm.nih.gov/9136641/) supports connecting material to personal experience. Neither establishes that these capsules increase book completion or improve plot memory.

Run a small directional test with consenting friend pairs and the same story. Randomly assign the reader in each pair to receive the same kind of message either immediately before reading or at the matching scene. Use written or voice notes consistently within each comparison. Keep the schedule and amount of reading equal. Stop after one scene on the first day. Give both groups the same invitation to return. Record next-day continuation, completion, interruptions and three closed-book questions 24 hours after finishing. Count missing checks separately. Use the included blank CSV. Never store names, message contents or recordings there.

Technical check before a pitch: prepare unfamiliar examples in English, Tamil and Tanglish, including negatives and scenes where the action is only planned. Have two readers independently mark the correct action or none. Compare AI suggestions to their labels. Count early reveals and false alerts separately from misses. Measure actual request latency and transcript corrections. A high agreement rate on the hand-tagged stories would say nothing about AI accuracy.

## Next build decisions

1. **This week** — Verify one real voice exchange, one Saaras transcription and one 105B placement using the local server. Try an iPhone-to-Chrome handoff in both directions. Keep a written caption if the codec fails. Film an honest example of the app staying quiet on an unrelated scene.
2. **If readers ask for full books** — Add a local DRM-free EPUB importer, spine order, structural anchors and a versioned text hash. Keep untrusted HTML inert. A paragraph ID should survive font and screen changes. Test duplicate sentences and editions before promising exact matching.
3. **If sharing files is the main obstacle** — Add authenticated invitations, a recipient-only inbox, expiring object access, consent, revocation for undelivered files and deletion rules. Never expose the loopback server on a public host. Consider client-side encryption with established audited libraries and keep matching on device where possible.
4. **Before scale** — Split media out of the state snapshot, handle storage quotas, tune accessibility, and measure on real phones. A vector database is unnecessary for a small controlled set of actions.

## Event checklist

According to the [event page](https://www.sarvam.ai/year-end-hackathon) and [FAQ](https://www.sarvam.ai/year-end-hackathon/faq) checked 25 December 2026, the public project must use a Sarvam product. The progress update form is separate from final submission. Follow the organiser's Discord instructions and aim to submit on 29 December IST before the clock reaches 00:00 on 30 December. Keep private notes, credentials and test participants out of the public repository. The private demo site is separate from a competition submission.

## Expiring links in the Docker edition

The earlier file exchange keeps working offline. The Docker edition adds two Node listeners around the same React reader. The loopback author listener validates a share using the existing book packet parser, serializes only the supported fields, and sends the snapshot to a Rust relay. The recipient listener serves the reader and retrieves snapshots by token. It has no route for creating shares or invoking Sarvam. A React preview asks the recipient to import before writing to IndexedDB.

The Rust service owns token generation, storage and expiry. A random UUID identifies each snapshot. Redis writes the payload with `SET key value NX EX 86400`, which sets expiry in the same operation and prevents overwriting a previous share. Redis has a 256 MB memory limit with no eviction. At capacity, creation fails and the sender can use file exchange. Restarting Redis discards temporary shares. [Redis SET reference](https://redis.io/docs/latest/commands/set/)

The Node gateway and the Rust service both limit the request body to the existing 30 MB packet limit. Axum's Bytes extractor has a configurable body limit. Node limits concurrent share requests and streams successful retrievals to the recipient. Redis and the relay are reachable only on the internal Compose network. [Axum request body limits](https://docs.rs/axum/latest/axum/extract/struct.DefaultBodyLimit.html)

Compose waits for Redis to pass its ping check before starting the relay. The author HTTP health check and the exchange smoke test cover different stages of readiness. The smoke test exercises the real services and shortens the TTL of its own fixture to verify the expired-link response. [Docker Compose startup order](https://docs.docker.com/compose/how-tos/startup-order/)


### Verifying the Sarvam connection

The author-only connection panel tests the same adapters used for writing and reading. It issues same-origin POST requests with empty bodies. The server supplies a four-second eSpeak NG recording of an original sentence for Saaras and a fictional scene for Sarvam 105B. These checks use credits and run only when requested. The runtime reads the key from its environment, and the browser receives only configuration status and results. The recipient listener rejects both sample checks and regular Sarvam routes. [Saaras REST API](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/rest-api) · [Sarvam Chat Completions](https://docs.sarvam.ai/api/token-factory/chat-completions)

## Static library and cloud storage

The public build publishes allowlisted browser assets instead of running the Node server. Import, reading, thumbnails and file exchange work without an account. The Docker author deployment keeps its existing Sarvam and expiring-link integrations.

| Layer | Responsibility |
| --- | --- |
| Import | EPUB and DOCX extract text from bounded ZIP resources. PDF.js loads on demand with a same-origin worker and support files. Each importer returns text, metadata and an optional cover. |
| Reader | One normalized scene and paragraph model keeps existing annotation offsets independent of book format. Cover images are resized before persistence. A PDF import captures page one and reads extracted text, so its reader layout is reflowed. |
| Local persistence | IndexedDB v2 keeps books in separate records and keeps order, notes and progress in the shelf record. The first subsequent write migrates v1 libraries without dropping user books. Atomic transactions and revision checks protect updates across tabs. |
| Shelf | Shared visual tokens and components cover empty, filtered and populated states. Search uses title and author. Rendering adds 24 results at a time, and thumbnails load lazily. |
| Cloud | The browser writes explicit `.marginbook` snapshots. Google Identity Services grants short-lived `drive.file` access. Dropbox uses its official SDK for a short-lived PKCE authorization code flow in the application's folder. Access tokens persist in `localStorage` (`bm-oauth-sessions`) until expiry or sign-out so sessions survive reloads (expired tokens are pruned and 401 responses disconnect). |
| Exchange | Cloud snapshots reuse the validated file format with optional JPEG cover and source format. Old packets still open. The recipient can restore a separate copy through the app. |

Google Identity Services supports browser-issued access tokens and browser API calls. Per-file scope avoids requiring broad Drive access. Dropbox recommends PKCE for browser clients and app-folder access for scoped file management. Providers are configured with public identifiers, and access tokens stay in `localStorage` only until expiry or manual disconnect. [Google token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model) · [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) · [Dropbox OAuth](https://docs.dropboxapi.com/dropbox-api/docs/oauth)

EPUB follows the package spine and checks the `cover-image` property and EPUB 2 cover metadata. External publication assets are excluded from extraction. PDF.js handles same-origin worker rendering and text extraction. Scanned pages without an embedded text layer require OCR before import. [EPUB 3.3](https://www.w3.org/TR/epub-33/) · [PDF.js examples](https://mozilla.github.io/pdf.js/examples/)

The backup contract favors independently restorable snapshots over sync conflicts. A user's progress and the original uploaded files stay outside the snapshot. Scheduled backups, indexing a very large library without loading book text, searchable scanned pages and merging concurrent cloud edits would require separate storage and processing changes.

### Server-owned provider configuration, database, and caching architecture

```mermaid
flowchart LR
  U["Browser Reader (React 19 + IndexedDB + React Bits)"]
  CDN["Vercel Edge / Static Site (site/)"]
  API["Backend API (backend/server.mjs or api/*.mjs)"]
  CACHE["Cache Layer (Redis + LRU memory fallback)"]
  DB["PostgreSQL (bm_users, bm_library, bm_shares)"]
  RELAY["Rust/Axum Relay (relay/)"]
  OAUTH["Google Drive / Dropbox OAuth"]
  AI["Sarvam AI (Saaras v4, Sarvam 105B)"]

  U --> CDN
  U --> API
  U --> OAUTH
  API --> CACHE
  API --> DB
  API --> RELAY
  RELAY --> CACHE
  API --> AI
```

| Layer | Directory | Responsibility |
| --- | --- | --- |
| Static assets & styles | `public/` | HTML entrypoints, brand SVG favicon, editorial CSS, React Bits styles, fonts |
| Isomorphic domain | `shared/` | Core capsule/theme validation, `.marginbook` codec, Markdown AST parser & paginator |
| Frontend client | `client/` | React 19 views, React Bits UI components, PDF/EPUB/DOCX/MD importers, IndexedDB v2 store |
| Backend services | `backend/` | HTTP server, PostgreSQL repository (`db.mjs`), Redis/LRU cache (`cache.mjs`), rate limiter, Sarvam adapter |
| Serverless adapters | `api/` | Thin Vercel routes delegating directly to `backend/` |
| Expiring share relay | `relay/` | Rust/Axum service backed by Redis (`SET book:<uuid> NX EX 86400`) |
| Build output | `dist/` | Pure generated artifacts (gitignored) built by `npm run build` |

#### Cache-aside TTL & invalidation policy

| Cache key | Store | TTL | Invalidation |
| --- | --- | --- | --- |
| `bm:auth:<provider>:<sha256>` | Redis / LRU | 120 s | Expires naturally; reduces repeated OAuth userinfo calls |
| `bm:lib:list:<provider>:<owner>` | Redis / LRU | 60 s | Invalidated on `PUT` or `DELETE /api/library` |
| `bm:lib:book:<provider>:<owner>:<id>` | Redis / LRU | 300 s | Invalidated on `PUT` or `DELETE /api/library?id=<id>` |
| `bm:capsules:own:<provider>:<owner>` | Redis / LRU | 25 s | Invalidated on `PUT` or `DELETE /api/capsules` |
| `bm:capsules:inbox:<sha256(email)>` | Redis / LRU | 25 s | Invalidated when a sender delivers or deletes a capsule for that recipient |
| `bm:tr:<target>:<mode>:<sha256(text)>` | Redis / LRU | 24 h | Caches Mayura v1 translations to avoid redundant Sarvam API credits |
| `bm:tts:<lang>:<speaker>:<pace>:<sha256(text)>` | Redis / LRU | 1 h | Caches Bulbul v3 scene audio (MP3 data URLs under 800 KB) |
| `bm:ex:<lang>:<sha256(text\|book)>` | Redis / LRU | 24 h | Caches Sarvam 105B passage explanations |
| `bm:rl:<scope>:<sha256>:<bucket>` | Redis Lua / LRU log | `2 × window` | Atomic sliding-window counter in Redis; isolated in-memory timestamp log fallback |
| `book:<uuid>` (relay) | Redis | 24 h | Atomic `SET NX EX 86400`; read-only until expiry |

#### API rate-limiting policies

All API routes enforce sliding-window limits with standard `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`, `RateLimit-Policy`, and `Retry-After` headers (keys hashed with SHA-256; proxy IP headers trusted only when `TRUST_PROXY=1` or running on Vercel).

| Scope | Endpoint(s) | Limit | Key |
| --- | --- | --- | --- |
| `sarvam` | `POST /api/transcribe`, `/api/theme` | 15 / 60 s | Client IP |
| `sarvam-check` | `POST /api/sarvam/check/*` | 6 / 60 s | Client IP |
| `share-create` | `POST /api/shares` | 10 / 60 s | Client IP |
| `share-read` | `GET /api/shares/:id` | 60 / 60 s | Client IP |
| `library-auth` | `/api/library` (pre-auth gate) | 60 / 60 s | Client IP |
| `library-read` | `GET /api/library` | 120 / 60 s | `provider:owner` |
| `library-write` | `PUT /api/library` | 20 / 60 s | `provider:owner` |
| `library-delete` | `DELETE /api/library` | 20 / 60 s | `provider:owner` |
| `public-config` | `GET /api/cloud-config`, `/api/health`, `/api/status` | 120 / 60 s | Client IP |

All provider credentials and feature flags are owned exclusively by the backend environment (`/api/cloud-config` and `/api/health`). Browser settings cannot override OAuth client IDs or database connections. PostgreSQL enforces per-account isolation via `(provider, owner, book_id)` primary keys derived from verified provider tokens.

#### Deep architecture recommendations (next scale milestones)

1. **Separate binary media from JSON packets**: Audio recordings (`bm1`) and JPEG covers currently travel as base64 strings inside JSON packets (~33% overhead). Moving audio/covers into content-addressed object storage (R2/S3/Supabase Storage) with SHA-256 keys shrinks PostgreSQL rows by 80–95% and enables HTTP `Range` audio streaming.
2. **Zero-knowledge share links (optional E2EE)**: Generating a random 256-bit WebCrypto AES-GCM key on the sender's device, encrypting `.marginbook` before upload to Drive/Redis/Postgres, and placing the key solely in the URL `#fragment` prevents any relay or database operator from reading private notes.
3. **Resumable sync & optimistic concurrency**: Adding a monotonic `etag` / `version` column on `bm_library` (`If-Match` header) eliminates silent last-write-wins overwrites when a reader uses two devices simultaneously.
4. **Edge-compatible rate limiting**: On multi-region serverless (Vercel), configure `REDIS_URL` (e.g. Upstash Redis) so sliding-window counters and cache invalidations remain globally consistent across cold isolates.
5. **Component system**: Reusable UI primitives (`client/components/ui/`: `Avatar`, `Badge`, `SegmentedControl`, `ProfileCard`) follow shadcn/ui patterns (`awesomeshadcn.dev`) paired with plain-CSS React Bits motion components (`client/components/reactbits/`), keeping the bundle zero-Tailwind and CSP-compliant.
