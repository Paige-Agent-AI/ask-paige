import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { makeDeliveryBatch, makeDeliveryReceipt, makeSignupDelivery, makeSignupHandler } from './service.mjs';

const origin = 'https://ask.paigeagent.ai';
const id = 'mail#00000000-0123-489a-8bcd-000000000001';
const other = 'mail#00000000-0123-489a-8bcd-000000000002';
const base = 'signup#fixture';
const account = '123456789012';
const region = 'us-east-2';
const configuration = 'ask-beta-receipts';
const request = (data, address = '192.0.2.50:1234') => ({
  rawPath: '/api/beta-waitlist', requestContext: { http: { method: 'POST' } },
  headers: { origin, 'cloudfront-viewer-address': address, 'content-type': 'application/json' },
  body: JSON.stringify(data),
});

function fixture() {
  let clock = 1000;
  const sent = [];
  const jobs = new Map([
    [id, { phase: 'pending', kind: 'welcome', signupId: base }],
    [other, { phase: 'pending', kind: 'team', signupId: base }],
    [base, { email: 'pilot@example.test', name: 'Pilot', company: 'Example' }],
  ]);
  const store = {
    read: (id) => jobs.has(id) ? { ...jobs.get(id) } : undefined,
    claim: (id, attempt, now, leaseUntil) => {
      const job = jobs.get(id);
      if (!(job.phase === 'pending' || job.phase === 'claimed' && job.leaseUntil <= now)) return false;
      Object.assign(job, { phase: 'claimed', attempt, leaseUntil });
      return true;
    },
    begin: (id, attempt, now, leaseUntil) => {
      const job = jobs.get(id);
      if (job.phase !== 'claimed' || job.attempt !== attempt || job.leaseUntil <= now) return false;
      Object.assign(job, { phase: 'dispatching', leaseUntil });
      return true;
    },
    record: (id, attempt, phase, messageId) => {
      const job = jobs.get(id);
      if (job?.attempt !== attempt || (job.messageId && messageId && job.messageId !== messageId)
        || (job.phase === 'delivered' && phase !== 'delivered')) return false;
      Object.assign(job, { phase, ...(messageId ? { messageId } : {}) });
      return true;
    },
  };
  const options = {
    store, from: 'Ask PAIGE <beta@ask.paigeagent.ai>', team: 'team@example.test', now: () => clock,
    send: async (message) => { sent.push(message); return `message-${sent.length}`; },
  };
  const receipt = makeDeliveryReceipt({ account, region, configuration, record: store.record });
  const event = (key, type, messageId) => ({
    source: 'aws.ses', account, region, 'detail-type': type,
    detail: { mail: { messageId, tags: {
      'ses:configuration-set': [configuration], waitlist_mail: [key.slice(5)], waitlist_attempt: [jobs.get(key).attempt],
    } } },
  });
  return { jobs, store, options, receipt, event, sent, advance: (n) => { clock += n; } };
}

test('the closed path denies signup except the single configured qualification address', async () => {
  let writes = 0;
  const register = () => { writes++; return 'stored'; };
  const closed = makeSignupHandler({ register, enabled: false });
  assert.equal((await closed(request({ email: 'pilot@example.test' }))).statusCode, 503);
  const qualificationId = 'signup#' + createHash('sha256').update('pilot@example.test').digest('hex');
  const qualify = makeSignupHandler({ register, enabled: false, qualificationId });
  assert.equal((await qualify(request({ email: 'other@example.test' }))).statusCode, 503);
  assert.equal((await qualify(request({ email: 'pilot@example.test' }, '[2001:db8::10]:1234'))).statusCode, 202);
  const event = request({ email: 'pilot@example.test' });
  assert.equal((await qualify({ ...event, rawPath: '/signup' })).statusCode, 404);
  assert.equal((await qualify({ ...event, headers: { ...event.headers, origin: 'https://other.test' } })).statusCode, 403);
  for (const invalid of [{}, { email: '.foo@example.test' }, { email: 'a@other.test\\path' },
    { email: 'x@example.test', name: 'a\nb' }, { email: 'x@example.test', extra: true }, { email: 'a'.repeat(2500) }]) {
    assert.equal((await qualify(request(invalid))).statusCode, 400);
  }
  assert.equal(writes, 1);
});

test('normalization makes a duplicate the same durable registration after database reopen', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ask-beta-'));
  const p = join(dir, 'waitlist.db');
  let db = new DatabaseSync(p);
  t.after(() => { db.close(); rmSync(dir, { recursive: true }); });
  db.exec(`CREATE TABLE waitlist (id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT, company TEXT, consent TEXT);
           CREATE TABLE mail (signupId TEXT, kind TEXT, PRIMARY KEY(signupId, kind))`);
  const register = (entry) => {
    db.exec('BEGIN');
    const result = db.prepare('INSERT INTO waitlist VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
      .run(entry.id, entry.email, entry.name, entry.company, entry.consent);
    if (result.changes) {
      for (const kind of ['welcome', 'team']) db.prepare('INSERT INTO mail VALUES (?, ?)').run(entry.id, kind);
    }
    db.exec('COMMIT');
    return result.changes ? 'stored' : 'existing';
  };
  const handler = makeSignupHandler({ register, enabled: true });
  const first = await handler(request({ email: ' Pilot@Example.test ', name: 'Example User' }));
  db.close();
  db = new DatabaseSync(p);
  assert.deepEqual(await handler(request({ email: 'pilot@example.test', name: 'Other name' })), first);
  assert.equal(first.statusCode, 202);
  assert.deepEqual(db.prepare('SELECT email, name, consent FROM waitlist').all().map((row) => ({ ...row })), [
    { email: 'pilot@example.test', name: 'Example User', consent: 'ask-paige-beta-v1' },
  ]);
  assert.equal(db.prepare('SELECT COUNT(*) count FROM mail').get().count, 2);
  const limited = makeSignupHandler({ register: () => 'limited', enabled: true });
  assert.equal((await limited(request({ email: 'other@example.test' }))).statusCode, 429);
});

test('claim and dispatch database acknowledgement loss each recover without duplicate sends', async () => {
  const f = fixture();
  for (const key of ['claim', 'begin']) {
    const write = f.store[key];
    f.store[key] = (...args) => { write(...args); throw new Error('Database acknowledgement lost'); };
  }
  const deliver = makeSignupDelivery(f.options);
  assert.equal(await deliver(id), true);
  assert.equal(await deliver(id), true);
  assert.equal(await deliver(other), true);
  assert.deepEqual(f.sent.map((m) => m.to), ['pilot@example.test', 'team@example.test']);
  assert.notEqual(f.sent[0].attempt, f.sent[1].attempt);
});

test('the AWS adapter reconciles a false conditional retry only while the same attempt holds its lease', async (t) => {
  for (const control of ['same', 'expired', 'foreign']) await t.test(control, async (t) => {
    const fixtureName = `waitlist-sdk-${control}`;
    const sdk = Symbol.for(fixtureName);
    const mail = { id: { S: id }, kind: { S: 'welcome' }, signupId: { S: base }, phase: { S: 'pending' } };
    let sends = 0;
    let falseReplies = 0;
    class Command { constructor(input) { this.input = input; } }
    class GetItemCommand extends Command {}
    class UpdateItemCommand extends Command {}
    class DynamoDBClient {
      async send(command) {
        const { Key, ExpressionAttributeValues: values } = command.input;
        if (command instanceof GetItemCommand) {
          return { Item: Key.id.S === id ? structuredClone(mail) : { email: { S: 'pilot@example.test' } } };
        }
        assert.ok(command instanceof UpdateItemCommand);
        const phase = values[':dispatching'] ?? values[':claimed'] ?? values[':state'];
        mail.phase = phase;
        mail.attempt = phase.S === 'dispatching' && control === 'foreign' ? { S: 'foreign' } : values[':attempt'];
        mail.leaseUntil = phase.S === 'dispatching' && control === 'expired' ? { N: '1' } : values[':until'];
        if (phase.S === 'submitted') {
          mail.messageId = values[':message'];
          delete mail.leaseUntil;
          return {};
        }
        falseReplies++;
        // The first SDK attempt committed. The retry fails the original precondition.
        throw Object.assign(new Error('Retry condition failed'), { name: 'ConditionalCheckFailedException', $metadata: { attempts: 2 } });
      }
    }
    class SESv2Client {
      async send(command) {
        assert.equal(command.input.Destination.ToAddresses[0], 'pilot@example.test');
        sends++;
        return { MessageId: 'provider-fixture' };
      }
    }
    const modules = {
      '@aws-sdk/client-dynamodb': { DynamoDBClient, GetItemCommand, UpdateItemCommand, TransactWriteItemsCommand: Command },
      '@aws-sdk/client-sesv2': { SESv2Client, SendEmailCommand: Command },
    };
    globalThis[sdk] = modules;
    const env = {
      WAITLIST_TABLE: 'fixture', WAITLIST_SIGNUP_LIMIT: '2', WAITLIST_HOURLY_LIMIT: '1', WAITLIST_DELIVERY_ENABLED: 'true',
      WAITLIST_FROM: 'Ask PAIGE <beta@ask.paigeagent.ai>', WAITLIST_TEAM_INBOX: 'team@example.test', WAITLIST_CONFIGURATION: 'fixture',
    };
    const before = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
    Object.assign(process.env, env);
    const hook = registerHooks({ resolve(specifier, context, nextResolve) {
      if (!Object.hasOwn(modules, specifier)) return nextResolve(specifier, context);
      const names = Object.keys(modules[specifier]).join(', ');
      const source = `export const { ${names} } = globalThis[Symbol.for(${JSON.stringify(fixtureName)})][${JSON.stringify(specifier)}];`;
      return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
    } });
    t.after(() => {
      hook.deregister();
      delete globalThis[sdk];
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });

    const { notify } = await import(`./aws.mjs?adapter-fixture=${control}`);
    const event = { Records: [{ eventName: 'INSERT', dynamodb: { Keys: { id: { S: id } }, SequenceNumber: '1' } }] };
    const expected = { batchItemFailures: control === 'same' ? [] : [{ itemIdentifier: '1' }] };
    assert.deepEqual(await notify(event), expected);
    assert.equal(falseReplies, 2);
    assert.equal(sends, Number(control === 'same'));
    if (control === 'same') {
      assert.deepEqual(await notify(event), expected);
      assert.equal(sends, 1);
    }
  });
});

test('an expired claim recovers but an expired dispatch never triggers a repeat SES call', async () => {
  const f = fixture();
  f.store.claim(id, 'old-token', 1000, 2000);
  const deliver = makeSignupDelivery(f.options);
  assert.equal(await deliver(id), false);
  assert.equal(f.sent.length, 0);
  f.advance(2000);
  assert.equal(await f.store.begin(id, 'old-token', 3000, 45000), false);
  assert.equal(await deliver(id), true);
  Object.assign(f.jobs.get(other), { phase: 'dispatching', attempt: 'other-token', leaseUntil: 2000 });
  assert.equal(await deliver(other), false);
  assert.equal(f.jobs.get(other).phase, 'needs_reconciliation');
  assert.equal(f.sent.length, 1);
});

test('provider evidence reconciles both a lost SES response and a failed settlement write', async () => {
  const f = fixture();
  const record = f.store.record;
  f.store.record = (key, attempt, state, messageId) => {
    if (key === other && state === 'submitted') throw new Error('Settlement write failed');
    return record(key, attempt, state, messageId);
  };
  const send = f.options.send;
  f.options.send = async (message) => {
    const messageId = await send(message);
    if (message.id === id) throw new Error('SES response lost');
    return messageId;
  };
  const deliver = makeSignupDelivery(f.options);
  assert.equal(await deliver(id), false);
  await assert.rejects(deliver(other), /Settlement write failed/);
  f.advance(60_000);
  assert.equal(await deliver(id), false);
  assert.equal(await deliver(other), false);
  assert.equal(f.sent.length, 2);
  assert.equal(await f.receipt({ ...f.event(id, 'Email Delivered', 'message-1'), account: '999999999999' }), false);
  const foreign = f.event(id, 'Email Sent', 'message-1');
  foreign.detail.mail.tags.waitlist_attempt = ['00000000-0000-4000-8000-000000000000'];
  assert.equal(await f.receipt(foreign), false);
  assert.equal(await f.receipt(f.event(id, 'Email Delivered', 'message-1')), true);
  assert.equal(await f.receipt(f.event(other, 'Email Sent', 'message-2')), true);
  assert.equal(await deliver(id), true);
  assert.equal(await deliver(other), true);
  assert.equal(f.sent.length, 2);
});

test('the closed worker retains a pending record and the open stream processes eligible inserts only', async () => {
  const f = fixture();
  const deliver = makeSignupDelivery(f.options);
  const record = (eventName, key, sequence) => ({ eventName, dynamodb: { Keys: { id: { S: key } }, SequenceNumber: sequence } });
  const batch = { Records: [record('INSERT', id, '1'), record('MODIFY', other, '2'), record('INSERT', base, '3')] };
  assert.deepEqual(await makeDeliveryBatch({ enabled: false, deliver })(batch), { batchItemFailures: [{ itemIdentifier: '1' }] });
  assert.equal(f.jobs.get(id).phase, 'pending');
  assert.equal(f.sent.length, 0);
  assert.deepEqual(await makeDeliveryBatch({ enabled: true, deliver })(batch), { batchItemFailures: [] });
  assert.deepEqual(f.sent.map((m) => m.to), ['pilot@example.test']);
  assert.equal(f.jobs.get(other).phase, 'pending');
});
