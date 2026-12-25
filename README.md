# Borrowed Margins

A reader can open a personal voice capsule when a scene echoes the sender's memory. You can also choose a specific paragraph in one of three illustrated stories. The recipient can tell the story back from memory, in their own voice.

## Try the reader

Download the [offline reader](https://github.com/thamothara7/borrowed-margins/releases/download/v0.1.0/Borrowed_Margins.html) and open it in a current browser.

1. On **Bookshelf**, choose **Import book → Try a sample book**. Open **The Window Seat** and finish its two scenes. The second scene reveals a fictional note pinned to a sentence.
2. Select a sentence and choose **Add note to selection** to write a note or record a voice clip. The bookmark beside a paragraph pins the whole paragraph.
3. Choose **Share book**, select the notes you want to send, and download the book file. To test the exchange, import it in a second browser profile.
4. In **One More Tea**, finish the first three scenes to uncover the existing theme-based sample. Finish a story to try a short recall exercise.

The offline reader stores books, progress, and notes in your browser. To try live Saaras transcription or Sarvam 105B suggestions, run the optional adapter below with your own key.

## Run the Docker edition

Run `docker compose up --build --wait` and open [the author reader](http://localhost:4180). Select **Share book**, check the notes to include, and choose **Create 24-hour link**. Open the link in a second browser profile and choose **Import shared book**. File sharing still works in the static reader.

By default the link opens on the same computer. For sharing with a friend over the internet, point an HTTPS reverse proxy at **port 4181** and set `READER_ORIGIN` in your local `.env` to that public origin, such as `https://reader.example.org`. Forward the original Host header. Restart Compose after changing the origin. Port 4180 is the local author interface and has access to any configured Sarvam key. Only port 4181 is intended for the recipient proxy. The Node server ignores forwarded-host headers.

Redis keeps each shared copy in memory for up to 24 hours. Anyone holding its link can retrieve it. Restarting Redis clears pending links. The imported copy stays in the recipient's browser. Use `docker compose down` to stop the stack. With the default addresses, run `node scripts/check-sharing.mjs` to verify the exchange and expiration against real Redis.

## Run on a Mac

Use Node.js 22.12 or newer. In Terminal, change into the unzipped project folder and install the frontend dependencies.

```sh
npm ci
npm test
npm start
```

Open [the local reader](http://127.0.0.1:4173). Stop it with Control+C. Run `npm run portable` to regenerate the self-contained edition. `npm start` builds the React frontend before serving it. Avoid opening the modular `dist/index.html` through a file URL.

### Enable live Sarvam tools

1. Follow the API key link in the [Sarvam event FAQ](https://www.sarvam.ai/year-end-hackathon/faq). Keep it private.
2. Once, run `cp -n .env.example .env`. Open the local `.env` in your editor and add the value after `SARVAM_API_KEY=`. Keep this file outside `dist/`. Never commit it or paste the key into browser code, chat, a presentation or a recording.
3. Restart `npm start` and reload the localhost reader. Open **Leave a note** and expand **Optional Sarvam tools**. A configured key makes the controls available. The first successful request verifies access.
4. With your own consented test clip, choose **Transcribe**. Check Tamil words, amounts and English names. Correct the transcript. Use **Suggest moment**, check its quoted evidence, then accept or change the selected moment.
5. For a second live route, add a short passage you wrote. With a theme capsule waiting, finish a scene and choose **Suggest with Sarvam**. Verify the evidence before choosing **Check notes**. When there is no relevant event, choose **Skip**. Only the current scene goes to this request.
6. A failed call leaves manual placement available. If controls are missing, check that you opened the localhost URL after restarting. The [status route](http://127.0.0.1:4173/api/status) exposes only a boolean.

The hosted preview and single-file edition run in local mode. Neither uses a subscription key. The Node service listens on the loopback interface only. Do not expose this development adapter to the internet.

## Import and share books

1. On **Bookshelf**, choose **Import book** and select a text-based EPUB or a plain text (.txt) file. You can also paste text. EPUB import extracts the reading text in chapter order. PDF files, image-only EPUBs, and DRM-protected EPUBs are outside the supported formats.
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
| `server.mjs` | Optional speech and classification requests, local static server |
| `bundle.mjs` | Rebuild one-file portable HTML |
| `test/reader.test.js` | Executable checks with simulated API transport |
| `ARCHITECTURE.md` | Research, tradeoffs, data flows, UX and evaluation |
| `field-test.csv` | Empty volunteer test sheet |

Tests exercise the logic, exchange format, local HTTP interface and simulated Sarvam requests. Real microphone capture across devices, a physical phone exchange, live Sarvam responses and effects on reading habits remain to be tested. CSS was checked at desktop and simulated phone widths. This is a prototype for the Read More Books track. Before submission demonstrate at least one real Sarvam call in the actual app.

The story copy is original fiction. The three cover panels were generated for this project. The bundled Fraunces and DM Sans fonts are accompanied by their OFL notices in `dist/art/`.
