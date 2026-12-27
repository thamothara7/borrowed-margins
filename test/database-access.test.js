import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const url = process.env.BM_TEST_DATABASE_URL;
const localTestDatabase = url && (() => {
  try {
    const parsed = new URL(url);
    return ['localhost', '127.0.0.1'].includes(parsed.hostname) && parsed.pathname === '/bm_audit_test';
  } catch { return false; }
})();

test('database enforces recipient reply access and recipient-only deletion', {skip: !localTestDatabase}, async () => {
  process.env.DATABASE_URL = url;
  const {saveCapsule, replyRecipient, listCapsulesForAccount, deleteCapsule, getPool, closeDatabase} = await import('../backend/db.mjs');
  const capsuleId = randomUUID();
  const sender = {provider: 'google', owner: `sender-${capsuleId}`, email: 'sender@example.test'};
  const recipient = {provider: 'google', owner: `recipient-${capsuleId}`, email: 'recipient@example.test'};
  const stranger = {provider: 'google', owner: `stranger-${capsuleId}`, email: 'stranger@example.test'};
  try {
    assert.equal(await saveCapsule({capsuleId, senderProvider: sender.provider, senderOwner: sender.owner,
      senderEmail: sender.email, senderName: 'Test sender', recipientEmail: recipient.email,
      packet: JSON.stringify({format: 'bm1', id: capsuleId, from: 'Test sender', body: 'Fixture'})}), true);
    assert.equal(await replyRecipient({capsuleId, ...stranger}), null);
    assert.equal(await replyRecipient({capsuleId, ...sender}), null);
    assert.deepEqual(await replyRecipient({capsuleId, ...recipient}), {provider: sender.provider, owner: sender.owner});
    assert.equal((await listCapsulesForAccount(recipient)).inbox.length, 1);
    assert.equal((await deleteCapsule({...stranger, capsuleId})).deleted, false);
    assert.equal((await deleteCapsule({...recipient, capsuleId})).deleted, true);
    assert.equal((await listCapsulesForAccount(recipient)).inbox.length, 0);
    assert.equal(await replyRecipient({capsuleId, ...recipient}), null);
    assert.equal((await listCapsulesForAccount(sender)).own.length, 1);
    assert.equal((await deleteCapsule({...sender, capsuleId})).deleted, true);
    assert.equal((await listCapsulesForAccount(sender)).own.length, 0);
  } finally {
    await getPool().query('DELETE FROM bm_capsules WHERE capsule_id = $1', [capsuleId]);
    await getPool().query('DELETE FROM bm_capsule_hidden WHERE capsule_id = $1', [capsuleId]);
    await closeDatabase();
  }
});

test('cached database share expires with its link', {skip: !localTestDatabase}, async () => {
  process.env.DATABASE_URL = url;
  const {recordShareMetadata, getPool, closeDatabase} = await import('../backend/db.mjs');
  const {sharesRequest} = await import('../backend/shares.mjs');
  const {bookPacket} = await import('../shared/exchange.js');
  const {closeCache} = await import('../backend/cache.mjs');
  const shareId = randomUUID();
  const book = {id: randomUUID(), title: 'Expiry fixture', scenes: [['A local test passage.']]};
  try {
    await recordShareMetadata({shareId, provider: 'link', bookId: book.id, title: book.title,
      packet: bookPacket(book, []), expiresAt: new Date(Date.now() + 2300).toISOString()});
    const request = () => new Request(`http://localhost/api/shares/${shareId}`);
    assert.equal((await sharesRequest(request())).status, 200);
    await new Promise(resolve => setTimeout(resolve, 2500));
    assert.equal((await sharesRequest(request())).status, 404);
  } finally {
    await getPool().query('DELETE FROM bm_shares WHERE share_id = $1', [shareId]);
    await closeCache();
    await closeDatabase();
  }
});

test('databaseFixedWindow enforces atomic cross-instance rate limits', {skip: !localTestDatabase}, async () => {
  process.env.DATABASE_URL = url;
  const {databaseFixedWindow, getPool, closeDatabase} = await import('../backend/db.mjs');
  const key = `test-rl-${randomUUID()}`;
  try {
    const fixedNow = Date.now();
    const r1 = await databaseFixedWindow(key, 60, 2, fixedNow);
    const r2 = await databaseFixedWindow(key, 60, 2, fixedNow);
    const r3 = await databaseFixedWindow(key, 60, 2, fixedNow);
    assert.equal(r1.backend, 'postgres');
    assert.equal(r1.allowed, true);
    assert.equal(r2.allowed, true);
    assert.equal(r3.allowed, false);
    assert.equal(r3.remaining, 0);
    assert(r3.retryAfter >= 1);
  } finally {
    await getPool().query('DELETE FROM bm_rate_limits WHERE rate_key = $1', [key]);
    await closeDatabase();
  }
});
