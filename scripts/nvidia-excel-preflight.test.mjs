// Offline acceptance fixture for OpenCode's existing WDI final-send interface.
// The attestation stands in for live authorization, entitlement and account evidence.
// No inference, account lookup, admission, document write or settlement occurs here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

const model = 'nvidia/nemotron-3.5-lightning:free';
const endpoint = 'nvidia/nvfp4';
const gateway = 'openrouter-direct';
const allowedTopLevel = new Set(['model', 'messages', 'stream', 'tools', 'tool_choice', 'provider', 'stream_options']);
const nativeTools = new Set(['read_public_url', 'create_excel_workbook']);
const replyTool = 'create_excel_workbook';
const now = Date.UTC(2027, 0, 1, 4, 40);

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const fixtureMessages = [{ role: 'user', content: 'Prepare one workbook with the supplied fictional data.' }];
const fixtureTools = [
  { type: 'function', function: { name: 'read_public_url' } },
  { type: 'function', function: { name: replyTool } },
];
const sourceDigest = sha256('fictional source fixture');
const attested = {
  gateway, model, endpoint, work: 'excel-work', attempt: 'attempt-1', grant: 'grant-2',
  tenant: 'fixture-tenant', actor: 'fixture-paige',
  expiresAt: now + 1_000,
  entitlement: 'positive-free-allowance',
  billing: 'gateway-free-without-byok',
  content: 'public-or-fictional',
  sourceDigest,
  messagesDigest: sha256(JSON.stringify(fixtureMessages)),
  toolsDigest: sha256(JSON.stringify(fixtureTools)),
};
const active = {
  gateway, work: 'excel-work', attempt: 'attempt-1', grant: 'grant-2', sourceDigest,
  tenant: 'fixture-tenant', actor: 'fixture-paige',
};
const fitted = {
  model, messages: fixtureMessages, stream: true, stream_options: { include_usage: true },
  tools: fixtureTools,
  tool_choice: { type: 'function', function: { name: replyTool } },
  provider: {
    only: [endpoint], allow_fallbacks: false, require_parameters: true,
    max_price: { prompt: 0, completion: 0, request: 0 },
  },
};
const encode = (body) => Buffer.from(JSON.stringify(body), 'utf8');

function inspectFittedFixture(bytes, permit, scope, at) {
  assert.equal(scope.gateway, gateway, 'wrong gateway');
  for (const field of ['gateway', 'tenant', 'actor', 'work', 'attempt', 'grant']) {
    const id = scope[field];
    assert.ok(typeof id === 'string' && id.length > 0 && id.trim() === id, 'missing Work identity');
    assert.equal(scope[field], permit[field], 'detached or stale Work binding');
  }
  assert.ok(/^[a-f0-9]{64}$/.test(scope.sourceDigest) && permit.sourceDigest === scope.sourceDigest,
    'source authorization mismatch');
  assert.ok(Number.isSafeInteger(at) && Number.isSafeInteger(permit.expiresAt) && permit.expiresAt > at,
    'expired ready evidence');
  assert.equal(permit.entitlement, 'positive-free-allowance', 'unverified free allowance');
  assert.equal(permit.billing, 'gateway-free-without-byok', 'unverified zero-price billing path');
  assert.equal(permit.content, 'public-or-fictional', 'context outside this test grant');
  assert.equal(permit.model, model, 'wrong model grant');
  assert.equal(permit.endpoint, endpoint, 'wrong upstream grant');

  const serialized = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const body = JSON.parse(serialized);
  // Restrict this fixture to its own compact serializer, including rejecting duplicate keys.
  assert.equal(JSON.stringify(body), serialized, 'ambiguous fixture encoding');
  assert.ok(Object.keys(body).every((key) => allowedTopLevel.has(key)), 'unexpected model or billable feature');
  assert.equal(body.model, permit.model, 'model changed after fit');
  assert.equal(sha256(JSON.stringify(body.messages)), permit.messagesDigest, 'messages changed after fit');
  assert.deepEqual(body.provider, fitted.provider, 'recipient or pricing constraints changed after fit');
  assert.ok(Array.isArray(body.tools) && body.tools.every((tool) =>
    tool?.type === 'function' && nativeTools.has(tool.function?.name)),
    'non-native or unauthorized tool');
  assert.ok(body.tools.some((tool) => tool.function.name === replyTool), 'workbook tool unavailable');
  assert.equal(sha256(JSON.stringify(body.tools)), permit.toolsDigest, 'tool schema changed after fit');
  assert.deepEqual(body.tool_choice, fitted.tool_choice, 'wrong workbook tool choice');
  assert.equal(body.stream, true, 'wrong streaming mode for this fixture');
  assert.deepEqual(body.stream_options, { include_usage: true }, 'missing usage request');
  return { work: scope.work, attempt: scope.attempt, sourceDigest: permit.sourceDigest, fittedSha256: sha256(bytes) };
}

test('one public-data, exact-recipient Excel payload returns its fitted byte digest', () => {
  const bytes = encode(fitted);
  assert.deepEqual(inspectFittedFixture(bytes, attested, active, now), {
    work: active.work, attempt: active.attempt, sourceDigest: attested.sourceDigest, fittedSha256: sha256(bytes),
  });
});
test('rotating, paid and secondary models are rejected', () => {
  for (const candidate of ['openrouter/free', 'nvidia/nemotron-3.5-lightning', 'auto']) {
    assert.throws(() => inspectFittedFixture(encode({ ...fitted, model: candidate }), attested, active, now),
      /model changed/);
  }
  const backup = { ...fitted, models: [model, 'openrouter/auto'] };
  assert.throws(() => inspectFittedFixture(encode(backup), attested, active, now), /billable feature/);
});
test('endpoint widening, fallback and dropped tool or price guarantees are rejected', () => {
  for (const override of [
    { only: ['nvidia'] }, { only: [endpoint, 'recursive/bf16'] }, { allow_fallbacks: true },
    { require_parameters: false }, { max_price: { prompt: 0, completion: 0 } },
    { max_price: { prompt: 0.01, completion: 0, request: 0 } },
  ]) {
    const changed = { ...fitted, provider: { ...fitted.provider, ...override } };
    assert.throws(() => inspectFittedFixture(encode(changed), attested, active, now), /constraints changed/);
  }
});
test('provider plugins and tools outside the native Excel exercise are rejected', () => {
  for (const extra of [{ plugins: [{ id: 'web' }] }, { web_search_options: {} }]) {
    assert.throws(() => inspectFittedFixture(encode({ ...fitted, ...extra }), attested, active, now), /billable feature/);
  }
  assert.throws(() => inspectFittedFixture(
    encode({ ...fitted, tools: [{ type: 'web_search' }] }), attested, active, now,
  ), /non-native/);
});
test('the streaming Excel fixture requires the approved workbook tool and a usage request', () => {
  assert.throws(() => inspectFittedFixture(
    encode({ ...fitted, tools: fitted.tools.slice(0, 1) }), attested, active, now,
  ), /workbook tool unavailable/);
  assert.throws(() => inspectFittedFixture(
    encode({ ...fitted, stream_options: {} }), attested, active, now,
  ), /missing usage request/);
  const changedTools = [
    fitted.tools[0],
    { type: 'function', function: { name: replyTool, parameters: { type: 'array' } } },
  ];
  assert.throws(() => inspectFittedFixture(
    encode({ ...fitted, tools: changedTools }), attested, active, now,
  ), /tool schema changed/);
});
test('new attempt, revoked grant, transformed content and expired evidence require fresh authorization', () => {
  for (const scope of [{ ...active, attempt: 'attempt-2' }, { ...active, grant: 'grant-3' }]) {
    assert.throws(() => inspectFittedFixture(encode(fitted), attested, scope, now), /stale Work/);
  }
  assert.throws(() => inspectFittedFixture(encode(fitted), attested, active, attested.expiresAt), /expired/);
  assert.throws(() => inspectFittedFixture(
    encode({ ...fitted, messages: [...fitted.messages, { role: 'user', content: 'Additional material' }] }),
    attested, active, now,
  ), /messages changed/);
});
test('unknown allowance, BYOK and broader context cannot rely on catalog prices', () => {
  for (const [override, error] of [
    [{ entitlement: 'unknown' }, /unverified free allowance/],
    [{ billing: 'byok' }, /unverified zero-price/],
    [{ content: 'recipient-bound-private' }, /outside this test grant/],
  ]) {
    assert.throws(() => inspectFittedFixture(encode(fitted), { ...attested, ...override }, active, now), error);
  }
});
test('missing identity, crossed tenant or actor, mismatched source and duplicate route fields are rejected', () => {
  for (const field of ['tenant', 'actor', 'work', 'attempt', 'grant']) {
    for (const id of [undefined, '', ' ']) {
      assert.throws(() => inspectFittedFixture(
        encode(fitted), { ...attested, [field]: id }, { ...active, [field]: id }, now,
      ), /missing Work identity/);
    }
  }
  for (const changed of [{ actor: 'other-paige' }, { tenant: 'other-tenant' }]) {
    assert.throws(() => inspectFittedFixture(
      encode(fitted), attested, { ...active, ...changed }, now,
    ), /stale Work binding/);
  }
  assert.throws(() => inspectFittedFixture(
    encode(fitted), { ...attested, sourceDigest: sha256('another source') }, active, now,
  ), /source authorization mismatch/);
  const duplicated = Buffer.from(`{"model":"openrouter/auto",${JSON.stringify(fitted).slice(1)}`);
  assert.throws(() => inspectFittedFixture(duplicated, attested, active, now), /ambiguous fixture encoding/);
});
