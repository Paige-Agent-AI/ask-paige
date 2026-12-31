import assert from 'node:assert/strict';
import test from 'node:test';
import { buildResearchOutcome, researchAnalysisInput } from './research-outcome.mjs';
import { marketRevision } from './fixtures.mjs';
import { digest, modelReadFixture } from './research-model-read-fixture.mjs';
import { prepareResearchWordReport, verifyResearchWordReport } from './research-word-report.mjs';

function modelBody(outcome, model, withheldValues = []) {
  const messages = [{ role: 'user', content: JSON.stringify(researchAnalysisInput(outcome, withheldValues)) }];
  const admission = { workId: outcome.workId, turnId: outcome.turnId, model,
    evidenceDigest: outcome.digest, messagesSha256: digest(messages), capacityBytes: 240_000 };
  return { body: JSON.stringify({ model, messages }), admission };
}

function replay(fixture, previous = null, withheldValues = []) {
  const { run, receiving } = fixture;
  if (previous) {
    run.turnId += '-reopened';
    receiving.turnId = run.turnId;
    receiving.consumedAtMs += 1;
    receiving.previousArtifactDigest = previous.digest;
  }
  const outcome = buildResearchOutcome(run, previous, receiving);
  const { body, admission } = modelBody(outcome, previous ? 'review-model' : 'first-model', withheldValues);
  const options = { withheldValues, previousEvidenceDigest: previous?.digest ?? null };
  const report = prepareResearchWordReport(outcome, body, admission, options);
  return { outcome, body, admission, options, report };
}

test('original and resumed reports carry the selected values, publication dates and exact citations', () => {
  const original = replay(modelReadFixture());
  const next = replay(modelReadFixture(4), structuredClone(original.outcome));
  const { report } = next;
  assert.match(original.report.markdown, /Listed providers · 21 \[src-/);
  assert.match(original.report.markdown, /monthly price · No verified value/);
  assert.doesNotMatch(original.report.markdown, /USD 0\.00|USD 32\.00|Prior evidence version/);
  assert.match(report.markdown, /monthly price · USD 32\.00 \[src-/);
  assert.match(report.markdown, /Demand indicator · 44 \[src-/);
  assert.ok(report.markdown.includes('Prior evidence version · ' + original.outcome.digest));
  assert.ok(report.markdown.includes('Citation record SHA-256 · ' + report.manifestSha256));
  assert.equal(report.manifestSha256, digest(report.manifest));
  assert.equal(Object.keys(original.report.sources).length, 2);
  assert.equal(Object.keys(report.sources).length, 4);
  for (const [id, source] of Object.entries(original.report.sources)) assert.deepEqual(report.sources[id], source);
  assert.notEqual(report.manifest.modelInput.model, original.admission.model);
  const { verifiedValue, observations: [quote] } = report.manifest.subjects[0].fields.find(field => field.key === 'offer-price');
  assert.equal(verifiedValue, 3200);
  assert.equal(quote.exactExcerpt, 'Public standard-plan monthly price: 32.00');
  assert.equal(quote.endUtf16 - quote.startUtf16, quote.exactExcerpt.length);
  assert.equal(quote.lineage.acquisitionCallId, 'read-4');
  assert.equal(quote.lineage.consumingTurnId, next.outcome.turnId);
  assert.equal(report.sources[quote.citationId].sha256, quote.excerptSha256);
  assert.equal(report.sources[quote.citationId].url, quote.url);
  assert.ok(report.sources[quote.citationId].title.endsWith('published 2026-12-29'));
  assert.equal(verifyResearchWordReport(next.outcome, next.body, next.admission,
    JSON.parse(JSON.stringify(report)), next.options), report.manifestSha256);
});

test('export needs the exact fitted body and independently selected prior evidence', () => {
  const original = replay(modelReadFixture());
  const next = replay(modelReadFixture(4), original.outcome);
  assert.throws(() => prepareResearchWordReport(next.outcome, original.body, next.admission, next.options),
    /admitted research turn/);
  assert.throws(() => prepareResearchWordReport(next.outcome, next.body, next.admission),
    /prior evidence selected/);
  assert.throws(() => prepareResearchWordReport(next.outcome, next.body, next.admission,
    { previousEvidenceDigest: next.outcome.digest }), /prior evidence selected/);
});

test('reopening rejects a different valid version, tampered locators and replaced URLs', () => {
  const original = replay(modelReadFixture());
  const next = replay(modelReadFixture(4), original.outcome);
  const verify = saved => verifyResearchWordReport(next.outcome, next.body, next.admission, saved, next.options);
  assert.throws(() => verify(original.report), /selected research version/);
  const modified = structuredClone(next.report);
  const quote = modified.manifest.subjects[0].fields[0].observations[0];
  quote.startUtf16 += 1;
  modified.sources[quote.citationId].url = 'https://different.example.org/';
  modified.manifestSha256 = digest(modified.manifest);
  assert.throws(() => verify(modified), /selected research version/);
});

test('unsigned and currently revoked reads cannot be cited or recovered through another source', () => {
  const outcome = buildResearchOutcome(marketRevision);
  const { body, admission } = modelBody(outcome, 'first-model');
  assert.throws(() => prepareResearchWordReport(outcome, body, admission), /verified read selected/);
  const restricted = modelReadFixture(4);
  restricted.receiving.selections.at(-1).access = 'revoked';
  const { report } = replay(restricted);
  assert.match(report.markdown, /monthly price · Source access was revoked/);
  assert.doesNotMatch(JSON.stringify(report), /market-competitor|market-offers|competitor-catalog|USD 32\.00|32\.00/);
  assert.equal(Object.keys(report.sources).length, 3);
});

test('an unknown unit on a required field preserves the gap and changes decision readiness', () => {
  const fixture = modelReadFixture(4);
  fixture.run.records[0].fields.find(field => field.key === 'offer-price').required = true;
  const restriction = { recordId: fixture.run.records[0].id, fieldKey: 'offer-price', state: 'unknown_units' };
  const { outcome, report } = replay(fixture, null, [restriction]);
  assert.equal(outcome.records[0].status, 'ready_for_review');
  assert.equal(report.manifest.subjects[0].readiness, 'needs_evidence');
  assert.match(report.markdown, /monthly price · Units are unknown/);
  assert.doesNotMatch(report.markdown, /ready for review|USD 32\.00/);
});

test('untrusted labels and titles cannot introduce citation markers or report blocks', () => {
  const fixture = modelReadFixture();
  fixture.run.title = 'Market review [fake]\n# injected';
  fixture.run.records[0].title = '# Section [fake]';
  fixture.run.sources[0].label = 'Registry [fake] https://example.org/archive';
  const { report } = replay(fixture);
  assert.doesNotMatch(report.markdown, /\[fake\]|^# injected/m);
  assert.match(report.markdown, /^# Market review ［fake］ # injected/m);
  assert.match(Object.values(report.sources)[0].title, /^Registry ［fake］ https：\/\//);
});
