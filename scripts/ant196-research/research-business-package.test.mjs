import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { prepareResearchBusinessPackage, verifyResearchBusinessPackage } from './research-business-package.mjs';
import { prepareResearchDecisionDeck } from './research-decision-deck.mjs';
import { projectResearchDecision } from './research-decision.mjs';
import { modelReadFixture, digest } from './research-model-read-fixture.mjs';
import { opportunityResearchInput, prepareOpportunityReview } from './research-opportunities.mjs';
import { buildResearchOutcome, researchAnalysisInput } from './research-outcome.mjs';
import { addMarketComparisonContext, comparisonContexts } from './research-watch-fixtures.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function material(outcome, kind, format, version = 'initial') {
  const id = [outcome.turnId, kind, version].join('-');
  const producerTurnId = 'write-' + id;
  const artifactBytes = Buffer.from('Fixture document ' + id);
  const receiptBytes = Buffer.from('Fixture native receipt ' + id);
  return {
    pin: { kind, format, id, producerTurnId, artifactSha256: sha(artifactBytes), receiptSha256: sha(receiptBytes) },
    readback: { kind, format, id, producerTurnId, workId: outcome.workId, evidenceDigest: outcome.digest,
      access: 'eligible', verified: true, artifactBytes, receiptBytes },
  };
}

function evidence({ previous = null, qualified = false } = {}) {
  const { run: fixture, receiving } = modelReadFixture(previous || qualified ? 4 : 2);
  const run = qualified ? addMarketComparisonContext(fixture) : fixture;
  if (qualified) {
    for (const selected of receiving.selections) {
      selected.receiptSha256 = digest(run.reads.find(item => item.sourceId === selected.sourceId).receipt);
    }
  }
  if (previous) {
    run.turnId += '-revision';
    receiving.turnId = run.turnId;
    receiving.consumedAtMs += 1;
    receiving.previousArtifactDigest = previous.digest;
  }
  return { run, receiving, outcome: buildResearchOutcome(run, previous, receiving) };
}

function selection(outcome, { previousPackage = null, opportunity = null, withheldValues = [] } = {}) {
  const options = { previousEvidenceDigest: outcome.previousDigest,
    withheldValues: opportunity?.decision.withheldValues ?? withheldValues };
  const messages = [{ role: 'user',
    content: JSON.stringify(opportunity ? opportunityResearchInput(opportunity)
      : researchAnalysisInput(outcome, options.withheldValues)) }];
  if (opportunity) messages.push({ role: 'user', content: JSON.stringify(opportunity.decision) });
  const model = previousPackage ? 'eligible-revised-model' : 'initial-test-model';
  const { workId, turnId, digest: evidenceDigest } = outcome;
  const admission = { workId, turnId, model, evidenceDigest, messagesSha256: digest(messages), capacityBytes: 240_000,
    ...(opportunity && { decisionDigest: opportunity.decision.digest }) };
  const body = JSON.stringify({ model, messages });
  const report = material(outcome, 'report', 'docx');
  const workbook = material(outcome, 'workbook', 'xlsx');
  const presentation = material(outcome, 'presentation', 'pptx');
  const deck = prepareResearchDecisionDeck(outcome, body, admission, [report.pin, workbook.pin].map(pin =>
    ({ ...pin, workId, evidenceDigest, access: 'eligible' })), options);
  report.readback.manifestSha256 = deck.manifest.citedResearchSha256;
  presentation.readback.manifestSha256 = deck.manifestSha256;
  presentation.readback.slideContentSha256 = deck.slideContentSha256;
  const work = { workId, evidenceDigest, artifacts: [report.pin, workbook.pin, presentation.pin],
    previousPackageSha256: previousPackage?.scopeSha256 ?? null,
    ...(opportunity && { opportunityDecisionDigest: opportunity.decision.digest }) };
  return { outcome, body, admission, deck, work, readbacks: [presentation.readback, workbook.readback, report.readback],
    previousPackage, options, opportunity };
}

test('verify three exact same-Work readbacks and carry an independently selected predecessor into new evidence', () => {
  const first = selection(evidence().outcome);
  const original = prepareResearchBusinessPackage(first);
  const next = selection(evidence({ previous: first.outcome }).outcome, { previousPackage: original });
  const revision = prepareResearchBusinessPackage(next);

  assert.deepEqual(original.artifacts.map(file => [file.kind, file.format]), [
    ['workbook', 'xlsx'], ['report', 'docx'], ['presentation', 'pptx'],
  ]);
  assert.equal(new Set(original.artifacts.map(file => file.producerTurnId)).size, 3);
  assert.equal(original.citedResearchSha256, first.deck.manifest.citedResearchSha256);
  assert.equal(revision.citedResearchSha256, next.deck.manifest.citedResearchSha256);
  assert.equal(revision.previousEvidenceDigest, original.evidenceDigest);
  assert.equal(revision.presentation.slideContentSha256, next.deck.slideContentSha256);
  assert.deepEqual(revision.predecessor, {
    scopeSha256: original.scopeSha256, evidenceDigest: original.evidenceDigest, revision: 'new_evidence',
  });
  assert.notEqual(original.scopeSha256, revision.scopeSha256);
  assert.doesNotMatch(JSON.stringify(revision), /artifactBytes|receiptBytes|Fixture document/);
  const checked = verifyResearchBusinessPackage(next, JSON.parse(JSON.stringify(revision)));
  assert.equal(checked.checkedArtifacts, 3);
  assert.equal(checked.scopeSha256, revision.scopeSha256);
  assert.throws(() => verifyResearchBusinessPackage(next, original), /does not match the current Work/);
  assert.equal(verifyResearchBusinessPackage(first, original).scopeSha256, original.scopeSha256);
});

test('artifact-only revision keeps the evidence, changes package identity and preserves unchanged companions', () => {
  const first = selection(evidence().outcome);
  const original = prepareResearchBusinessPackage(first);
  const next = structuredClone(first);
  next.previousPackage = original;
  next.work.previousPackageSha256 = original.scopeSha256;
  assert.throws(() => prepareResearchBusinessPackage(next), /requires a newly verified artifact version/);

  next.work.artifacts[2].id += '-new-catalog-label';
  next.readbacks[0].id = next.work.artifacts[2].id;
  assert.throws(() => prepareResearchBusinessPackage(next), /requires a newly verified artifact version/);

  const { pin, readback } = material(next.outcome, 'presentation', 'pptx', 'desktop-resave');
  next.work.artifacts[2] = pin;
  next.readbacks[0] = { ...next.readbacks[0], ...readback };
  const revision = prepareResearchBusinessPackage(next);
  assert.equal(revision.evidenceDigest, original.evidenceDigest);
  assert.deepEqual(revision.predecessor, {
    scopeSha256: original.scopeSha256, evidenceDigest: original.evidenceDigest, revision: 'artifact_only',
  });
  assert.deepEqual(revision.artifacts.slice(0, 2), original.artifacts.slice(0, 2));
  assert.notEqual(revision.scopeSha256, original.scopeSha256);
  assert.notEqual(revision.artifacts.at(-1).artifactSha256, original.artifacts.at(-1).artifactSha256);
});

test('current access and independent artifact pins reject missing, swapped, unverified and tampered readbacks', () => {
  const first = selection(evidence().outcome);
  const original = prepareResearchBusinessPackage(first);
  const next = selection(evidence({ previous: first.outcome }).outcome, { previousPackage: original });
  for (const mutate of [
    candidate => { candidate.readbacks.pop(); },
    candidate => { candidate.readbacks[0] = first.readbacks[0]; },
    candidate => { candidate.readbacks[0].access = 'revoked'; },
    candidate => { candidate.readbacks[0].verified = false; },
    candidate => { candidate.readbacks[0].artifactBytes[0] ^= 1; },
    candidate => { candidate.readbacks[0].receiptBytes[0] ^= 1; },
    candidate => { candidate.readbacks[1].workId = 'foreign-work'; },
    candidate => { candidate.readbacks[1].evidenceDigest = first.outcome.digest; },
    candidate => { candidate.readbacks[2].producerTurnId = 'another-turn'; },
    candidate => { candidate.readbacks[2].format = 'xlsx'; },
  ]) {
    const candidate = structuredClone(next);
    mutate(candidate);
    assert.throws(() => prepareResearchBusinessPackage(candidate), /selected Work|verified Excel workbook/);
  }
  const candidate = structuredClone(next);
  const old = first.work.artifacts[0];
  candidate.work.artifacts[0] = old;
  candidate.readbacks[2] = { ...first.readbacks[2], evidenceDigest: next.outcome.digest,
    manifestSha256: next.deck.manifest.citedResearchSha256 };
  assert.throws(() => prepareResearchBusinessPackage(candidate), /matches|match.*research and companion versions/);
});

test('readback keeps exact Word and deck semantics and does not accept a resealed package', () => {
  const selected = selection(evidence().outcome);
  const saved = prepareResearchBusinessPackage(selected);
  for (const mutate of [
    candidate => { candidate.readbacks[2].manifestSha256 = '0'.repeat(64); },
    candidate => { candidate.readbacks[0].manifestSha256 = '0'.repeat(64); },
    candidate => { candidate.readbacks[0].slideContentSha256 = '0'.repeat(64); },
    candidate => { candidate.deck.slides[0].title = 'Altered claim'; },
  ]) {
    const candidate = structuredClone(selected);
    mutate(candidate);
    assert.throws(() => prepareResearchBusinessPackage(candidate), /different cited research|admitted research and companion/);
  }
  const { scopeSha256, ...tampered } = structuredClone(saved);
  tampered.artifacts[0].producerTurnId = 'another-turn';
  assert.throws(() => verifyResearchBusinessPackage(selected, { ...tampered, scopeSha256: digest(tampered) }),
    /does not match the current Work/);
});

test('a valid predecessor from another Work or an incorrect predecessor pin cannot authorize a revision', () => {
  const first = selection(evidence().outcome);
  const original = prepareResearchBusinessPackage(first);
  const next = selection(evidence({ previous: first.outcome }).outcome, { previousPackage: original });
  assert.throws(() => prepareResearchBusinessPackage({ ...next, previousPackage: null }), /exact previous package/);
  assert.throws(() => prepareResearchBusinessPackage({ ...next,
    work: { ...next.work, previousPackageSha256: 'a'.repeat(64) } }), /previous package does not match/);

  const { scopeSha256, ...foreign } = original;
  foreign.workId = 'foreign-work';
  const packagePin = digest(foreign);
  assert.throws(() => prepareResearchBusinessPackage({ ...next,
    previousPackage: { ...foreign, scopeSha256: packagePin },
    work: { ...next.work, previousPackageSha256: packagePin } }), /previous package does not match/);
});

test('separately checked financial projection marks an assumption and keeps the reported USD 32.00 amount', () => {
  const { outcome } = evidence({ qualified: true });
  const base = selection(outcome);
  const record = outcome.records[0].id;
  const compare = { workId: outcome.workId, turnId: outcome.turnId, evidenceDigest: outcome.digest,
    recordIds: [record], referenceId: record, metricKey: 'offer-price', basisKey: 'offer-price-basis',
    periodKey: 'offer-price-period', geographyKey: 'offer-price-geography', factor: 12 };
  const view = projectResearchDecision(outcome, compare);
  const financial = { selection: compare, serializedView: JSON.stringify(view) };
  const current = { ...base, work: { ...base.work, financialScopeSha256: view.scopeSha256 }, financial };
  const { financial: checked } = prepareResearchBusinessPackage(current);
  assert.deepEqual(checked.assumption, { multiplier: 12 });
  assert.equal(checked.rows[0].reported.value, 3200);
  assert.equal(checked.rows[0].scenario.value, 38400);

  const distorted = structuredClone(view);
  distorted.rows[0].metric.value = 38400;
  assert.throws(() => prepareResearchBusinessPackage({ ...current,
    financial: { ...financial, serializedView: JSON.stringify(distorted) } }), /selected research evidence/);
  assert.throws(() => prepareResearchBusinessPackage({ ...current, financial: null }), /exact financial comparison/);
});

test('a withheld amount stays out of the financial package while other exact calculations remain eligible', () => {
  const { outcome } = evidence({ qualified: true });
  const record = outcome.records[0].id;
  const base = selection(outcome, {
    withheldValues: [{ recordId: record, fieldKey: 'offer-price', state: 'incompatible_units' }],
  });
  const compare = { workId: outcome.workId, turnId: outcome.turnId, evidenceDigest: outcome.digest,
    recordIds: [record], referenceId: record, metricKey: 'offer-price', basisKey: 'offer-price-basis',
    periodKey: 'offer-price-period', factor: 12 };
  const selectFinance = financialSelection => {
    const view = projectResearchDecision(outcome, financialSelection);
    return { ...base, work: { ...base.work, financialScopeSha256: view.scopeSha256 },
      financial: { selection: financialSelection, serializedView: JSON.stringify(view) } };
  };
  assert.doesNotMatch(JSON.stringify(base.deck.slides), /USD 32\.00|3200/);
  assert.throws(() => prepareResearchBusinessPackage(selectFinance(compare)), /amount withheld from this Work/);
  assert.throws(() => prepareResearchBusinessPackage(selectFinance({ ...compare,
    metricKey: 'supplier-count', basisKey: 'offer-price' })), /amount withheld from this Work/);
  const { financial } = prepareResearchBusinessPackage(selectFinance({ ...compare,
    metricKey: 'supplier-count', basisKey: 'supplier-count-basis', periodKey: 'supplier-count-period' }));
  assert.equal(financial.rows[0].reported.value, 21);
  assert.equal(financial.rows[0].scenario.value, 252);
});

test('retain a scheduled opportunity decision only when its exact Work body and occurrence were admitted', () => {
  const { run, receiving } = evidence({ qualified: true });
  const occurrence = { id: 'admitted-watch-review', kind: 'schedule', workId: run.workId,
    turnId: run.turnId, completedAtMs: Date.parse(run.asOf + 'T16:00:00Z') };
  const objective = { workId: run.workId, turnId: run.turnId, id: 'lower-price',
    goal: 'Review the published competitor price.', priority: ['value'], value: {
      field: 'offer-price', type: 'usd_cents', direction: 'lower',
      basis: { field: 'offer-price-basis', equals: 'Standard plan before tax' },
      period: { field: 'offer-price-period', equals: 'Current like-for-like snapshot' },
      geography: { field: 'offer-price-geography', equals: 'Synthetic district' },
      unit: { field: 'offer-price-unit', equals: 'USD per month' },
    } };
  const opportunity = prepareOpportunityReview({ run, receiving, occurrence, comparisonContexts, reportNew: true }, objective);
  const selected = selection(opportunity.outcome, { opportunity });
  assert.deepEqual(prepareResearchBusinessPackage(selected).opportunity,
    { decisionDigest: opportunity.decision.digest, occurrence });
  const changed = structuredClone(opportunity);
  changed.decision.occurrence.id = 'another-occurrence';
  assert.throws(() => prepareResearchBusinessPackage({ ...selected, opportunity: changed }), /admitted evidence and Work/);
  assert.throws(() => prepareResearchBusinessPackage({ ...selected,
    work: { ...selected.work, opportunityDecisionDigest: 'f'.repeat(64) } }), /selected Work decision/);
});
