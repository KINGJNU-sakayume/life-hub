import test from 'node:test';
import assert from 'node:assert/strict';
import { TestD1 } from '../scripts/node-test/d1.mjs';
import {
  verifyOwnerPassword, safeReturnTo, ownerLoginConfigured, addressPrefix, clientAddress,
  MAX_ATTEMPTS_PER_WINDOW, GLOBAL_MAX_ATTEMPTS_PER_WINDOW, ATTEMPT_WINDOW_MS,
} from '../src/auth/owner-login.js';

const PASSWORD = 'synthetic-owner-password-' + 'x'.repeat(24);
const env = (db) => ({ DB: db, HUB_OWNER_ID: 'demo-owner', HUB_OWNER_PASSWORD: PASSWORD });

test('owner login requires an owner id, a long password and a database', () => {
  const db = new TestD1();
  try {
    assert.equal(ownerLoginConfigured(env(db)), true);
    assert.equal(ownerLoginConfigured({ ...env(db), HUB_OWNER_PASSWORD: 'short' }), false);
    assert.equal(ownerLoginConfigured({ ...env(db), HUB_OWNER_ID: 'a b' }), false);
    assert.equal(ownerLoginConfigured({ ...env(db), DB: undefined }), false);
  } finally { db.close(); }
});

test('correct password succeeds and resets that address; the shared counter keeps its window', async () => {
  const db = new TestD1();
  try {
    assert.equal((await verifyOwnerPassword(db, env(db), 'nope', 1000, '198.51.100.7')).reason, 'wrong');
    assert.deepEqual(await verifyOwnerPassword(db, env(db), PASSWORD, 2000, '198.51.100.7'), { ok: true });
    const rows = (await db.prepare('SELECT * FROM login_failures').bind().all()).results;
    assert.deepEqual(rows.map((r) => [r.bucket, r.failures]), [['owner', 2]]);
  } finally { db.close(); }
});

test('a stranger who keeps guessing locks only their own address, not the owner', async () => {
  const db = new TestD1();
  try {
    const t0 = 5_000_000;
    for (let i = 0; i < MAX_ATTEMPTS_PER_WINDOW + 20; i++)
      await verifyOwnerPassword(db, env(db), 'guess' + i, t0 + i, '203.0.113.9');
    assert.equal((await verifyOwnerPassword(db, env(db), PASSWORD, t0 + 100, '203.0.113.9')).reason, 'locked');
    // The owner, from another address, signs in at once.
    assert.deepEqual(await verifyOwnerPassword(db, env(db), PASSWORD, t0 + 101, '198.51.100.7'), { ok: true });
    // A locked address stopped adding to the shared counter after its own limit.
    const shared = await db.prepare("SELECT failures FROM login_failures WHERE bucket='owner'").bind().first();
    assert.equal(shared.failures, MAX_ATTEMPTS_PER_WINDOW + 1);
  } finally { db.close(); }
});

test('the shared ceiling stops a guesser spread over many addresses', async () => {
  const db = new TestD1();
  try {
    const t0 = 9_000_000;
    for (let i = 0; i < GLOBAL_MAX_ATTEMPTS_PER_WINDOW; i++)
      assert.equal((await verifyOwnerPassword(db, env(db), 'guess', t0 + i, `192.0.2.${i % 250}`)).reason, 'wrong');
    const locked = await verifyOwnerPassword(db, env(db), PASSWORD, t0 + 1000, '198.51.100.7');
    assert.equal(locked.reason, 'locked');
    assert.ok(locked.retryAfterSeconds > 0 && locked.retryAfterSeconds <= ATTEMPT_WINDOW_MS / 1000);
    assert.deepEqual(await verifyOwnerPassword(db, env(db), PASSWORD, t0 + ATTEMPT_WINDOW_MS + 1, '198.51.100.7'), { ok: true });
  } finally { db.close(); }
});

test('the table never holds an address, and rows from ended windows are dropped', async () => {
  const db = new TestD1();
  try {
    await verifyOwnerPassword(db, env(db), 'nope', 1000, '203.0.113.9');
    await verifyOwnerPassword(db, env(db), 'nope', 1000, '2001:db8:aa:1::5');
    const buckets = (await db.prepare('SELECT bucket FROM login_failures').bind().all()).results.map((r) => r.bucket);
    assert.equal(buckets.length, 3);
    for (const b of buckets) assert.ok(!/203\.0\.113|2001|db8/.test(b), b);
    // A later attempt, after the window, removes the stale rows of both addresses.
    await verifyOwnerPassword(db, env(db), 'nope', 1000 + ATTEMPT_WINDOW_MS + 1, '198.51.100.7');
    assert.equal((await db.prepare('SELECT bucket FROM login_failures').bind().all()).results.length, 2);
  } finally { db.close(); }
});

test('IPv6 addresses in one /48 share a bucket; IPv4-mapped addresses count as IPv4', async () => {
  assert.equal(addressPrefix('2001:db8:aa:1::5'), '2001:db8:aa::/48');
  assert.equal(addressPrefix('2001:0DB8:00AA:ffff:1:2:3:4'), '2001:db8:aa::/48');
  assert.equal(addressPrefix('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(addressPrefix('203.0.113.9'), '203.0.113.9');
  for (const bad of ['', '999.1.1.1', '1::2::3', 'fe80::1%eth0', 'not an ip', undefined, '1:2:3:4:5:6:7:8:9'])
    assert.equal(addressPrefix(bad), 'unknown', String(bad));
  assert.equal(clientAddress(new Request('https://hub.example/', { headers: { 'CF-Connecting-IP': '203.0.113.9' } })), '203.0.113.9');
  assert.equal(clientAddress(new Request('https://hub.example/')), '');

  const db = new TestD1();
  try {
    const t0 = 2_000_000;
    for (let i = 0; i <= MAX_ATTEMPTS_PER_WINDOW; i++)
      await verifyOwnerPassword(db, env(db), 'guess', t0 + i, `2001:db8:aa:${i.toString(16)}::${i + 1}`);
    assert.equal((await verifyOwnerPassword(db, env(db), PASSWORD, t0 + 50, '2001:db8:aa:ff::1')).reason, 'locked');
    assert.deepEqual(await verifyOwnerPassword(db, env(db), PASSWORD, t0 + 51, '2001:db8:ab::1'), { ok: true });
  } finally { db.close(); }
});

test('attempts are counted before comparing; the correct password is refused while locked', async () => {
  const db = new TestD1();
  try {
    const t0 = 1_000_000;
    for (let i = 0; i < MAX_ATTEMPTS_PER_WINDOW; i++)
      assert.equal((await verifyOwnerPassword(db, env(db), 'guess' + i, t0 + i)).reason, 'wrong');
    const locked = await verifyOwnerPassword(db, env(db), PASSWORD, t0 + 100);
    assert.equal(locked.reason, 'locked');
    assert.ok(locked.retryAfterSeconds > 0 && locked.retryAfterSeconds <= ATTEMPT_WINDOW_MS / 1000);
    // After the window passes, the owner can sign in again.
    assert.deepEqual(await verifyOwnerPassword(db, env(db), PASSWORD, t0 + ATTEMPT_WINDOW_MS + 1), { ok: true });
  } finally { db.close(); }
});

test('oversized or non-string passwords are treated as wrong without throwing', async () => {
  const db = new TestD1();
  try {
    assert.equal((await verifyOwnerPassword(db, env(db), PASSWORD + 'x'.repeat(2000))).reason, 'wrong');
    assert.equal((await verifyOwnerPassword(db, env(db), undefined)).reason, 'wrong');
  } finally { db.close(); }
});

test('return_to only allows same-origin /authorize paths', () => {
  assert.equal(safeReturnTo('/authorize?client_id=abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi'), '/authorize?client_id=abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi');
  for (const bad of ['https://evil.example/authorize?x', '//evil.example/authorize?', '/authorize', '/authorize?a=//b',
    '/authorize?a=b\\c', '/other?x', '/authorize?x y', 'javascript:alert(1)', 42, undefined])
    assert.equal(safeReturnTo(bad), null, String(bad));
});

test('authorize POST rejects non-form bodies before touching OAuth state', async () => {
  const { handleAuthorize } = await import('../src/auth/owner-login.js');
  const db = new TestD1();
  try {
    const oauth = new Proxy({}, { get: () => () => { throw new Error('OAuth helpers must not be called'); } });
    const request = new Request('https://hub.example/authorize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const response = await handleAuthorize(request, env(db), oauth, { AuthorizationError: class {}, CimdFetchError: class {} });
    assert.equal(response.status, 415);
    assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
  } finally { db.close(); }
});
