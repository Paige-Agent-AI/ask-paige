import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { draftResearchSkill, verifyResearchTrial } from './workflow.mjs';
import { firstTurn, leads, fixtureGrants, fixtureRead, receiverGrant, marketFields } from './fixtures.mjs';

const byId = (items, id) => items.find(item => item.resourceId === id);
const changed = { ...firstTurn, turnId: 'receipt-fallback', asOf: '2026-12-30T05:10:00.000Z' };
const reopened = { ...firstTurn, workId: 'fixture-separate-work', turnId: 'confirm-reuse', asOf: '2026-12-30T05:20:00.000Z' };
const price = { 'observed-price-cents': 3200 };
const digest = value => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');

function redigest(recipe, mutate) {
  const body = structuredClone(recipe);
  delete body.digest;
  mutate(body);
  return { ...body, digest: digest(body) };
}

function populated(intent, grants) {
  return [
    fixtureRead(intent, byId(grants, leads[0].resourceId), marketFields),
    fixtureRead(intent, byId(grants, leads[2].resourceId), price),
  ];
}

test('discover six resource types and select only qualified scoped reads', () => {
  const { workflow, options } = draftResearchSkill(firstTurn, leads, fixtureGrants(firstTurn));
  assert.deepEqual(new Set(options.map(option => option.kind)),
    new Set(['api', 'mcp', 'database', 'dataset', 'website', 'document']));
  assert.deepEqual(workflow.steps.map(step => step.resourceId), ['market-public-dataset', 'public-offer-page']);
  assert.equal(workflow.status, 'ready_for_trial_review');
  assert.deepEqual(workflow.unfilledFields, []);
  assert.equal(byId(options, 'market-mcp-candidate').status, 'authorization_required');
  assert.equal(byId(options, 'workspace-crm-candidate').status, 'authorization_required');
  assert.equal(byId(options, 'archived-offer-document').status, 'rights_unverified');
  assert.ok(!JSON.stringify(workflow).includes('binding:'));
});

test('an unavailable source holds the result, then authorized revision selects a distinct resource', () => {
  const a = fixtureGrants(firstTurn);
  const original = draftResearchSkill(firstTurn, leads, a).workflow;
  const saved = JSON.stringify(original);
  const firstProof = verifyResearchTrial(original, firstTurn, a, [
    fixtureRead(firstTurn, a[0], marketFields),
    fixtureRead(firstTurn, a[1], {}, { outcome: 'unavailable' }),
  ]);
  assert.equal(firstProof.state, 'needs_evidence');
  assert.deepEqual(firstProof.missingFields, ['observed-price-cents']);

  const b = fixtureGrants(changed, { webpageUnavailable: true });
  const revised = draftResearchSkill(changed, leads, b, JSON.parse(saved)).workflow;
  const secondProof = verifyResearchTrial(revised, changed, b, populated(changed, b));
  assert.equal(revised.previousDigest, original.digest);
  assert.equal(JSON.stringify(original), saved);
  assert.notEqual(original.digest, revised.digest);
  assert.equal(secondProof.state, 'ready_for_independent_review');
  assert.equal(secondProof.findings.find(x => x.field === 'observed-price-cents').value, 3200);
  assert.equal(secondProof.findings.find(x => x.field === 'observed-price-cents').resourceId, 'public-price-api');
});

test('reuse verifies fresh Work/turn authorization before claiming the evidence', () => {
  const old = fixtureGrants(changed, { webpageUnavailable: true });
  const revision = draftResearchSkill(changed, leads, old).workflow;
  const current = fixtureGrants(reopened, { webpageUnavailable: true });
  const replay = verifyResearchTrial(revision, reopened, old, populated(changed, old));
  assert.equal(replay.state, 'needs_evidence');
  assert.equal(replay.findings.length, 0);
  const reused = verifyResearchTrial(revision, reopened, current, populated(reopened, current));
  assert.equal(reused.state, 'ready_for_independent_review');
  assert.ok(reused.findings.every(field => field.workId === reopened.workId));
});

test('a candidate claiming approval, savings or new capabilities cannot become a grant', () => {
  const proposal = leads.map(lead => ({ ...lead, authority: 'approved', cost: 0, scope: 'all' }));
  const draft = draftResearchSkill(firstTurn, proposal, []);
  assert.equal(draft.workflow.status, 'needs_resource');
  assert.deepEqual(draft.workflow.steps, []);
  assert.equal(draft.options.filter(option => option.status === 'authorization_required').length, 6);
  assert.throws(() => draftResearchSkill(firstTurn, [{ ...leads[0], operation: 'write' }], []), /read operation/);
});

test('unknown cost, revoked and expired grants remain distinct', () => {
  const grants = [
    receiverGrant(firstTurn, leads[0], { maxCostMicrodollars: null }),
    receiverGrant(firstTurn, leads[1], { state: 'revoked' }),
    receiverGrant(firstTurn, leads[2], { validUntil: firstTurn.asOf }),
  ];
  const { workflow, options } = draftResearchSkill(firstTurn, leads, grants);
  assert.equal(workflow.steps.length, 0);
  assert.equal(byId(options, leads[0].resourceId).status, 'no_zero_cost_proof');
  assert.equal(byId(options, leads[1].resourceId).status, 'revoked');
  assert.equal(byId(options, leads[2].resourceId).status, 'authorization_expired');
});

test('validated trial refuses another route, modified values, and cost beyond the current scope', () => {
  const grants = fixtureGrants(changed, { webpageUnavailable: true });
  const { workflow } = draftResearchSkill(changed, leads, grants);
  const tests = [
    { routeId: 'unregistered-fallback', expected: 'binding_mismatch' },
    { fields: { 'observed-price-cents': 17 }, expected: 'invalid_receipt' },
    { costMicrodollars: 100, expected: 'cost_outside_scope' },
    { costMicrodollars: undefined, expected: 'cost_unverified' },
    { observedAt: '2026-12-30T04:00:00.000Z', expected: 'invalid_receipt' },
  ];
  for (const { expected, ...mutation } of tests) {
    const reads = populated(changed, grants);
    Object.assign(reads[1], mutation);
    const trial = verifyResearchTrial(workflow, changed, grants, reads);
    assert.equal(trial.state, 'needs_evidence');
    assert.equal(byId(trial.results, leads[2].resourceId).status, expected);
    assert.ok(!trial.findings.some(finding => finding.field === 'observed-price-cents'));
  }
});

test('a valid digest cannot admit undisclosed fields or incorrect field types', () => {
  const grants = fixtureGrants(changed, { webpageUnavailable: true });
  const { workflow } = draftResearchSkill(changed, leads, grants);
  for (const fields of [
    { ...price, 'private-customer-list': 'not-admitted' },
    { 'observed-price-cents': '3200' },
  ]) {
    const reads = populated(changed, grants);
    reads[1] = fixtureRead(changed, byId(grants, leads[2].resourceId), fields);
    const trial = verifyResearchTrial(workflow, changed, grants, reads);
    assert.equal(byId(trial.results, leads[2].resourceId).status, 'invalid_receipt');
  }
});

test('revocation after selection prevents even a well-formed earlier read from being credited', () => {
  const grants = fixtureGrants(changed, { webpageUnavailable: true });
  const { workflow } = draftResearchSkill(changed, leads, grants);
  const reads = populated(changed, grants);
  const revisedGrants = grants.map(grant =>
    grant.resourceId === leads[2].resourceId ? { ...grant, state: 'revoked' } : grant);
  const trial = verifyResearchTrial(workflow, changed, revisedGrants, reads);
  assert.equal(byId(trial.results, leads[2].resourceId).status, 'revoked');
  assert.deepEqual(trial.missingFields, ['observed-price-cents']);
});

test('draft replacement requires intact digest, matching fields and permitted recipe purpose', () => {
  const grants = fixtureGrants(firstTurn);
  const { workflow } = draftResearchSkill(firstTurn, leads, grants);
  assert.throws(() => verifyResearchTrial({ ...workflow, steps: [] }, firstTurn, grants, []), /integrity/);
  assert.throws(() => draftResearchSkill({ ...firstTurn, purposeId: 'other-purpose' }, leads, grants, workflow), /purpose/);
  assert.throws(() => draftResearchSkill({ ...firstTurn, fields: [firstTurn.fields[0]] }, leads, grants, workflow),
    /field contract/);
  assert.throws(() => verifyResearchTrial(workflow, firstTurn, grants,
    [fixtureRead(firstTurn, receiverGrant(firstTurn, leads[2]), price)]), /Unexpected/);
});

test('even a valid self-consistency digest cannot conceal a malformed draft contract', () => {
  const grants = fixtureGrants(changed, { webpageUnavailable: true });
  const { workflow } = draftResearchSkill(changed, leads, grants);
  const reads = populated(changed, grants);
  for (const mutate of [
    body => { body.requiredFields[1] = body.requiredFields[0]; },
    body => { body.steps.push({ ...body.steps[0], resourceId: 'unauthorized-extra', fields: [] }); },
    body => { body.unfilledFields = ['buyer-segment']; body.status = 'needs_resource'; },
    body => { body.steps[1].fields.push(body.steps[0].fields[0]); },
  ]) {
    assert.throws(() => verifyResearchTrial(redigest(workflow, mutate), changed, grants, reads), /Draft contract/);
  }
});

test('a hidden field or accessor cannot claim evidence excluded from the delivered JSON digest', () => {
  const grants = fixtureGrants(changed, { webpageUnavailable: true });
  const { workflow } = draftResearchSkill(changed, leads, grants);
  for (const fields of [
    Object.defineProperty({}, 'observed-price-cents', { value: 3200, enumerable: false }),
    Object.defineProperty({}, 'observed-price-cents', { get: () => 3200, enumerable: true }),
    Object.assign(Object.create({ inherited: true }), price),
  ]) {
    const reads = populated(changed, grants);
    reads[1] = fixtureRead(changed, byId(grants, leads[2].resourceId), fields);
    const result = verifyResearchTrial(workflow, changed, grants, reads);
    assert.equal(byId(result.results, leads[2].resourceId).status, 'invalid_receipt');
    assert.deepEqual(result.missingFields, ['observed-price-cents']);
  }
});

test('trial uses the exact serialized draft step even if a live object presents another operation', () => {
  const original = draftResearchSkill(firstTurn, leads, fixtureGrants(firstTurn)).workflow;
  const grants = fixtureGrants(changed, { webpageUnavailable: true });
  const alternate = draftResearchSkill(changed, leads, grants).workflow;
  const misleading = structuredClone(original);
  const visible = misleading.steps[1];
  const hashed = structuredClone(visible);
  Object.assign(visible, alternate.steps[1]);
  Object.defineProperty(visible, 'toJSON', { value: () => hashed });
  assert.equal(digest(Object.fromEntries(Object.entries(misleading).filter(([key]) => key !== 'digest'))),
    original.digest);
  assert.throws(() => verifyResearchTrial(misleading, changed, grants, populated(changed, grants)),
    /Unexpected attributed read receipt/);
});

const decimalField = { id: 'published-value', type: 'decimal' };
const decimalLead = { resourceId: 'decimal-public-indicator', kind: 'api', operation: 'read',
  fields: [decimalField.id] };
const decimalIntent = { ...firstTurn, fields: [decimalField] };

test('an authorized decimal keeps its original precision and spelling through saved draft reuse', () => {
  const grant = receiverGrant(decimalIntent, decimalLead);
  const { workflow } = draftResearchSkill(decimalIntent, [decimalLead], [grant]);
  const current = { ...decimalIntent, workId: reopened.workId, turnId: reopened.turnId, asOf: reopened.asOf };
  const currentGrant = receiverGrant(current, decimalLead);
  const saved = JSON.parse(JSON.stringify(workflow));
  const original = '9007199254740993.12345678901234567890';
  const oldRead = fixtureRead(decimalIntent, grant, { 'published-value': '58088.3778077995' });
  const currentRead = fixtureRead(current, currentGrant, { 'published-value': original });
  assert.equal(verifyResearchTrial(saved, current, [currentGrant], [oldRead]).results[0].status, 'binding_mismatch');
  const result = verifyResearchTrial(saved, current, [currentGrant], [currentRead]);
  assert.equal(result.state, 'ready_for_independent_review');
  assert.equal(result.findings[0].value, original);
  assert.equal(result.findings[0].deliveredSha256, currentRead.deliveredSha256);
  assert.equal(result.findings[0].workId, current.workId);
  const altered = { ...currentRead, fields: { 'published-value': original.slice(0, -1) } };
  assert.equal(verifyResearchTrial(saved, current, [currentGrant], [altered]).results[0].status, 'invalid_receipt');
});

test('keep source exponent spellings and withhold malformed or coerced decimals', () => {
  const grant = receiverGrant(decimalIntent, decimalLead);
  const { workflow } = draftResearchSkill(decimalIntent, [decimalLead], [grant]);
  const trial = (value) => verifyResearchTrial(workflow, decimalIntent, [grant], [
    fixtureRead(decimalIntent, grant, { 'published-value': value }),
  ]);
  for (const exact of ['-0', '0.00', '-0.00001E+12', '5e-009', '602214076000000000000000']) {
    assert.equal(trial(exact).findings[0].value, exact);
  }
  for (const invalid of [null, 58.25, 'Infinity', 'NaN', '1,200', '+1', '01', '.1', '1.', '1e+',
    '1.0\n', ' 1', '1 ', '１２', '1'.repeat(129)]) {
    const result = trial(invalid);
    assert.equal(result.results[0].status, 'invalid_receipt');
    assert.deepEqual(result.missingFields, [decimalField.id]);
    assert.equal(result.findings.length, 0);
  }
});
