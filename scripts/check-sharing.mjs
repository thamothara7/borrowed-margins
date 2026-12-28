// Run against the local Compose stack. Only the temporary test key is expired.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import {bookPacket, readBookPacket} from '../shared/exchange.js';
import {encryptPacket, decryptPacket} from '../shared/crypto.js';
import {sampleBook, sampleBookNote} from '../client/lib/sample-book.js';

const author = 'http://localhost:4180';
const status = await (await fetch(author + '/api/status')).json();
assert.equal(status.shareOrigin, 'http://localhost:4181', 'Use the default Compose reader origin for this check.');
const health = await (await fetch(author + '/api/health')).json();
assert.equal(health.ok, true);
const headers = {'Content-Type': 'application/json', 'X-BM-Request': '1', Origin: author};
const raw = bookPacket(sampleBook, [sampleBookNote]);
const create = (base, body, origin = base) => fetch(base + '/api/shares', {
  method: 'POST', headers: {...headers, Origin: origin}, body
});
assert.equal((await create(author, '{}')).status, 400);
assert.equal((await create(status.shareOrigin, raw)).status, 403);
assert.equal((await create(author, raw, 'http://localhost:4181')).status, 403);
assert.equal((await fetch(status.shareOrigin + '/api/theme', {method: 'POST', headers, body: '{}'})).status, 403);
assert.equal((await fetch(status.shareOrigin + '/api/sarvam/check/saaras', {method: 'POST', headers})).status, 403);
const {envelope, key: decryptionKey} = await encryptPacket(raw);
const response = await create(author, envelope);
assert.equal(response.status, 201);
const link = new URL((await response.json()).url);
assert.equal(link.origin, status.shareOrigin);
const token = link.hash.slice('#book='.length);
const redis = (...args) => execFileSync('docker', ['compose', 'exec', '-T', 'redis', 'redis-cli', '--raw', ...args], {encoding: 'utf8'}).trim();
const key = 'book:' + token;
const ttl = Number(redis('TTL', key));
assert(ttl <= 86400 && ttl > 86340);
const resource = link.origin + '/api/shares/' + token;
const received = await fetch(resource);
assert.equal(received.status, 200);
assert.equal(received.headers.get('cache-control'), 'no-store');
assert.deepEqual(readBookPacket(await decryptPacket(await received.text(), {key: decryptionKey})), readBookPacket(raw));
assert.equal(redis('EXPIRE', key, '1'), '1');
await wait(1200);
assert.equal((await fetch(resource)).status, 404);
console.log('Verified book creation, health endpoint, recipient import payload, access boundaries, 24-hour TTL and expiry.');
