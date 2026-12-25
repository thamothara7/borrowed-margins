# Borrowed Margins

Import books into a personal library, pin text or voice notes to a passage, and share a copy with a friend.

## Try the reader

Open the [public reader](https://borrowed-margins.vercel.app/). Your library starts empty.

1. Choose **Import book** and select a PDF, EPUB, DOCX, TXT or Markdown file, or paste text. PDF covers use page one. EPUB covers use the image declared in the book. Books without cover art get a title cover.
2. Select a sentence and choose **Add note to selection** to write a note or record a voice clip. The bookmark beside a paragraph pins the whole paragraph.
3. Choose **Share book** to download a readable copy with the notes you select, or **Cloud storage** to back up a copy to a connected account.

The public reader uses a static deployment. A [local server](#run-the-docker-edition) provides optional Sarvam features and expiring links. Run `npm run build:preview` to assemble the public files in `site/`. Run `npm run portable` for a single HTML edition. PDF import and cloud authorization use the served edition over HTTPS or localhost.

## Connect cloud storage

Cloud storage is optional. Your books and progress remain usable in the browser without signing in. A backup is a `.marginbook` snapshot of the readable text, cover and any notes you select. It omits reading progress and the original PDF or EPUB file. A restore imports a copy and preserves existing local books.

### Google Drive

1. Enable the **Google Drive API** in your Google Cloud project. Configure your OAuth consent screen and request the `https://www.googleapis.com/auth/drive.file` scope. If the app is in testing mode, add the accounts you want to use as test users.
2. Create an OAuth **Web application** client. Add `https://borrowed-margins.vercel.app` as an authorized JavaScript origin. For development add the matching localhost origin, such as `http://localhost:4180`. Use [the public privacy page](https://borrowed-margins.vercel.app/privacy.html) for the branding form when publishing this app.
3. In **Cloud storage → Provider configuration**, enter the client ID and save. Choose **Connect Google Drive**, then **Back up to Google Drive** or **Find backups**. The app lists backups it created with that Google application. [Google setup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid) · [Drive scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

### Dropbox

1. Create a scoped app with **App folder** access in the [Dropbox App Console](https://www.dropbox.com/developers/apps). Enable `files.metadata.read`, `files.content.read`, and `files.content.write` in Permissions.
2. Register `https://borrowed-margins.vercel.app/` as a redirect URI. Register the exact localhost URL including the trailing slash for each local origin you use.
3. In **Cloud storage → Provider configuration**, enter the public app key and save. Choose **Dropbox → Connect Dropbox** and grant access. [Dropbox OAuth documentation](https://developers.dropbox.com/oauth-guide)

To make the public identifiers available to every visitor, set `BM_GOOGLE_CLIENT_ID` and `BM_DROPBOX_APP_KEY` in the Vercel project's build environment and redeploy. These values are public. Leave client secrets out of the frontend. The app discards access tokens when the browser session is refreshed, so reconnect before using the storage again.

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

| File | What to change |
| --- | --- |
| `dist/stories.js` | Original stories, themes, scene tags, recall questions |
| `dist/core.js` | Matching, import/export validation, text segmentation, timing |
| `src/reader.jsx` | React bookshelf, capsule list, and reader |
| `dist/app.js` | Dialogs, recording, playback, and local persistence |
| `src/import-book.js`, `dist/exchange.js` | Book import and share files |
| `dist/style.css` | Layout, typography, reader themes, breakpoints |
| `server.mjs`, `sarvam.mjs` | Local server and optional Sarvam adapters |
| `bundle.mjs` | Rebuild one-file portable HTML |
| `test/reader.test.js` | Executable checks with simulated API transport |
| `ARCHITECTURE.md` | Research, tradeoffs, data flows, UX and evaluation |
| `field-test.csv` | Empty volunteer test sheet |

Tests exercise the logic, exchange format, local HTTP interface and simulated Sarvam requests. Real microphone capture across devices, a physical phone exchange, and effects on reading habits require separate testing. The Sarvam connection checks need a configured key. CSS was checked at desktop and simulated phone widths. This is a prototype for the Read More Books track. Before submission demonstrate at least one real Sarvam call in the actual app.

The story copy is original fiction. The three cover panels were generated for this project. The bundled Fraunces and DM Sans fonts are accompanied by their OFL notices in `dist/art/`.
