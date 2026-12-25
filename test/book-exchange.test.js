import test from 'node:test';
import assert from 'node:assert/strict';
import {id, packet, readPacket, readScene} from '../dist/core.js';
import {bookPacket, readBookPacket} from '../dist/exchange.js';
import {paginateBook} from '../src/import-book.js';

const line = 'First sentence. Another sentence. First sentence.';
const book = {id:id(), title:'A test book', scenes:[[line,line],['Next page.']]};
const start = line.lastIndexOf('First');
const anchor = {book:book.id, page:0, paragraph:1, start, end:line.length, line:line.slice(start)};
const textNote = {id:id(), from:'Rani', body:'This is the second occurrence.', anchor};
const voiceNote = {id:id(), from:'Rani', body:'', anchor, audio:'data:audio/webm;base64,YWJj'};

test('a book carries only selected notes with exact positions and no personal reading state', () => {
  const raw = bookPacket({...book, reading:20}, [{...textNote, where:'private location'}, voiceNote]);
  const received = readBookPacket(raw);
  assert(!raw.includes('private location'));
  assert.equal(received.book.reading,undefined);
  assert.deepEqual(received.book.scenes,book.scenes);
  assert.equal(received.notes[1].audio,voiceNote.audio);
  assert.deepEqual(received.notes[0].anchor,anchor);
  assert.equal(received.notes[0].box,'waiting');
  assert.equal(readScene(received.notes[0],received.book,0,[]),true);
  assert.equal(readScene(received.notes[0],received.book,1,[]),false);
  assert.deepEqual(readBookPacket(bookPacket(book,[])).notes,[]);
});

test('book exchange rejects altered positions, foreign notes, and duplicate capsules', () => {
  const raw = bookPacket(book,[textNote]);
  const invalidAnchor = JSON.parse(raw);
  invalidAnchor.notes[0].anchor.start--;
  assert.throws(()=>readBookPacket(JSON.stringify(invalidAnchor)));
  const otherBook = {...book,id:id()};
  const foreign = JSON.parse(raw);
  foreign.notes[0].anchor.book = otherBook.id;
  assert.throws(()=>readBookPacket(JSON.stringify(foreign)));
  assert.throws(()=>bookPacket(book,[textNote,textNote]));
  assert.throws(()=>readPacket(packet(textNote,[book])),/matching book/);
});

test('import pagination preserves intentional line breaks and keeps Unicode text intact', () => {
  assert.deepEqual(paginateBook('First line.\r\nSecond line.\r\n\r\nNext paragraph.'),
    [['First line.\nSecond line.','Next paragraph.']]);
  const long = 'a' + '📖'.repeat(425);
  assert.equal(paginateBook(long).flat().join(''),long);
});

test('reviewers can import the sample and find its sentence note only in the second scene', async () => {
  const {sampleBook,sampleBookNote} = await import('../src/sample-book.js');
  const {book,notes:[note]} = readBookPacket(bookPacket(sampleBook,[sampleBookNote]));
  assert.equal(readScene(note,book,0,[]),false);
  assert.equal(readScene(note,book,1,[]),true);
  assert.equal(note.anchor.line,'The window seat was still warm.');
});


test('backup packets preserve an imported cover and reject external or active content',()=>{
  const thumbnail='data:image/jpeg;base64,/9j/2Q==';
  const {book:restored}=readBookPacket(bookPacket({...book,thumbnail,sourceFormat:'PDF'},[]));
  assert.equal(restored.thumbnail,thumbnail);
  assert.equal(restored.sourceFormat,'PDF');
  for(const invalid of ['https://example.com/art.jpg','data:image/svg+xml;base64,AAAA']){
    assert.throws(()=>bookPacket({...book,thumbnail:invalid},[]));
  }
});
