// Run from the web container with Docker Compose.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {libraryRequest} from './backend/library.mjs';
import {bookPacket} from './shared/exchange.js';
import {closeDatabase} from './backend/db.mjs';
import {closeCache} from './backend/cache.mjs';

process.env.BM_GOOGLE_CLIENT_ID = 'test.apps.googleusercontent.com';
const owner = randomUUID(), other = randomUUID();
const book = {id: randomUUID(), title: 'Database test', scenes: [['A Markdown book.']], sourceFormat: 'MARKDOWN'};
const packet = bookPacket(book, []);
const transport = async (_url, {headers}) => Response.json({sub: headers.Authorization.slice(7)});
const call = (user, path = '', method = 'GET', body) => libraryRequest(new Request('http://localhost/api/library' + path, {
  method,
  headers: {Authorization: 'Bearer ' + user, 'X-BM-Provider': 'google', ...(body ? {'Content-Type': 'application/json'} : {})},
  body
}), {transport});

const path = '?id=' + book.id;
try {
  assert.equal((await call(owner, path, 'PUT', packet)).status, 200);
  assert.equal((await call(other, path)).status, 404);
  assert.equal((await call(other)).status, 200);
  assert.deepEqual((await (await call(other)).json()).files, []);
  assert.equal(await (await call(owner, path)).text(), packet);
  assert.equal((await (await call(owner)).json()).files[0].id, book.id);
  assert.equal((await call(owner, path, 'PUT', '{}')).status, 400);
  assert.equal((await call(owner, path, 'DELETE')).status, 200);
  assert.equal((await call(owner, path)).status, 404);
  console.log('Verified PostgreSQL + cache backup, restore, delete, validation and account isolation.');
} finally {
  await closeDatabase();
  await closeCache();
}
