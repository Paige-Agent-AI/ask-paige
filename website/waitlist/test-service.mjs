import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { makeSignupDelivery, makeSignupHandler } from './service.mjs';

const origin = 'https://ask.paigeagent.ai';
const makeEvent = (data, address = '192.0.2.50:1234') => ({
  rawPath: '/api/beta-waitlist',
  requestContext: { http: { method: 'POST' } },
  headers: { origin, 'cloudfront-viewer-address': address, 'content-type': 'application/json' },
  body: JSON.stringify(data),
});

test('validates the exact waitlist route, origin and required email before storage', async () => {
  let writes = 0;
  const register = () => { writes += 1; return 'stored'; };
  const handle = makeSignupHandler({ register, enabled: true });
  const disabled = makeSignupHandler({ register, enabled: false });
  assert.equal((await disabled(makeEvent({ email: 'customer@example.test' }))).statusCode, 503);
  for (const invalid of [{}, { email: '.foo@example.test' }, { email: 'a@other.test\\path' },
    { email: 'x@example.test', name: 'a\nb' }, { email: 'x@example.test', extra: true }, { email: 'a'.repeat(2500) }]) {
    assert.equal((await handle(makeEvent(invalid))).statusCode, 400);
  }
  const event = makeEvent({ email: 'customer@example.test' });
  assert.equal((await handle({ ...event, rawPath: '/signup' })).statusCode, 404);
  assert.equal((await handle({ ...event, headers: { ...event.headers, origin: 'https://example.test' } })).statusCode, 403);
  assert.equal((await handle(makeEvent({ email: 'customer@example.test' }, 'unverified-viewer'))).statusCode, 403);
  assert.equal(writes, 0);
  assert.equal((await handle(makeEvent({ email: 'customer@example.test' }, '[2001:db8::10]:1278'))).statusCode, 202);
  assert.equal(writes, 1);
});

test('persists one normalized signup across reopen and independently claims both emails', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ask-beta-'));
  const p = join(dir, 'waitlist.db');
  let db = new DatabaseSync(p);
  t.after(() => { db.close(); rmSync(dir, { recursive: true }); });
  db.exec(`CREATE TABLE waitlist (
    id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT, company TEXT, consent TEXT, joinedAt TEXT,
    welcome TEXT DEFAULT 'pending', team TEXT DEFAULT 'pending', welcomeReceipt TEXT, teamReceipt TEXT
  )`);
  const insert = (entry) => db.prepare(`INSERT INTO waitlist (id, email, name, company, consent, joinedAt)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`).run(entry.id, entry.email, entry.name,
    entry.company, entry.consent, entry.joinedAt).changes ? 'stored' : 'existing';
  const handlers = () => makeSignupHandler({ register: insert, enabled: true, now: () => Date.UTC(2026, 11, 18) });
  const initial = await handlers()(makeEvent({ email: '  Pilot@Example.test  ', name: 'Ada', company: 'Example team' }));
  assert.equal(initial.statusCode, 202);
  db.close();
  db = new DatabaseSync(p);
  const duplicate = await handlers()(makeEvent({ email: 'pilot@example.test', name: 'Different' }));
  assert.deepEqual(duplicate, initial);
  const saved = db.prepare('SELECT * FROM waitlist').all();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].email, 'pilot@example.test');
  assert.equal(saved[0].name, 'Ada');
  assert.equal(saved[0].consent, 'ask-paige-beta-v1');
  const delivery = [];
  const readColumn = (kind) => kind === 'welcome' ? 'welcome' : 'team';
  const send = makeSignupDelivery({
    from: 'Ask PAIGE <beta@ask.paigeagent.ai>', team: 'team@example.test',
    claim: (id, kind) => db.prepare(`UPDATE waitlist SET ${readColumn(kind)} = 'sending'
      WHERE id = ? AND ${readColumn(kind)} = 'pending' RETURNING email, name, company`).get(id),
    settle: (id, kind, value, receipt) => db.prepare(`UPDATE waitlist SET ${readColumn(kind)} = ?, ${readColumn(kind)}Receipt = ?
      WHERE id = ? AND ${readColumn(kind)} = 'sending'`).run(value, receipt ?? null, id),
    send: async (message) => { delivery.push(message); return `receipt-${delivery.length}`; },
  });
  await Promise.all([send(saved[0].id), send(saved[0].id)]);
  await send(saved[0].id);
  assert.deepEqual(delivery.map((message) => message.to).sort(), ['pilot@example.test', 'team@example.test']);
  assert.ok(delivery.every((message) => message.from === 'Ask PAIGE <beta@ask.paigeagent.ai>'));
  assert.match(delivery.find((message) => message.to === 'pilot@example.test').text, /Thanks for joining/);
  assert.match(delivery.find((message) => message.to === 'team@example.test').text, /Company: Example team/);
  const row = db.prepare('SELECT welcome, team, welcomeReceipt, teamReceipt FROM waitlist').get();
  assert.equal(row.welcome, 'sent');
  assert.equal(row.team, 'sent');
  assert.equal(new Set([row.welcomeReceipt, row.teamReceipt]).size, 2);
});

test('limits and store errors produce recoverable failures rather than confirmed signup', async () => {
  const event = makeEvent({ email: 'customer@example.test' });
  const limited = makeSignupHandler({ register: () => 'limited', enabled: true });
  const unavailable = makeSignupHandler({ register: () => { throw new Error('Datastore unavailable'); }, enabled: true });
  assert.equal((await limited(event)).statusCode, 429);
  assert.equal((await unavailable(event)).statusCode, 503);
});

test('a provider acknowledgement loss is preserved while the second email can complete', async () => {
  const state = { welcome: 'pending', team: 'pending' };
  const deliveries = [];
  const notify = makeSignupDelivery({
    from: 'Ask PAIGE <beta@ask.paigeagent.ai>', team: 'team@example.test',
    claim: (_, kind) => {
      if (state[kind] !== 'pending') return null;
      state[kind] = 'sending';
      return { email: 'customer@example.test' };
    },
    settle: (_, kind, value) => { state[kind] = value; },
    send: (message) => {
      deliveries.push(message.to);
      if (message.to === 'customer@example.test') throw new Error('Reply lost');
      return 'team-receipt';
    },
  });
  assert.equal(await notify('item'), true);
  assert.equal(await notify('item'), true);
  assert.deepEqual(deliveries, ['customer@example.test', 'team@example.test']);
  assert.deepEqual(state, { welcome: 'needs_reconciliation', team: 'sent' });
});
