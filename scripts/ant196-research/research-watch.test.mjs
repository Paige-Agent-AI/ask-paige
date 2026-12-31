import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { marketRevision as rawMarketRevision, procurementRun } from './fixtures.mjs';
import { addMarketComparisonContext, comparisonContexts, marketRevision, marketRun } from './research-watch-fixtures.mjs';
import { buildResearchWatchReview as reviewWatch } from './research-outcome.mjs';

const segment = 'regional-accessibility-services/';
const price = segment + 'offer-price';
const date = segment + 'demand-index';
const suppliers = segment + 'supplier-count';
const hash = value => createHash('sha256').update(value, 'utf8').digest('hex');
const buildResearchWatchReview = input => reviewWatch({ comparisonContexts, ...input });
const occurrence = (run, kind = 'manual', hour = 16) => ({
  id: run.turnId + '-occurrence', kind, workId: run.workId, turnId: run.turnId,
  completedAtMs: Date.parse(run.asOf + 'T' + hour + ':00:00Z'),
});

function first(run = marketRun) {
  const trigger = occurrence(run);
  return { outcome: buildResearchWatchReview({ run, occurrence: trigger }).outcome,
    completedAtMs: trigger.completedAtMs };
}

function turn(run, id) {
  const next = structuredClone(run);
  next.turnId = id;
  for (const { receipt } of next.reads) receipt.turn_id = id;
  return next;
}

function readSelection(run, previous, accessFor) {
  const selections = run.reads.map(({ sourceId, receipt }, index) => {
    const source = run.sources.find(candidate => candidate.id === sourceId);
    const access = accessFor[sourceId] ?? 'eligible';
    receipt.turn_id = 'original-' + index;
    return { sourceId, access, url: source.url, workId: run.workId,
      acquisitionTurnId: receipt.turn_id, receiptSha256: hash(JSON.stringify(receipt)) };
  });
  return { workId: run.workId, turnId: run.turnId, consumedAtMs: occurrence(run).completedAtMs,
    previousArtifactDigest: previous.digest, selections };
}

test('a manual baseline reports evidence gaps without notifying on initial values', () => {
  const initial = buildResearchWatchReview({ run: marketRun, occurrence: occurrence(marketRun) });
  assert.equal(initial.review.proposedBaseline, 'retain_accepted_baseline');
  assert.deepEqual(initial.review.notificationCandidates, []);
  assert.deepEqual(initial.review.refresh.map(({ field, reason }) => [field, reason]), [
    [suppliers, 'conflict'], [date, 'stale'],
  ]);
  assert.match(initial.brief, /Evidence to refresh/);
  assert.doesNotMatch(initial.brief, /\$29\.00/);
});

test('a scheduled occurrence reports material market changes and a reasoned freshness date', () => {
  const baseline = first();
  const result = buildResearchWatchReview({ run: marketRevision, baseline,
    occurrence: occurrence(marketRevision, 'schedule'), reportNew: true });
  const { review, brief } = result;
  assert.equal(review.occurrence.kind, 'schedule');
  assert.equal(review.proposedBaseline, 'complete_for_tracked_fields');
  assert.equal(review.noMaterialChange, 2);
  assert.equal(review.nextEvidenceReviewOn, '2027-01-27');
  assert.deepEqual(review.refresh, []);
  assert.deepEqual(review.notificationCandidates.map(({ field, kind }) => [field, kind]), [
    [suppliers, 'newly_verified'], [date, 'newly_verified'], [price, 'verified_change'],
  ]);
  const changed = review.notificationCandidates[2];
  assert.equal(changed.previousValue, 2900);
  assert.equal(changed.currentValue, 3200);
  assert.equal(changed.type, 'usd_cents');
  assert.deepEqual(changed.comparisonContext, {
    basis: 'Standard plan before tax', period: 'Current like-for-like snapshot',
    geography: 'Synthetic district', unit: 'USD per month',
  });
  assert.equal(changed.evidence[0].consumingTurnId, marketRevision.turnId);
  assert.equal(changed.previousEvidence[0].consumingTurnId, marketRun.turnId);
  assert.notEqual(changed.previousEvidence[0].readSha256, changed.evidence[0].readSha256);
  assert.match(brief, /\$29\.00 → \$32\.00/);
});

test('delivery IDs suppress a repeated finding, while receipt-only changes stay quiet', () => {
  const baseline = first();
  const result = buildResearchWatchReview({ run: marketRevision, baseline, trackedFields: [price],
    occurrence: occurrence(marketRevision, 'schedule') });
  const [previousFinding] = result.review.notificationCandidates;
  assert.ok(previousFinding.id);
  const retry = turn(marketRevision, 'market-retry');
  const repeated = buildResearchWatchReview({ run: retry, baseline,
    reviewedThroughMs: result.review.occurrence.completedAtMs, trackedFields: [price],
    occurrence: occurrence(retry, 'event', 17), deliveredFindingIds: [previousFinding.id] });
  assert.deepEqual(repeated.review.notificationCandidates, []);
  assert.deepEqual(repeated.review.suppressedFindingIds, [previousFinding.id]);
  const nextBaseline = { outcome: result.outcome, completedAtMs: result.review.occurrence.completedAtMs };
  // Metadata changes in the delivered read while the quoted offer stays exact.
  const competitor = retry.reads.find(item => item.sourceId === 'competitor-catalog');
  const details = JSON.parse(competitor.receipt.details);
  details.text += '\nUpdated visual formatting outside the monitored field.';
  details.text_sha256 = hash(details.text);
  details.bytes = Buffer.byteLength(details.text);
  details.characters = [...details.text].length;
  details.source_coverage.body_bytes_observed = details.bytes;
  details.source_coverage.body_bytes_total = details.bytes;
  competitor.receipt.details = JSON.stringify(details);
  const unchanged = buildResearchWatchReview({ run: retry, baseline: nextBaseline, trackedFields: [price],
    occurrence: occurrence(retry, 'event', 17) });
  assert.deepEqual(unchanged.review.notificationCandidates, []);
  assert.equal(unchanged.review.noMaterialChange, 1);
  assert.notEqual(unchanged.outcome.digest, result.outcome.digest);
});

const priceMinimum = minimum => [{ field: price, unit: 'USD per month', minimum }];

function pricedRevision(textPrice, id) {
  const run = turn(marketRevision, id);
  const competitor = run.reads.find(entry => entry.sourceId === 'competitor-catalog');
  const details = JSON.parse(competitor.receipt.details);
  details.text = details.text.replace('monthly price: 32.00', 'monthly price: ' + textPrice);
  details.text_sha256 = hash(details.text);
  details.bytes = Buffer.byteLength(details.text);
  details.characters = [...details.text].length;
  details.source_coverage.body_bytes_observed = details.bytes;
  details.source_coverage.body_bytes_total = details.bytes;
  competitor.receipt.details = JSON.stringify(details);
  const observation = run.observations.find(entry => entry.field === 'offer-price');
  observation.quote = observation.quote.replace('monthly price: 32.00', 'monthly price: ' + textPrice);
  return run;
}

test('customer minimum is inclusive and uses exact like-for-like cents in either direction', () => {
  const baseline = first();
  for (const [amount, value, candidate] of [
    ['31.99', 3199, false], ['32.00', 3200, true], ['32.01', 3201, true],
    ['26.00', 2600, true], ['0.00', 0, true],
  ]) {
    const run = pricedRevision(amount, 'threshold-' + value);
    const args = { run, baseline, trackedFields: [price], occurrence: occurrence(run, 'schedule') };
    const ordinary = buildResearchWatchReview(args);
    const threshold = buildResearchWatchReview({ ...args, minimumChanges: priceMinimum(300) });
    assert.equal(threshold.outcome.digest, ordinary.outcome.digest);
    assert.equal(threshold.review.proposedBaseline, ordinary.review.proposedBaseline);
    assert.equal(threshold.review.noMaterialChange, 0);
    assert.equal(threshold.review.notificationCandidates.length, Number(candidate));
    assert.equal(threshold.review.changesBelowMinimum.length, Number(!candidate));
    const [finding] = candidate ? threshold.review.notificationCandidates : threshold.review.changesBelowMinimum;
    assert.equal(finding.id, ordinary.review.notificationCandidates[0].id);
    assert.equal(finding.previousValue, 2900);
    assert.equal(finding.currentValue, value);
    assert.equal(finding.comparisonContext.unit, 'USD per month');
    assert.ok(finding.evidence[0].readSha256 && finding.previousEvidence[0].readSha256);
    if (!candidate) assert.match(threshold.brief, /Verified changes below your minimum[\s\S]*\$29\.00 → \$31\.99 · Minimum change \$3\.00/);
  }
});

test('minimum preferences preserve earlier delivery receipts and unresolved evidence', () => {
  const baseline = first();
  const run = turn(marketRevision, 'threshold-retry');
  const args = { run, baseline, trackedFields: [price], occurrence: occurrence(run, 'event') };
  const [finding] = buildResearchWatchReview(args).review.notificationCandidates;
  const retry = buildResearchWatchReview({ ...args, minimumChanges: priceMinimum(400),
    deliveredFindingIds: [finding.id] }).review;
  assert.deepEqual(retry.previouslyDelivered, [{ id: finding.id, field: price }]);
  assert.deepEqual(retry.changesBelowMinimum, []);
  assert.deepEqual(retry.notificationCandidates, []);

  const receiving = readSelection(run, baseline.outcome, { 'competitor-catalog': 'unavailable' });
  const unresolved = buildResearchWatchReview({ ...args, receiving, minimumChanges: priceMinimum(300) }).review;
  assert.deepEqual(unresolved.refresh, [{ field: price, reason: 'unavailable', qualifiedAlternatives: [] }]);
  assert.deepEqual(unresolved.changesBelowMinimum, []);
  assert.equal(unresolved.proposedBaseline, 'retain_accepted_baseline');
});

test('minimums require exact positive values, one tracked field and verified matching units', () => {
  const baseline = first();
  const args = { run: marketRevision, baseline, trackedFields: [price],
    occurrence: occurrence(marketRevision, 'schedule') };
  for (const minimumChanges of [priceMinimum(0), priceMinimum(1.2),
    priceMinimum(Number.MAX_SAFE_INTEGER + 1), [{ ...priceMinimum(300)[0], field: suppliers }]]) {
    assert.throws(() => buildResearchWatchReview({ ...args, minimumChanges }), /positive exact minimum/);
  }
  assert.throws(() => buildResearchWatchReview({ ...args, minimumChanges: [...priceMinimum(300), ...priceMinimum(300)] }),
    /Duplicate minimum/);
  const minimumChanges = [{ ...priceMinimum(300)[0], unit: 'USD per year' }];
  assert.throws(() => buildResearchWatchReview({ ...args, minimumChanges }), /match the verified comparison unit/);
  assert.throws(() => buildResearchWatchReview({ ...args, run: marketRun, baseline: null, minimumChanges,
    occurrence: occurrence(marketRun) }), /match the verified comparison unit/);
});

test('revoked and unavailable observations do not become deletions or disclose earlier values', () => {
  const baseline = first();
  for (const access of ['revoked', 'unavailable', 'expired']) {
    const run = turn(marketRevision, 'market-' + access);
    const receiving = readSelection(run, baseline.outcome, { 'competitor-catalog': access });
    const result = buildResearchWatchReview({ run, baseline, receiving,
      occurrence: occurrence(run, 'event'), trackedFields: [price] });
    assert.deepEqual(result.review.notificationCandidates, []);
    assert.deepEqual(result.review.refresh, [{ field: price, reason: access, qualifiedAlternatives: [] }]);
    assert.equal(result.review.proposedBaseline, 'retain_accepted_baseline');
    assert.equal(result.review.nextEvidenceReviewOn, null);
    assert.doesNotMatch(result.brief, /\$29\.00|\$32\.00|competitor-catalog\.example/);
  }
});

test('the same field with a different source basis needs evidence before comparison', () => {
  const baseline = first();
  const run = turn(marketRevision, 'market-new-source');
  const replacement = 'https://another-catalog.example.org';
  run.sources.find(source => source.id === 'competitor-catalog').url = replacement;
  const competitor = run.reads.find(item => item.sourceId === 'competitor-catalog');
  const body = JSON.parse(competitor.receipt.details);
  body.url = replacement;
  competitor.receipt.details = JSON.stringify(body);
  const result = buildResearchWatchReview({ run, baseline,
    occurrence: occurrence(run, 'event'), trackedFields: [price] });
  assert.deepEqual(result.review.notificationCandidates, []);
  assert.equal(result.review.refresh[0].reason, 'comparison_requires_evidence');
  assert.doesNotMatch(result.brief, /\$29\.00/);
});

test('a contextual metric needs verified like-for-like scope and a newer original version', () => {
  const baseline = first();
  const changedGeo = turn(addMarketComparisonContext(rawMarketRevision, {
    priceGeography: 'A different synthetic district',
  }), 'market-different-geography');
  const olderRead = turn(marketRevision, 'market-older-read');
  const { receipt } = olderRead.reads.find(item => item.sourceId === 'competitor-catalog');
  receipt.timestamp = Date.parse('2026-12-09T15:00:00Z');
  olderRead.sources.find(source => source.id === 'competitor-catalog').publishedOn = '2026-12-08';
  const detail = JSON.parse(receipt.details);
  detail.retrieved_at_ms = receipt.timestamp - 1;
  receipt.details = JSON.stringify(detail);
  for (const [run, contexts] of [[changedGeo, comparisonContexts], [olderRead, comparisonContexts], [marketRevision, []]]) {
    const result = buildResearchWatchReview({ run, baseline, trackedFields: [price],
      occurrence: occurrence(run, 'event'), comparisonContexts: contexts });
    assert.equal(result.outcome.records[0].fields.find(field => field.key === 'offer-price').status, 'verified');
    assert.deepEqual(result.review.notificationCandidates, []);
    assert.deepEqual(result.review.refresh, [{
      field: price, reason: 'comparison_requires_evidence', qualifiedAlternatives: [],
    }]);
    assert.doesNotMatch(result.brief, /\$29\.00|\$32\.00/);
  }
});

test('wrong Work, unadmitted baselines, out-of-order occurrences and future receipts fail closed', () => {
  const baseline = first();
  assert.throws(() => buildResearchWatchReview({ run: procurementRun, baseline,
    occurrence: occurrence(procurementRun) }), /out of scope/);
  const run = turn(marketRevision, 'market-unadmitted');
  const receiving = readSelection(run, baseline.outcome, {});
  receiving.previousArtifactDigest = 'a'.repeat(64);
  assert.throws(() => buildResearchWatchReview({ run, baseline, receiving,
    occurrence: occurrence(run) }), /existing Work revision/);
  assert.throws(() => buildResearchWatchReview({ run, baseline, occurrence: occurrence(run),
    reviewedThroughMs: occurrence(run).completedAtMs }), /latest reviewed occurrence/);
  assert.throws(() => buildResearchWatchReview({ run: marketRun, baseline: first(marketRevision),
    occurrence: occurrence(marketRun) }), /latest reviewed occurrence/);
  assert.throws(() => buildResearchWatchReview({ run, baseline,
    occurrence: occurrence(run, 'manual', 14) }), /source receipt arrived after/);

  for (const stamp of [
    { ...occurrence(run), workId: 'unrelated-work' },
    { ...occurrence(run), turnId: 'unrelated-turn' },
    { ...occurrence(run), completedAtMs: Date.parse('2027-01-01T12:00:00Z') },
  ]) {
    assert.throws(() => buildResearchWatchReview({ run, baseline, occurrence: stamp }),
      /committed Work occurrence/);
  }
  receiving.previousArtifactDigest = baseline.outcome.digest;
  receiving.consumedAtMs += 1;
  assert.throws(() => buildResearchWatchReview({ run, baseline, receiving,
    occurrence: occurrence(run) }), /committed Work occurrence/);
});

test('authorized receipt selection keeps both acquisition and consuming identities', () => {
  const baseline = first();
  const run = turn(marketRevision, 'market-reopen');
  const receiving = readSelection(run, baseline.outcome, {});
  const result = buildResearchWatchReview({ run, baseline, receiving,
    occurrence: occurrence(run, 'event'), trackedFields: [price] });
  const [entry] = result.review.notificationCandidates[0].evidence;
  const selection = receiving.selections.find(item => item.sourceId === 'competitor-catalog');
  assert.equal(entry.consumingTurnId, run.turnId);
  assert.equal(entry.acquisitionTurnId, selection.acquisitionTurnId);
  assert.equal(entry.lineage.receiptSha256, selection.receiptSha256);
  assert.equal(entry.lineage.workId, run.workId);
});

test('dropping a previously tracked field is unresolved and keeps the accepted baseline', () => {
  const baseline = first();
  const run = turn(marketRevision, 'market-unobserved-price');
  run.records[0].fields = run.records[0].fields.filter(field => field.key !== 'offer-price');
  for (const source of run.sources) source.supports = source.supports.filter(item => item.field !== 'offer-price');
  run.observations = run.observations.filter(item => item.field !== 'offer-price');
  const result = buildResearchWatchReview({ run, baseline, occurrence: occurrence(run) });
  assert.equal(result.review.trackedFieldCount, 5);
  assert.equal(result.review.proposedBaseline, 'retain_accepted_baseline');
  assert.deepEqual(result.review.refresh, [{ field: price, reason: 'unobserved', qualifiedAlternatives: [] }]);
  assert.doesNotMatch(result.brief, /\$29\.00|\$32\.00/);
});

test('an authorized procurement event can recheck a changed submission deadline', () => {
  const baseline = first(procurementRun);
  const run = turn(procurementRun, 'procurement-addendum');
  const accepted = 'Submission deadline: 2027-02-01';
  const fieldKey = 'document-accessibility-procurement/deadline';
  const observation = run.observations.find(entry => entry.recordId === 'document-accessibility-procurement' &&
    entry.field === 'deadline');
  const read = run.reads.find(entry => entry.sourceId === observation.sourceId);
  const detail = JSON.parse(read.receipt.details);
  read.receipt.timestamp += 3_600_000;
  detail.retrieved_at_ms = read.receipt.timestamp - 1;
  run.sources.find(source => source.id === observation.sourceId).publishedOn = '2026-12-30';
  detail.text = detail.text.replace(observation.quote, accepted);
  detail.text_sha256 = hash(detail.text);
  observation.quote = accepted;
  read.receipt.details = JSON.stringify(detail);
  const result = buildResearchWatchReview({ run, baseline, occurrence: occurrence(run, 'event', 17),
    trackedFields: [fieldKey, 'document-accessibility-procurement/site-visit'] });
  assert.equal(result.review.notificationCandidates[0].previousValue, '2027-01-22');
  assert.equal(result.review.notificationCandidates[0].currentValue, '2027-02-01');
  assert.deepEqual(result.review.refresh.map(({ field, reason }) => [field, reason]), [
    ['document-accessibility-procurement/site-visit', 'partial'],
  ]);
  assert.equal(result.review.proposedBaseline, 'retain_accepted_baseline');
  assert.match(result.brief, /2027-01-22 → 2027-02-01/);
});
