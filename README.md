# Borrowed Margins

Import books into a personal library, pin text or voice notes to a passage, and share a copy with a friend.

## Try the reader

Open the [public reader](https://borrowed-margins.vercel.app/). Your library starts empty.

1. Choose **Import book** and select a PDF, EPUB, DOCX, TXT or Markdown file, or paste text. PDF covers use page one. EPUB covers use the image declared in the book. Books without cover art get a title cover.
2. Select a sentence and choose **Add note to selection** to write a note or record a voice clip. The bookmark beside a paragraph pins the whole paragraph.
3. Choose **Share book** to download a readable copy with the notes you select, or **Cloud storage** to back up a copy to a connected account.

The Vercel deployment serves the static reader from `site/` alongside optional serverless `api/*.mjs` routes (health, cloud config, account backups, capsule sync, share links, and Sarvam AI). The GitHub Pages preview and portable HTML edition remain purely static. A [local Docker server](#run-the-docker-edition) adds the Rust/Redis 24-hour expiring relay. Run `npm run build:preview` to assemble `site/`. Run `npm run portable` for a single offline HTML edition. PDF import and cloud authorization require HTTPS or localhost.

## Connect cloud storage

Cloud storage is optional. Your books and progress remain usable in the browser without signing in. A backup is a `.marginbook` snapshot of the readable text, cover and any notes you select. It omits reading progress and the original PDF or EPUB file. A restore imports a copy and preserves existing local books.

### Google Drive

1. Enable the **Google Drive API** in your Google Cloud project (and optionally **Google Picker API** if you want recipients to select files shared by other users directly inside the app). Configure your OAuth consent screen with `https://www.googleapis.com/auth/drive.file`, `openid`, `userinfo.email`, and `userinfo.profile`. If the app is in testing mode, add test accounts under Audience.
2. Create an OAuth **Web application** client. Add `https://borrowed-margins.vercel.app` as an authorized JavaScript origin (and `http://localhost:4173` / `http://localhost:4180` for local servers). Use [the public privacy page](https://borrowed-margins.vercel.app/privacy.html) for the branding form.
3. Add the client ID to `BM_GOOGLE_CLIENT_ID` in `.env` (local/Docker) and Vercel Environment Variables. If using Google Picker, also set `BM_GOOGLE_API_KEY` and `BM_GOOGLE_APP_ID` (and allow `https://docs.google.com/*` on the API key). [Google setup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid) · [Drive scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

### Dropbox

1. Create a scoped app with **App folder** access in the [Dropbox App Console](https://www.dropbox.com/developers/apps). Enable `account_info.read`, `files.metadata.read`, `files.content.read`, `files.content.write`, and `sharing.write` in Permissions.
2. Register `https://borrowed-margins.vercel.app/` as a redirect URI. Register the exact localhost URL including the trailing slash for each local origin you use (such as `http://localhost:4173/` or `http://localhost:4180/`).
3. Add the app key to `BM_DROPBOX_APP_KEY` in `.env` (local/Docker) and Vercel Environment Variables. [Dropbox OAuth documentation](https://developers.dropbox.com/oauth-guide)

Configure providers in the server environment. The browser receives only public identifiers from `/api/cloud-config`. Set `DATABASE_URL` to a managed PostgreSQL connection (and optional `REDIS_URL` for Redis caching) in Vercel and redeploy. Docker Compose provisions local PostgreSQL and Redis automatically. Account backups require provider sign-in, and the server verifies the provider identity before each database operation. Each account backup is limited to 4 MB. Use Drive, Dropbox or file export for larger packages.

## Link sharing, Markdown & backend health

- **Sender-to-receiver link sharing**: In **Share book**, choose notes to include, fill your sender ID (auto-filled when signed in with Google or Dropbox) and optional recipient email/ID, and create a **Google Drive share link**, **Dropbox share link**, **24-hour local/Docker server link**, or `.marginbook` download.
- **New-user walkthrough**: The landing page and footer offer an interactive 4-step walkthrough covering library import, Google/Dropbox OAuth sign-in, paragraph/selection notes, and link sharing.
- **Rich Markdown (`.md`) support**: Headings, bold, italic, strikethrough, inline code, fenced code blocks, blockquotes, lists, task items, tables, and safe links render directly as React elements without raw HTML injection.
- **Backend health & caching**: `GET /api/health` reports PostgreSQL, Redis/memory cache, relay, OAuth, and Sarvam readiness. Account backups support `GET`, `PUT`, and `DELETE /api/library` with Redis cache-aside and automatic invalidation.

## Run the Docker edition

Run `docker compose up --build --wait` and open [the author reader](http://localhost:4180). Select **Share book**, check the notes to include, and choose **Create 24-hour link**. Open the link in a second browser profile and choose **Import shared book**. File sharing still works in the static reader.

By default the link opens on the same computer. For sharing with a friend over the internet, point an HTTPS reverse proxy at **port 4181** and set `READER_ORIGIN` in your local `.env` to that public origin, such as `https://reader.example.org`. Forward the original Host header. Restart Compose after changing the origin. Port 4180 is the local author interface and has access to any configured Sarvam key. Only port 4181 is intended for the recipient proxy. The Node server ignores forwarded-host headers.

Redis keeps each shared copy in memory for up to 24 hours. Anyone holding its link can retrieve it. Restarting Redis clears pending links. The imported copy stays in the recipient's browser. Use `docker compose down` to stop the stack. With the default addresses, run `node scripts/check-sharing.mjs` to verify the exchange and expiration against real Redis.

## Run on a Mac

Use Node.js 22.13 or newer. In Terminal, change into the unzipped project folder and install the frontend dependencies.

```sh
npm ci
npm test
npm start
```

Open [the local reader](http://127.0.0.1:4173). Stop it with Control+C. Run `npm run portable` to regenerate the self-contained edition. `npm start` builds the React frontend before serving it. Avoid opening the modular `dist/index.html` through a file URL.

### Enable live Sarvam tools

1. Create an API subscription key in the [Sarvam Dashboard](https://indus.sarvam.ai/key-management) using the [authentication guide](https://docs.sarvam.ai/api-reference/authentication).
2. Run `cp -n .env.example .env` once. Open the local `.env` in your editor and add the value after `SARVAM_API_KEY=`. Git ignores this file.
3. Run `docker compose up --build --wait` and open the [author reader](http://localhost:4180). For the Node-only edition, restart `npm start` and open [the local reader](http://127.0.0.1:4173).
4. Choose **Sarvam AI** in the footer, then **Test Saaras** and **Test Sarvam 105B**. A successful check displays a transcript or a suggested theme with evidence. The checks send a synthetic voice clip and a fictional scene and use API credits.
5. Open **Leave a note → Optional Sarvam tools** to transcribe your own recording with Saaras or suggest a moment with 105B. Review the transcript and quoted evidence before saving. On an imported scene with a theme capsule waiting, **Suggest with Sarvam** can suggest a moment from that scene.

From the terminal, use `node scripts/check-sarvam.mjs` for Docker or `node scripts/check-sarvam.mjs http://127.0.0.1:4173` for the Node-only edition. The recipient, hosted preview and offline editions keep using manual placement. Only the local author server reads the subscription key.


## Import and share books

1. On **Bookshelf**, choose **Import book**. PDF import extracts selectable text, EPUB follows the declared chapter order, and DOCX extracts text from the main document. TXT and Markdown are read as text. Scanned PDFs require OCR before import, and password-protected PDFs must be unlocked first. DRM-protected EPUBs remain unsupported.
2. In the reader, select a line or sentence within a paragraph and choose **Add note to selection**. Use the bookmark beside a paragraph to pin the entire paragraph. You can type a note, record up to 20 seconds, or attach a short audio file.
3. Choose **Share book**, select any notes to include, and download the `.marginbook` file. Send it to your friend through your preferred channel. They can open it through **Import book** and discover the notes when they finish the matching scene.

The file contains a readable copy of the imported text and any selected notes. Reading progress stays in the sender's browser. Use this exchange with books you have permission to share.

## Exchange between two people

- Both people open their own copy of the portable reader. Each can also run their own local server. Keep using the same browser, origin and file path for continuity.
- The sender opens **Capsules → Created → Open → Export file**, then gives only the exported `.margin` file to the intended friend over a trusted channel. No email, account, URL or message is sent automatically.
- The friend selects **Import capsule**, chooses a story and reads. On discovery, select **Record a reply**. Export the reply and return the file. The original sender imports it in the browser that still holds the created note. The reply and the original can be played together in **Discovered**.
- An export is an ordinary JSON file with embedded audio when present. Anyone with the file can read it. The note stays visually sealed inside the app until a scene matches. Recording names are unverified. Use harmless test messages. Clearing browser data can erase progress and notes. The sender cannot remotely withdraw copies.

## Build and verification

| Layer | Path | What it holds |
| --- | --- | --- |
| Static assets | `public/` | `index.html`, `privacy.html`, `favicon.svg`, `style.css`, bundled fallback fonts & art |
| Shared domain | `shared/` | `core.js`, `exchange.js`, `stories.js`, `markdown.js`, `languages.js` |
| Frontend client | `client/` | `app.js`, React 19 `components/` (including `ui/`, `reactbits/`), `lib/` importers & storage |
| Backend services | `backend/` | `server.mjs`, `http.mjs`, `db.mjs`, `cache.mjs`, `library.mjs`, `capsules.mjs`, `shares.mjs`, `cloud-config.mjs`, `sarvam.mjs`, `rate-limit.mjs` |
| Vercel APIs | `api/` | `cloud-config.mjs`, `library.mjs`, `capsules.mjs`, `shares.mjs`, `health.mjs`, `transcribe.mjs`, `theme.mjs`, `translate.mjs`, `speak.mjs`, `explain.mjs` |
| Relay microservice | `relay/` | Rust/Axum + Redis 24-hour expiring link service (PostgreSQL fallback shares expire after 7 days) |
| Scripts & tests | `scripts/`, `test/` | Build, bundle, smoke checks, and Node test suite |
| Build output | `dist/` | Pure generated build output (gitignored) |

Tests exercise the logic, exchange format, local HTTP interface, Vercel handler CSRF/validation rules, memory cache byte cap, and simulated Sarvam requests. Real microphone capture across devices, a physical phone exchange, and effects on reading habits require separate testing. Sarvam AI tools support Saaras v4 (STT), Mayura v1 (translation across 11 languages), Bulbul v3 (TTS), and Sarvam 105B (explanations & theme matching). OAuth access tokens persist in `localStorage` until expiry or sign-out. Locally the project requires Node.js 22.13+; Docker and CI use Node 24.

The story copy is original fiction. The three cover panels were generated for this project. Served pages load Newsreader and Plus Jakarta Sans from Google Fonts, with bundled Fraunces and DM Sans fonts (and their OFL notices in `dist/art/`) serving as offline fallbacks for the portable HTML edition.

### Cloudflare protection for hosted Sarvam routes

Add your custom hostname to the Vercel project, verify it there, and proxy its DNS record through Cloudflare. Configure the following two rules in that hostname’s Cloudflare zone. Replace `reader.example.com` with your hostname in the header rule.

1. Create a WAF rate limiting rule with the expression below. As an initial burst threshold, count by IP and block for 10 seconds after 5 requests in 10 seconds. The application also enforces its existing limit of 15 requests per minute per client.
2. Create a **Modify Request Header** transform rule. Match the same paths **and** `http.host eq "reader.example.com"`. Set (overwrite) the static header `X-BM-Edge-Auth` to a randomly generated secret. Store that value only in Cloudflare and in the Vercel production environment as `CLOUDFLARE_ORIGIN_SECRET`.
3. Redeploy Vercel after the proxy and header rule are ready. A same-origin AI request through the custom hostname should work. The same request through the direct Vercel hostname should receive HTTP 403. Keep the app on the protected hostname for normal use.

```text
(http.request.uri.path in {"/api/explain" "/api/theme" "/api/transcribe" "/api/translate" "/api/speak"})
```

The edge rule limits request bursts per IP. A monthly spending ceiling needs separate enforcement across all clients. See [Cloudflare rate limiting configurations](https://developers.cloudflare.com/learning-paths/application-security/rate-limiting/configurations/).
