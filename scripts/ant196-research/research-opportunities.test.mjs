import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { researchAnalysisInput } from './research-outcome.mjs';
import { opportunityFixture } from './research-opportunity-fixtures.mjs';
import { opportunityResearchInput, prepareOpportunityReview, verifyOpportunityModelBody } from './research-opportunities.mjs';

const sha = value => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
const row = (result, id) => result.decision.rows.find(row => row.id === id);

function capture(result) {
  const model = 'fixture';
  const messages = [
    { role: 'system', content: 'Use verified evidence and preserve unknowns.' },
    { role: 'user', content: JSON.stringify(opportunityResearchInput(result)) },
    { role: 'user', content: JSON.stringify(result.decision) },
  ];
  const admission = {
    workId: result.decision.workId, turnId: result.decision.turnId, evidenceDigest: result.decision.evidenceDigest,
    decisionDigest: result.decision.digest, model, capacityBytes: 1_000_000, messagesSha256: sha(messages),
  };
  return { model, messages, admission };
}

test('ordered objective priorities change the shortlist without treating unknown or incompatible amounts as value', () => {
  const { watch, objective } = opportunityFixture();
  const urgent = prepareOpportunityReview(watch, objective);
  assert.deepEqual(urgent.decision.rows.filter(row => row.rank).map(row => row.id), [
    'rapid-access', 'regional-access', 'programme-envelope',
  ]);
  const byValue = prepareOpportunityReview(watch, { ...objective, priority: ['value', 'urgency', 'relevance'] });
  assert.deepEqual(byValue.decision.rows.filter(row => row.rank).map(row => row.id), [
    'regional-access', 'rapid-access', 'programme-envelope',
  ]);
  assert.equal(byValue.decision.evidenceDigest, urgent.decision.evidenceDigest);
  assert.notEqual(byValue.decision.digest, urgent.decision.digest);
  assert.equal(row(byValue, 'programme-envelope').value.state, 'different_basis');
  assert.equal(row(byValue, 'programme-envelope').value.comparableValue, null);
  assert.equal(row(byValue, 'programme-envelope').value.proof.value, 25000000);
  assert.doesNotMatch(byValue.brief, /\$250000\.00/);
});

test('same-day, incomplete, out-of-scope and closed notices stay outside ranked action candidates', () => {
  const { watch, objective } = opportunityFixture();
  const result = prepareOpportunityReview(watch, objective);
  const sameDay = row(result, 'today-access');
  assert.equal(sameDay.state, 'verify_first');
  assert.equal(sameDay.rank, null);
  assert.equal(sameDay.deadline.state, 'same_day_confirmation');
  assert.deepEqual(sameDay.proposedAssignment.fields.map(item => item.key), ['deadline']);
  assert.match(result.brief, /Verify the exact local cutoff today/);
  const partial = row(result, 'document-accessibility-procurement');
  assert.equal(partial.state, 'verify_first');
  assert.equal(partial.proposedAssignment.fields.find(field => field.key === 'site-visit').state, 'partial');
  assert.equal(row(result, 'private-access').state, 'outside_objective');
  assert.equal(row(result, 'archived-access').state, 'closed');
  assert.equal(row(result, 'archived-access').proposedAssignment, null);
});

test('recorded delivery and earlier evidence are not new notifications on a repeated review', () => {
  const first = opportunityFixture();
  const initial = prepareOpportunityReview(first.watch, first.objective);
  const delivered = initial.decision.rows.flatMap(row => row.currentFindings.map(finding => finding.id));
  assert.ok(delivered.length > 0);
  const repeat = opportunityFixture('opportunity-repeat');
  repeat.watch.deliveredFindingIds = delivered;
  repeat.watch.reviewedThroughMs = first.watch.occurrence.completedAtMs;
  repeat.watch.occurrence.completedAtMs += 3_600_000;
  const repeated = prepareOpportunityReview(repeat.watch, repeat.objective);
  assert.equal(repeated.decision.rows.flatMap(row => row.currentFindings).length, 0);
  assert.equal(repeated.decision.rows.flatMap(row => row.previousDeliveries).length, delivered.length);
  assert.ok(row(repeated, 'document-accessibility-procurement').unresolved.some(item => item.reason === 'partial'));
});

test('Work-owned delivery references remain visible after a baseline advances without replaying findings', () => {
  const first = opportunityFixture();
  const initial = prepareOpportunityReview(first.watch, first.objective);
  const deliveredAtMs = first.watch.occurrence.completedAtMs;
  const history = row(initial, 'rapid-access').currentFindings.map(({ id, field }, index) => ({
    workId: first.watch.run.workId, findingId: id, field, deliveredAtMs, receiptId: 'delivery-' + index,
  }));
  assert.ok(history.length > 0);
  const reopened = opportunityFixture('opportunity-reopened');
  reopened.watch.baseline = { outcome: initial.outcome, completedAtMs: deliveredAtMs };
  reopened.watch.occurrence.completedAtMs += 3_600_000;
  const result = prepareOpportunityReview(reopened.watch, reopened.objective, history);
  const later = row(result, 'rapid-access');
  assert.deepEqual(later.currentFindings, []);
  assert.deepEqual(later.previousDeliveries.map(({ receiptId }) => receiptId), history.map(item => item.receiptId));
  assert.equal(later.previousDeliveries[0].deliveredAtMs, deliveredAtMs);
  assert.throws(() => prepareOpportunityReview(reopened.watch, reopened.objective,
    [{ ...history[0], workId: 'other-work' }]), /prior delivery receipt does not match/);
  assert.throws(() => prepareOpportunityReview(reopened.watch, reopened.objective,
    [{ ...history[0], deliveredAtMs: reopened.watch.occurrence.completedAtMs + 1 }]), /prior delivery receipt does not match/);
  assert.throws(() => prepareOpportunityReview(reopened.watch, reopened.objective,
    [history[0], history[0]]), /prior delivery receipt does not match/);
});

test('written brief and typed worksheet use exact verified figures, source versions and blank unknowns', () => {
  const { watch, objective } = opportunityFixture();
  const result = prepareOpportunityReview(watch, objective);
  const [heading, ...rows] = result.worksheets.priorities;
  const rapid = rows.find(values => values[1] === 'Synthetic rapid access grant');
  assert.equal(rapid[heading.indexOf('Comparable value (stored)')], 3000099);
  assert.equal(rapid[heading.indexOf('Stored units')], 'USD cents');
  assert.equal(rapid[heading.indexOf('Comparable value (display)')], '$30000.99');
  assert.match(result.brief, /\$30000\.99/);
  const incompatible = rows.find(values => values[1] === 'Synthetic programme umbrella');
  assert.equal(incompatible[heading.indexOf('Comparable value (stored)')], null);
  const evidence = result.worksheets.evidence.find(values =>
    values[0] === 'Synthetic rapid access grant' && values[1] === 'Published amount');
  assert.match(evidence[result.worksheets.evidence[0].indexOf('Original read SHA-256')], /^[a-f0-9]{64}$/);
  assert.match(result.brief, /rapid-access\.example\.org/);
  assert.doesNotMatch(result.brief, /No application may be submitted from this fixture/);
});

test('publisher EUR cannot become typed USD cents even if the objective also specifies EUR', () => {
  const { watch, objective } = opportunityFixture();
  const observed = watch.run.observations.find(item => item.recordId === 'rapid-access' && item.field === 'units');
  const read = watch.run.reads.find(item => item.sourceId === observed.sourceId);
  const detail = JSON.parse(read.receipt.details);
  detail.text = detail.text.replace(observed.quote, 'Amount units: EUR');
  detail.text_sha256 = createHash('sha256').update(detail.text, 'utf8').digest('hex');
  read.receipt.details = JSON.stringify(detail);
  observed.quote = 'Amount units: EUR';
  objective.value.unit.equals = 'EUR';
  objective.priority = ['value', 'urgency'];
  objective.requirements.push({ field: 'award', anyOf: ['30000.99'] });
  objective.preferences.push({ field: 'award', anyOf: ['30000.99'] });
  const result = prepareOpportunityReview(watch, objective);
  const rapid = row(result, 'rapid-access');
  assert.equal(rapid.value.state, 'incompatible_units');
  assert.equal(rapid.value.comparableValue, null);
  assert.equal(rapid.value.proof.value, null);
  assert.equal(rapid.value.proof.evidence[0].exactExcerpt, 'Published amount: 30000.99');
  assert.equal(rapid.value.context.unit.value, 'EUR');
  assert.equal(rapid.requirements.find(rule => rule.proof.key === 'award').proof.value, null);
  assert.equal(rapid.preferences.find(rule => rule.proof.key === 'award').proof.value, null);
  assert.ok(!rapid.currentFindings.some(finding => finding.field === 'rapid-access/award'));
  assert.equal(rapid.unresolved.find(item => item.field === 'rapid-access/award').reason, 'comparison_requires_evidence');
  assert.doesNotMatch(result.brief, /\$30000\.99/);
  const [heading, ...rows] = result.worksheets.priorities;
  const sheetRow = rows.find(values => values[1] === rapid.title);
  assert.equal(sheetRow[heading.indexOf('Stored units')], null);
  assert.equal(sheetRow[heading.indexOf('Comparable value (display)')], null);
  const opposite = opportunityResearchInput(result).subjects.find(subject => subject.id === rapid.id).fields
    .find(field => field.key === 'award');
  assert.equal(opposite.verifiedValue, null);
  assert.equal(opposite.observations[0].value, null);
  assert.equal(opposite.status, 'incompatible_units');
  assert.equal(opposite.observations[0].exactExcerpt, 'Published amount: 30000.99');
  const { model, messages, admission } = capture(result);
  assert.equal(verifyOpportunityModelBody(result, JSON.stringify({ model, messages }), admission).decisionDigest,
    result.decision.digest);
  const unsupported = { role: 'user', content: JSON.stringify(researchAnalysisInput(result.outcome), null, 2) };
  for (const modified of [[messages[0], unsupported, messages[2]], [...messages, unsupported]]) {
    assert.throws(() => verifyOpportunityModelBody(result, JSON.stringify({ model, messages: modified }),
      { ...admission, messagesSha256: sha(modified) }), /selected research data message/);
  }
});

test('a verified field of the wrong type keeps the objective prerequisite unresolved', () => {
  const { watch, objective } = opportunityFixture();
  objective.requirements = [{ field: 'award', anyOf: ['30000.99'] }];
  objective.deadline.field = 'theme';
  const result = prepareOpportunityReview(watch, objective);
  const rapid = row(result, 'rapid-access');
  assert.equal(rapid.state, 'verify_first');
  assert.equal(rapid.rank, null);
  assert.deepEqual(rapid.proposedAssignment.fields.map(({ key, state }) => [key, state]), [
    ['award', 'incompatible_type'], ['theme', 'incompatible_type'],
  ]);
  assert.match(result.brief, /Closing date · Incompatible evidence type/);
  assert.doesNotMatch(result.brief, /Closing date · Digital accessibility/);
  const [header, ...rows] = result.worksheets.priorities;
  assert.equal(rows.find(cells => cells[1] === rapid.title)[header.indexOf('Closing date')], null);
  const [evidenceHead, ...evidenceRows] = result.worksheets.evidence;
  const original = evidenceRows.find(cells => cells[0] === rapid.title && cells[1] === 'Project theme');
  assert.equal(original[evidenceHead.indexOf('Verified value')], null);
  assert.equal(original[evidenceHead.indexOf('Exact source excerpt')], 'Project theme: Digital accessibility');
});

test('captured model body requires the exact approved opportunity view and original research input', () => {
  const { watch, objective } = opportunityFixture();
  const result = prepareOpportunityReview(watch, objective);
  const { model, messages, admission } = capture(result);
  const payload = JSON.stringify({ model, messages });
  assert.equal(verifyOpportunityModelBody(result, payload, admission).decisionDigest, result.decision.digest);
  const research = JSON.parse(messages[1].content);
  assert.equal(research.subjects.find(subject => subject.id === 'rapid-access').fields.find(
    field => field.key === 'award').observations[0].exactExcerpt, 'Published amount: 30000.99');
  for (const modified of [
    messages.slice(0, 2),
    [...messages, messages[2]],
    [...messages, { role: 'system', content: JSON.stringify(result.decision, null, 2) }],
    [...messages.slice(0, 2), { ...messages[2], role: 'system' }],
    [messages[0], messages[2]],
  ]) {
    assert.throws(() => verifyOpportunityModelBody(result, JSON.stringify({ model, messages: modified }),
      { ...admission, messagesSha256: sha(modified) }), /selected research|admitted decision/);
  }
  const changed = structuredClone(result);
  changed.decision.rows[0].rank = 99;
  assert.throws(() => verifyOpportunityModelBody(changed, payload, admission), /does not match/);
  assert.throws(() => verifyOpportunityModelBody(result, payload,
    { ...admission, capacityBytes: Buffer.byteLength(payload) - 1 }), /route capacity/);
});

test('another Work, duplicate priorities, and ranking without a declared basis fail closed', () => {
  const { watch, objective } = opportunityFixture();
  for (const invalid of [
    { ...objective, workId: 'another-work' },
    { ...objective, turnId: 'another-turn' },
    { ...objective, priority: ['urgency', 'urgency'] },
    { ...objective, value: null },
    { ...objective, value: { ...objective.value, basis: { field: 'units', equals: 'USD' } } },
  ]) assert.throws(() => prepareOpportunityReview(watch, invalid), /Work|objective preference|verified basis/);
});
