import assert from 'node:assert/strict';
import test from 'node:test';
import { buildResearchOutcome, researchAnalysisInput } from './research-outcome.mjs';
import { digest, modelReadFixture } from './research-model-read-fixture.mjs';
import { prepareResearchDecisionDeck, verifyResearchDecisionDeck } from './research-decision-deck.mjs';

function selection(previous = null, withheldValues = []) {
  const { run, receiving } = modelReadFixture(previous ? 4 : 2);
  if (previous) {
    run.turnId += '-reopened';
    receiving.turnId = run.turnId;
    receiving.consumedAtMs += 1;
    receiving.previousArtifactDigest = previous.digest;
  }
  const outcome = buildResearchOutcome(run, previous, receiving);
  const messages = [{ role: 'user', content: JSON.stringify(researchAnalysisInput(outcome, withheldValues)) }];
  const model = previous ? 'eligible-revision-fixture' : 'initial-fixture';
  const admission = { workId: outcome.workId, turnId: outcome.turnId, model,
    evidenceDigest: outcome.digest, messagesSha256: digest(messages), capacityBytes: 240_000 };
  const workArtifacts = ['report', 'workbook'].map(kind => ({
    id: run.turnId + '-' + kind, kind, workId: run.workId, evidenceDigest: outcome.digest, access: 'eligible',
    artifactSha256: digest([kind, 'artifact', run.turnId]), receiptSha256: digest([kind, 'receipt', run.turnId]),
  }));
  return { outcome, admission, body: JSON.stringify({ model, messages }), workArtifacts,
    options: { previousEvidenceDigest: previous?.digest ?? null, withheldValues } };
}

const prepare = selected => prepareResearchDecisionDeck(selected.outcome, selected.body, selected.admission,
  selected.workArtifacts, selected.options);
const verify = (selected, saved) => verifyResearchDecisionDeck(selected.outcome, selected.body,
  selected.admission, selected.workArtifacts, saved, selected.options);
const finding = (deck, title) => deck.slides.flatMap(slide => slide.rows).find(row => row.label === title);

test('the reopened decision slides keep missing observations, exact values and claim-level links', () => {
  const first = selection();
  const revised = selection(first.outcome);
  const original = prepare(first);
  const next = prepare(revised);
  const price = 'Public standard-plan monthly price';
  assert.deepEqual(finding(original, price), { label: price, value: 'No verified value', citations: [] });
  assert.deepEqual(finding(next, price), { label: price, value: 'USD 32.00',
    citations: [{ label: 'Fictional Competitor Public Catalog', url: 'https://competitor-catalog.example.org/' }] });
  assert.equal(finding(next, 'Listed providers').value, '21');
  assert.deepEqual(finding(next, 'Listed providers'), finding(original, 'Listed providers'));
  assert.equal(next.manifest.previousDigest, original.manifest.evidenceDigest);
  assert.equal(next.manifest.companions.length, 2);
  assert.equal(next.manifest.companions[1].artifactSha256, revised.workArtifacts[1].artifactSha256);
  assert.ok(next.slides[0].notes.includes('Prior evidence version ' + original.manifest.evidenceDigest));
  assert.ok(next.slides.at(-1).notes.includes(revised.workArtifacts[0].receiptSha256));
  assert.equal(next.manifestSha256, digest(next.manifest));
  assert.equal(next.slideContentSha256, digest(next.slides));
  assert.equal(verify(revised, JSON.parse(JSON.stringify(next))), next.manifestSha256);
  assert.equal(verify(first, original), original.manifestSha256);
});

test('companion selection checks Work, evidence version and current permission', () => {
  const first = selection();
  const revised = selection(first.outcome);
  assert.throws(() => prepare({ ...revised, workArtifacts: first.workArtifacts }), /selected Work and evidence version/);
  for (const changed of [
    { access: 'revoked' }, { workId: 'other-work' }, { receiptSha256: 'unverified' },
    { artifactSha256: 'unverified' },
  ]) {
    const candidate = { ...revised, workArtifacts: [{ ...revised.workArtifacts[0], ...changed }] };
    assert.throws(() => prepare(candidate), /selected Work and evidence version/);
  }
  assert.throws(() => prepare({ ...first, workArtifacts: [first.workArtifacts[0], first.workArtifacts[0]] }),
    /selected Work and evidence version/);
  assert.equal(prepare({ ...first, workArtifacts: [] }).manifest.companions.length, 0);
});

test('reopening rejects another valid version and resealed slide or companion changes', () => {
  const first = selection();
  const revised = selection(first.outcome);
  const next = prepare(revised);
  assert.throws(() => verify(first, next), /admitted research and companion versions/);
  const changed = structuredClone(next);
  finding(changed, 'Listed providers').value = '91';
  finding(changed, 'Listed providers').citations[0].url = 'https://other.example.org/';
  changed.slideContentSha256 = digest(changed.slides);
  assert.throws(() => verify(revised, changed), /admitted research and companion versions/);
  const swapped = { ...revised, workArtifacts: structuredClone(revised.workArtifacts) };
  swapped.workArtifacts[0].artifactSha256 = first.workArtifacts[0].artifactSha256;
  assert.throws(() => verify(swapped, next), /admitted research and companion versions/);
  assert.throws(() => prepare({ ...revised, body: first.body }), /admitted research turn/);
  assert.throws(() => prepare({ ...revised, options: {} }), /prior evidence selected/);
});

test('unknown units stay a gap on the slide and in its presenter notes', () => {
  const initial = selection();
  const withheld = [{ recordId: 'regional-accessibility-services', fieldKey: 'offer-price', state: 'unknown_units' }];
  const next = prepare(selection(initial.outcome, withheld));
  assert.deepEqual(finding(next, 'Public standard-plan monthly price'), {
    label: 'Public standard-plan monthly price', value: 'Units are unknown', citations: [],
  });
  assert.doesNotMatch(JSON.stringify(next.slides), /USD 32\.00|3200/);
});
