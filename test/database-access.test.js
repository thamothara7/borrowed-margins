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

test('listCapsulesForAccount cursor-paginates 201 sent capsules without duplicates or omissions', {skip: !localTestDatabase}, async () => {
  process.env.DATABASE_URL = url;
  const {decodeCapsuleCursor, listCapsulesForAccount, getPool, closeDatabase} = await import('../backend/db.mjs');
  const owner = `pager-${randomUUID()}`;
  const provider = 'google';
  const ids = Array.from({length: 201}, () => randomUUID());
  try {
    assert.equal(decodeCapsuleCursor('not-valid-cursor'), null);
    assert.equal(decodeCapsuleCursor(Buffer.from('{"t":"bad","id":"bad"}').toString('base64url')), null);

    // Batch insert 201 sent capsules with deterministic timestamps (including ties).
    const baseMs = Date.parse('2026-12-01T00:00:00.000Z');
    const values = [];
    const placeholders = ids.map((capsuleId, i) => {
      const ts = new Date(baseMs + Math.floor(i / 3) * 1000).toISOString();
      const packet = JSON.stringify({format: 'bm1', id: capsuleId, from: 'Pager', body: `Note ${i}`, theme: 'silence'});
      const base = values.length;
      values.push(capsuleId, provider, owner, 'Pager', 'outgoing', 'silence', packet, ts, ts);
      return `($${base+1},$${base+2},$${base+3},$${base+4},$${base+5},$${base+6},$${base+7},$${base+8},$${base+9})`;
    });
    await getPool().query(
      `INSERT INTO bm_capsules (capsule_id, sender_provider, sender_owner, sender_name, box, theme, packet, created_at, updated_at)
       VALUES ${placeholders.join(',')}`,
      values
    );

    const page1 = await listCapsulesForAccount({provider, owner, scope: 'own'});
    assert.equal(page1.own.length, 200);
    assert.ok(page1.ownNextCursor, 'expected cursor after 200 of 201 rows');
    const cursor = decodeCapsuleCursor(page1.ownNextCursor);
    assert.ok(cursor, 'expected valid decoded cursor');

    const page2 = await listCapsulesForAccount({provider, owner, ownCursor: cursor, scope: 'own'});
    assert.equal(page2.own.length, 1);
    assert.equal(page2.ownNextCursor, null);

    const seen = new Set([...page1.own, ...page2.own].map(r => r.id));
    assert.equal(seen.size, 201);
    for (const id of ids) assert.ok(seen.has(id), `missing capsule ${id}`);
  } finally {
    await getPool().query('DELETE FROM bm_capsules WHERE sender_provider = $1 AND sender_owner = $2', [provider, owner]);
    await closeDatabase();
  }
});

test('share notifications check recipient account, list only for recipient, and dismiss securely', {skip: !localTestDatabase}, async () => {
  process.env.DATABASE_URL = url;
  const {upsertUser, findUserByEmail, recordShareMetadata, listShareNotifications, dismissShareNotification, getPool, closeDatabase} = await import('../backend/db.mjs');
  const shareId = randomUUID();
  const sender = {provider: 'google', owner: `notif-sender-${shareId}`, email: `sender-${shareId}@example.test`, name: 'Sender Name'};
  const recipient = {provider: 'google', owner: `notif-rcpt-${shareId}`, email: `rcpt-${shareId}@example.test`, name: 'Recipient Name'};
  const stranger = {provider: 'google', owner: `notif-stranger-${shareId}`, email: `stranger-${shareId}@example.test`, name: 'Stranger'};
  try {
    assert.equal(await findUserByEmail(`missing-${shareId}@example.test`), null);
    await upsertUser(sender);
    await upsertUser(recipient);
    const found = await findUserByEmail(recipient.email.toUpperCase());
    assert.equal(found.owner, recipient.owner);

    await recordShareMetadata({
      shareId, provider: 'google',
      senderOwner: sender.owner, senderId: sender.email, senderName: sender.name,
      receiverId: recipient.email, recipientProvider: recipient.provider, recipientOwner: recipient.owner,
      bookId: 'encrypted', title: 'Encrypted book share', bookTitle: 'Shared Novel',
      noteCount: 2, shareKey: 'A'.repeat(43), packet: '{}',
      expiresAt: new Date(Date.now() + 86400 * 1000).toISOString()
    });

    const rcptList = await listShareNotifications(recipient);
    assert.equal(rcptList.length, 1);
    assert.equal(rcptList[0].title, 'Shared Novel');
    assert.equal(rcptList[0].noteCount, 2);
    assert.equal(rcptList[0].shareKey, 'A'.repeat(43));
    assert.equal((await listShareNotifications(sender)).length, 0);
    assert.equal((await listShareNotifications(stranger)).length, 0);

    assert.equal(await dismissShareNotification({...stranger, shareId}), false);
    assert.equal(await dismissShareNotification({...recipient, shareId}), true);
    assert.equal((await listShareNotifications(recipient)).length, 0);
  } finally {
    await getPool().query('DELETE FROM bm_shares WHERE share_id = $1', [shareId]);
    await getPool().query('DELETE FROM bm_users WHERE owner = ANY($1)', [[sender.owner, recipient.owner, stranger.owner]]);
    await closeDatabase();
  }
});

test('replyRecipient allows replies to margin notes inside email-targeted book shares', {skip: !localTestDatabase}, async () => {
  process.env.DATABASE_URL = url;
  const {saveCapsule, recordShareMetadata, dismissShareNotification, replyRecipient, getPool, closeDatabase} = await import('../backend/db.mjs');
  const capsuleId = randomUUID();
  const shareWithNotes = randomUUID();
  const shareEmpty = randomUUID();
  const sender = {provider: 'google', owner: `book-sender-${capsuleId}`, email: `bs-${capsuleId.slice(0, 8)}@example.test`};
  const recipient = {provider: 'google', owner: `book-recipient-${capsuleId}`, email: `br-${capsuleId.slice(0, 8)}@example.test`};
  const otherRecipient = {provider: 'google', owner: `book-empty-${capsuleId}`, email: `be-${capsuleId.slice(0, 8)}@example.test`};
  const stranger = {provider: 'google', owner: `book-stranger-${capsuleId}`, email: `st-${capsuleId.slice(0, 8)}@example.test`};
  try {
    // Margin note stored by sender with NO direct recipient_email/owner (typical book note).
    assert.equal(await saveCapsule({
      capsuleId,
      senderProvider: sender.provider,
      senderOwner: sender.owner,
      senderEmail: sender.email,
      senderName: 'Book sender',
      bookId: 'hpmor-fixture',
      packet: JSON.stringify({format: 'bm1', id: capsuleId, from: 'Book sender', body: 'Hey, leaving a note'})
    }), true);

    // Encrypted share WITH notes to recipient.
    await recordShareMetadata({
      shareId: shareWithNotes,
      provider: 'google',
      senderOwner: sender.owner,
      senderId: sender.email,
      senderName: 'Book sender',
      receiverId: recipient.email,
      recipientProvider: recipient.provider,
      recipientOwner: recipient.owner,
      bookId: 'encrypted',
      title: 'Encrypted book share',
      bookTitle: 'Test Book',
      noteCount: 1,
      packet: JSON.stringify({format: 'bm-enc-1', test: true}),
      expiresAt: new Date(Date.now() + 60_000).toISOString()
    });

    // Share with 0 notes to otherRecipient must NOT allow replying.
    await recordShareMetadata({
      shareId: shareEmpty,
      provider: 'google',
      senderOwner: sender.owner,
      senderId: sender.email,
      senderName: 'Book sender',
      receiverId: otherRecipient.email,
      recipientProvider: otherRecipient.provider,
      recipientOwner: otherRecipient.owner,
      bookId: 'encrypted',
      title: 'Encrypted book share',
      bookTitle: 'Test Book',
      noteCount: 0,
      packet: JSON.stringify({format: 'bm-enc-1', test: true}),
      expiresAt: new Date(Date.now() + 60_000).toISOString()
    });

    assert.deepEqual(await replyRecipient({capsuleId, ...recipient}), {provider: sender.provider, owner: sender.owner});
    assert.equal(await replyRecipient({capsuleId, ...otherRecipient}), null);
    assert.equal(await replyRecipient({capsuleId, ...stranger}), null);
    assert.equal(await replyRecipient({capsuleId, ...sender}), null);

    // Recipient can still reply after dismissing the notification.
    await dismissShareNotification({shareId: shareWithNotes, ...recipient});
    assert.deepEqual(await replyRecipient({capsuleId, ...recipient}), {provider: sender.provider, owner: sender.owner});
  } finally {
    await getPool().query('DELETE FROM bm_shares WHERE share_id = ANY($1)', [[shareWithNotes, shareEmpty]]);
    await getPool().query('DELETE FROM bm_capsules WHERE capsule_id = $1', [capsuleId]);
    await closeDatabase();
  }
});

test('bm_reader_state persists streaks and progress with atomic version CAS', {skip: !localTestDatabase}, async () => {
  process.env.DATABASE_URL = url;
  const {getReaderState, saveReaderState, getPool, closeDatabase} = await import('../backend/db.mjs');
  const owner = `state-${randomUUID()}`;
  const provider = 'google';
  const basePayload = {
    format: 'bm-state-1',
    syncVersion: 1,
    updatedAt: Date.now(),
    activity: {days: {'2026-12-28': 2, '2026-12-29': 4}, totalScenes: 6, dailyGoal: 3},
    reading: {alice: {page: 5, lastReadAt: Date.now()}},
    bio: 'Sci-fi reader',
    prefs: {size: 1, margin: 'medium', night: true}
  };
  try {
    assert.equal(await getReaderState(provider, owner), null);
    const created = await saveReaderState({provider, owner, syncVersion: 1, expectedVersion: null, payload: basePayload});
    assert.deepEqual(created, {ok: true, conflict: false, syncVersion: 1});

    // Duplicate create collides atomically.
    const dup = await saveReaderState({provider, owner, syncVersion: 2, expectedVersion: null, payload: {...basePayload, syncVersion: 2}});
    assert.equal(dup.conflict, true);

    // Stale expectedVersion rejects cleanly.
    const stale = await saveReaderState({provider, owner, syncVersion: 2, expectedVersion: 99, payload: {...basePayload, syncVersion: 2}});
    assert.equal(stale.conflict, true);

    // Matching expectedVersion updates cleanly.
    const updatedPayload = {...basePayload, syncVersion: 2, activity: {...basePayload.activity, totalScenes: 8}};
    const updated = await saveReaderState({provider, owner, syncVersion: 2, expectedVersion: 1, payload: updatedPayload});
    assert.deepEqual(updated, {ok: true, conflict: false, syncVersion: 2});

    const loaded = await getReaderState(provider, owner);
    assert.equal(loaded.syncVersion, 2);
    assert.equal(loaded.payload.activity.totalScenes, 8);
    assert.equal(loaded.payload.activity.days['2026-12-29'], 4);
    assert.equal(loaded.payload.bio, 'Sci-fi reader');
  } finally {
    await getPool().query('DELETE FROM bm_reader_state WHERE provider = $1 AND owner = $2', [provider, owner]);
    await closeDatabase();
  }
});
