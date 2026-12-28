import test from 'node:test';
import assert from 'node:assert/strict';
import {id, packet, readPacket, readScene, enrichAnchor, resolvePassage} from '../shared/core.js';
import {bookPacket, readBookPacket} from '../shared/exchange.js';
import {paginateBook} from '../client/lib/import-book.js';

const line = 'First sentence. Another sentence. First sentence.';
const book = {id: id(), title: 'A test book', scenes: [[line, line], ['Next page.']]};
const start = line.lastIndexOf('First');
const anchor = {book: book.id, page: 0, paragraph: 1, start, end: line.length, line: line.slice(start)};
const textNote = {id: id(), from: 'Rani', body: 'This is the second occurrence.', anchor};
const voiceNote = {id: id(), from: 'Rani', body: '', anchor, audio: 'data:audio/webm;base64,YWJj'};

test('a book carries only selected notes with exact positions and no personal reading state', () => {
  const raw = bookPacket({...book, reading: 20}, [{...textNote, where: 'private location'}, voiceNote]);
  const received = readBookPacket(raw);
  assert(!raw.includes('private location'));
  assert.equal(received.book.reading, undefined);
  assert.deepEqual(received.book.scenes, book.scenes);
  assert.equal(received.notes[1].audio, voiceNote.audio);
  assert.deepEqual(received.notes[0].anchor, anchor);
  assert.equal(received.notes[0].box, 'waiting');
  assert.equal(readScene(received.notes[0], received.book, 0, []), true);
  assert.equal(readScene(received.notes[0], received.book, 1, []), false);
  assert.deepEqual(readBookPacket(bookPacket(book, [])).notes, []);
});

test('book exchange rejects altered positions, foreign notes, and duplicate capsules', () => {
  const raw = bookPacket(book, [textNote]);
  const invalidAnchor = JSON.parse(raw);
  invalidAnchor.notes[0].anchor.start--;
  assert.throws(() => readBookPacket(JSON.stringify(invalidAnchor)));
  const otherBook = {...book, id: id()};
  const foreign = JSON.parse(raw);
  foreign.notes[0].anchor.book = otherBook.id;
  assert.throws(() => readBookPacket(JSON.stringify(foreign)));
  assert.throws(() => bookPacket(book, [textNote, textNote]));
  assert.throws(() => readPacket(packet(textNote, [book])), /matching book/);
});

test('anchors recover after normalized import changes only when the passage is unique', () => {
  const original = {id: id(), scenes: [['A quiet  café\nwelcomed us.', 'The next paragraph.']]};
  const first = original.scenes[0][0];
  const source = enrichAnchor({book: original.id, page: 0, paragraph: 0, start: 0, end: first.length, line: first}, original);
  const changed = {...original, scenes: [['New introduction.'], ['A quiet café welcomed us.', 'The next paragraph.']]};
  assert.equal(resolvePassage({book: original.id, page: 0, paragraph: 0, start: 0,
    end: first.length, line: first}, changed).status, 'missing');
  const result = resolvePassage(source, changed);
  assert.equal(result.status, 'relocated');
  assert.equal(result.anchor.page, 1);
  assert.equal(result.anchor.paragraph, 0);
  assert.equal(readScene({...textNote, anchor: source, box: 'waiting'}, changed, 1, []), true);
  assert.equal(readScene({...textNote, anchor: source, box: 'waiting'}, {...changed, id: id()}, 1, []), false);
  const received = readPacket(JSON.stringify({format: 'bm1', id: id(), from: 'Tester', body: 'Hello', anchor: source}), [changed]);
  assert.equal(received.anchor.page, 1);
  assert.equal(received.anchor.line, 'A quiet café welcomed us.');
});

test('anchors fail closed for repeated paragraphs, corrupted fingerprints, and missing text', () => {
  const original = {id: id(), scenes: [['The same passage.', 'Another line.']]};
  const source = enrichAnchor({book: original.id, page: 0, paragraph: 0, start: 0, end: 17, line: 'The same passage.'}, original);
  const repeated = {...original, scenes: [['New line.', 'The same passage.', 'The same passage.']]};
  assert.equal(resolvePassage(source, repeated).status, 'ambiguous');
  assert.equal(resolvePassage({...source, fingerprint: '00000000'}, original).status, 'invalid');
  assert.equal(resolvePassage(source, {...original, scenes: [['Gone.']]}).status, 'missing');
  assert.throws(() => readPacket(JSON.stringify({format: 'bm1', id: id(), from: 'Tester', body: 'Hello', anchor: source}), [repeated]));
});

test('anchors preserve multilingual Unicode and reject ambiguous normalization', () => {
  const original = {id: id(), scenes: [['தமிழ் கதை — cafe\u0301.']]};
  const line = original.scenes[0][0];
  const source = enrichAnchor({book: original.id, page: 0, paragraph: 0, start: 0, end: line.length, line}, original);
  const changed = {...original, scenes: [['தமிழ் கதை — café.']]};
  assert.equal(resolvePassage(source, changed).status, 'relocated');
  const duplicate = {...original, scenes: [['தமிழ் கதை — café.', 'தமிழ் கதை — café.']]};
  assert.equal(resolvePassage(source, duplicate).status, 'ambiguous');
});

test('import pagination preserves intentional line breaks and keeps Unicode text intact', () => {
  assert.deepEqual(paginateBook('First line.\r\nSecond line.\r\n\r\nNext paragraph.'),
    [['First line.\nSecond line.', 'Next paragraph.']]);
  const long = 'a' + '📖'.repeat(425);
  assert.equal(paginateBook(long).flat().join(''), long);
});

test('reviewers can import the sample and find its sentence note only in the second scene', async () => {
  const {sampleBook, sampleBookNote} = await import('../client/lib/sample-book.js');
  const {book, notes: [note]} = readBookPacket(bookPacket(sampleBook, [sampleBookNote]));
  assert.equal(readScene(note, book, 0, []), false);
  assert.equal(readScene(note, book, 1, []), true);
  assert.equal(note.anchor.line, 'The window seat was still warm.');
});

test('backup packets preserve an imported cover and reject external or active content', () => {
  const thumbnail = 'data:image/jpeg;base64,/9j/2Q==';
  const {book: restored} = readBookPacket(bookPacket({...book, thumbnail, sourceFormat: 'PDF'}, []));
  assert.equal(restored.thumbnail, thumbnail);
  assert.equal(restored.sourceFormat, 'PDF');
  for (const invalid of ['https://example.com/art.jpg', 'data:image/svg+xml;base64,AAAA']) {
    assert.throws(() => bookPacket({...book, thumbnail: invalid}, []));
  }
});

test('paginateBook keeps every scene with separators inside the 1250-char AI limit', () => {
  const shortLines = Array.from({length: 250}, (_, i) => `L${i}`).join('\n\n');
  const scenes = paginateBook(shortLines);
  assert(scenes.length > 1);
  assert(scenes.every(scene => scene.join('\n\n').length <= 820));
});

test('extractPdfPageText de-hyphenates wrapped prose, deduplicates layered runs, and groups spaced paragraphs', async () => {
  const {extractPdfPageText} = await import('../client/lib/pdf-book.js');
  const text = extractPdfPageText([
    {str: 'The quiet morn-', hasEOL: true, transform: [1, 0, 0, 12, 72, 700], width: 100, height: 12},
    {str: 'ing train arrived.', hasEOL: true, transform: [1, 0, 0, 12, 72, 686], width: 110, height: 12},
    {str: 'A second paragraph.', hasEOL: true, transform: [1, 0, 0, 12, 72, 658], width: 110, height: 12},
    {str: 'A second paragraph.', hasEOL: true, transform: [1, 0, 0, 12, 72, 658], width: 110, height: 12}
  ]);
  assert.equal(text, 'The quiet morning train arrived.\n\nA second paragraph.');
  const repeated = extractPdfPageText([
    {str: 'Boston Farnham Sebastopol Tokyo Beijing Boston Farnham Sebastopol Tokyo Beijing', hasEOL: true, transform: [1, 0, 0, 10, 72, 600], width: 300, height: 10}
  ]);
  assert.equal(repeated, 'Boston Farnham Sebastopol Tokyo Beijing');
});

test('book shares preserve validated sender and receiver IDs and build clean hash links', async () => {
  const {buildShareHash, parseShareHash} = await import('../client/lib/cloud.js');
  const raw = bookPacket(book, [textNote], {
    from: 'sender@example.com',
    fromName: 'Rani',
    to: 'friend@example.com',
    provider: 'google'
  });
  const parsed = readBookPacket(raw);
  assert.deepEqual(parsed.share, {
    from: 'sender@example.com',
    fromName: 'Rani',
    to: 'friend@example.com',
    provider: 'google'
  });

  const invalid = JSON.parse(raw);
  invalid.share.provider = 'evil';
  assert.throws(() => readBookPacket(JSON.stringify(invalid)));

  const hash = buildShareHash({
    kind: 'google',
    fileId: '1AbCdEfGhIjKlMnOpQrStUvWxYz',
    name: 'test.marginbook',
    title: 'A test book',
    from: 'sender@example.com',
    fromName: 'Rani',
    to: 'friend@example.com'
  });
  assert.deepEqual(parseShareHash(hash), {
    kind: 'google',
    fileId: '1AbCdEfGhIjKlMnOpQrStUvWxYz',
    name: 'test.marginbook',
    title: 'A test book',
    from: 'sender@example.com',
    fromName: 'Rani',
    to: 'friend@example.com'
  });
  assert.equal(parseShareHash('#share=kind=dropbox&url=https://evil.example/file'), null);
});

test('Markdown parses rich blocks, inline marks, and code while stripping unsafe HTML/links', async () => {
  const {markdownText, parseMarkdownBlocks, paginateMarkdownBlocks} = await import('../shared/markdown.js');
  const source = '# Chapter One\n\n**Bold** [link](https://example.org) and [bad](javascript:alert(1))\n\n<script>alert(1)</script>\n\n```js\nconst x = 1;\n```';
  assert.equal(
    markdownText(source),
    'Chapter One\n\nBold link and bad\n\nconst x = 1;'
  );
  const {title, blocks} = parseMarkdownBlocks(source);
  assert.equal(title, 'Chapter One');
  assert.equal(blocks[0].type, 'h1');
  assert.equal(blocks[1].marks.some(m => m.kind === 'strong'), true);
  assert.equal(blocks[1].marks.some(m => m.kind === 'link' && m.href === 'https://example.org/'), true);
  assert.equal(blocks[1].marks.some(m => m.kind === 'link' && m.href?.includes('javascript:')), false);
  assert.equal(blocks[2].type, 'code');
  assert.equal(blocks[2].lang, 'js');

  const {scenes, styles} = paginateMarkdownBlocks(blocks);
  const mdBook = {id: id(), title, scenes, styles, sourceFormat: 'MARKDOWN'};
  const roundTrip = readBookPacket(bookPacket(mdBook, []));
  assert.deepEqual(roundTrip.book.styles, styles);

  // Reject unsafe style link protocols inside exchange packets.
  const tampered = JSON.parse(bookPacket(mdBook, []));
  tampered.book.styles[0][1].marks.push({start: 0, end: 4, kind: 'link', href: 'javascript:alert(1)'});
  assert.throws(() => readBookPacket(JSON.stringify(tampered)));
});

test('supports long novels over 2 million characters inside book packets', () => {
  const paragraph = 'a'.repeat(750);
  const scenes = Array.from({length: 5400}, () => [paragraph]);
  assert.equal(scenes.length * paragraph.length, 4_050_000);
  const longBook = {id: id(), title: 'Long Novel', scenes, sourceFormat: 'EPUB'};
  const parsed = readBookPacket(bookPacket(longBook, []));
  assert.equal(parsed.book.scenes.length, 5400);
});

test('formatGutenbergBook skips front-matter, removes nested illustrations, cleans markup, and keeps license', async () => {
  const {readFile} = await import('node:fs/promises');
  const {formatGutenbergBook, needsGutenbergCleanup} = await import('../shared/gutenberg.js');
  const {discoverBooks} = await import('../client/lib/discover-books.js');

  for (const entry of discoverBooks.filter(item => item.file)) {
    const raw = await readFile(new URL(`../public/books/${entry.file}`, import.meta.url), 'utf8');
    const cleaned = formatGutenbergBook(raw, entry);
    assert.equal(/\[Illustration/i.test(cleaned), false, `${entry.file} still contains [Illustration]`);
    assert.equal(/\[_?Copyright 1894/i.test(cleaned), false, `${entry.file} still contains copyright caption`);
    assert.equal(/M\^\{r/i.test(cleaned), false, `${entry.file} still contains ^{...} superscript markup`);
    assert.equal(cleaned.startsWith(entry.startHeading || entry.startMarker.split('\n')[0]), true, `${entry.file} does not start at chapter I`);
    assert.equal(cleaned.includes('END OF THE PROJECT GUTENBERG EBOOK'), true, `${entry.file} lost footer license`);
    const scenes = paginateBook(cleaned);
    assert.equal(needsGutenbergCleanup({scenes}, entry), false, `${entry.file} still flagged for cleanup`);
    const legacyBody = raw.split(/\*\*\*\s*START OF (?:THE )?PROJECT GUTENBERG EBOOK[^\r\n]*\*\*\*/i)[1] || raw;
    assert.equal(needsGutenbergCleanup({scenes: paginateBook(legacyBody)}, entry), true, `${entry.file} legacy copy not flagged`);
  }

  const pandp = formatGutenbergBook(
    await readFile(new URL('../public/books/pride-and-prejudice.txt', import.meta.url), 'utf8'),
    discoverBooks.find(item => item.file === 'pride-and-prejudice.txt')
  );
  assert.equal(pandp.includes('“You want to tell me, and I have no objection to hearing it.”'), true);
  assert.equal(pandp.includes('GEORGE ALLEN\nPUBLISHER'), false);
});

test('encrypted packets support random-key and passphrase AES-256-GCM round-trips and reject tampering', async () => {
  const {encryptPacket, decryptPacket, isEncryptedPacket} = await import('../shared/crypto.js');
  const plain = bookPacket({...book, title: 'Secret Note Book'}, []);
  assert.equal(isEncryptedPacket(plain), false);

  const keyed = await encryptPacket(plain);
  assert.equal(isEncryptedPacket(keyed.envelope), true);
  assert.equal(keyed.envelope.includes('Secret Note Book'), false);
  assert.equal(await decryptPacket(keyed.envelope, {key: keyed.key}), plain);
  const wrongKey = (keyed.key.startsWith('A') ? 'B' : 'A') + keyed.key.slice(1);
  await assert.rejects(() => decryptPacket(keyed.envelope, {key: wrongKey}));

  const tampered = JSON.parse(keyed.envelope);
  tampered.ct = tampered.ct.slice(0, -2) + (tampered.ct.endsWith('AA') ? 'BB' : 'AA');
  await assert.rejects(() => decryptPacket(JSON.stringify(tampered), {key: keyed.key}));

  const pass = await encryptPacket(plain, {passphrase: 'quiet-evening-bus'});
  assert.equal(pass.key, undefined);
  assert.equal(isEncryptedPacket(pass.envelope), true);
  assert.equal(pass.envelope.includes('Secret Note Book'), false);
  assert.equal(await decryptPacket(pass.envelope, {passphrase: 'quiet-evening-bus'}), plain);
  await assert.rejects(() => decryptPacket(pass.envelope, {passphrase: 'wrong-passphrase'}));
  await assert.rejects(() => encryptPacket(plain, {passphrase: '123'}));
});

test('detectChapters finds labeled, titled, named, and markdown headings while skipping TOC scenes and prose', async () => {
  const {detectChapters, isChapterHeading} = await import('../shared/chapters.js');
  assert.equal(isChapterHeading('Chapter 1: A Day of Very Low Probability'), true);
  assert.equal(isChapterHeading('Chapter 10: Self-Awareness, Pt. II'), true);
  assert.equal(isChapterHeading('CHAPTER I.\nDown the Rabbit-Hole'), true);
  assert.equal(isChapterHeading('I. A Scandal in Bohemia'), true);
  assert.equal(isChapterHeading('Prologue'), true);
  assert.equal(isChapterHeading('Interlude with the Confessor'), false);
  assert.equal(isChapterHeading('Interlude:'), false);
  assert.equal(isChapterHeading('Aftermath: Harry Potter.'), false);
  assert.equal(isChapterHeading('Aftermath: Albus Dumbledore and -'), false);
  assert.equal(isChapterHeading('OMAKE FILES #4:'), false);
  assert.equal(isChapterHeading('“Chapter 1 was terrible,” she said.'), false);
  assert.equal(isChapterHeading('Part 2 was much harder than he expected.'), false);
  assert.equal(isChapterHeading('I. think this is just prose.'), false);

  const mock = {
    scenes: [
      ['Chapter 1: Opening', 'Chapter 2: Second', 'Chapter 3: Third', 'Chapter 4: Fourth'], // TOC scene -> skip
      ['Chapter 1: A Day of Very Low Probability', 'It began quietly.'],
      ['Normal prose paragraph.'],
      ['Part II', 'Everything Changes', 'More story.'],
      ['Epilogue: Afterward', 'The end.']
    ]
  };
  const found = detectChapters(mock);
  assert.deepEqual(found, [
    {page: 1, label: 'Chapter 1: A Day of Very Low Probability'},
    {page: 3, label: 'Part II — Everything Changes'},
    {page: 4, label: 'Epilogue: Afterward'}
  ]);

  // Native EPUB chapters metadata overrides text heuristics.
  const withNativeToc = {
    scenes: [['Opening'], ['Chapter text'], ['More text']],
    chapters: [
      {page: 0, label: '1. A Day of Very Low Probability'},
      {page: 2, label: '2. Everything I Believe Is False'}
    ]
  };
  assert.deepEqual(detectChapters(withNativeToc), withNativeToc.chapters);
});
