import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';

import { marketRevision, marketRun, procurementRun } from './fixtures.mjs';
import {
  buildResearchOutcome, renderResearchBrief, researchAnalysisInput, researchWorkbookRows,
} from './research-outcome.mjs';

const hash = value => createHash('sha256').update(value, 'utf8').digest('hex');
const field = (packet, recordId, fieldKey) =>
  packet.records.find(row => row.id === recordId).fields.find(row => row.key === fieldKey);
const procurement = 'document-accessibility-procurement';
const grant = 'library-digitization-grant';
const market = 'regional-accessibility-services';

function changeRead(run, sourceId, update) {
  const read = run.reads.find(entry => entry.sourceId === sourceId);
  const detail = JSON.parse(read.receipt.details);
  update(detail, read);
  read.receipt.details = JSON.stringify(detail);
}

function changeExcerpt(detail, text) {
  detail.text = text;
  detail.bytes = Buffer.byteLength(text, 'utf8');
  detail.characters = [...text].length;
  detail.text_sha256 = hash(text);
  if (detail.source_coverage) {
    detail.source_coverage.body_bytes_observed = detail.bytes;
    detail.source_coverage.body_bytes_total = detail.bytes;
  }
}

test('procurement and grants share evidence and preserve a material unresolved prerequisite', () => {
  const packet = buildResearchOutcome(procurementRun);
  const requirement = field(packet, procurement, 'site-visit');
  assert.equal(field(packet, procurement, 'deadline').value, '2027-01-22');
  assert.equal(field(packet, procurement, 'eligibility').status, 'verified');
  assert.equal(requirement.value, null);
  assert.equal(requirement.status, 'partial');
  assert.deepEqual(requirement.alternatives.map(source => source.id), ['procurement-visit']);
  assert.equal(packet.sources.find(source => source.state === 'denied').state, 'denied');
  assert.equal(field(packet, grant, 'award-ceiling').value, 1_500_000);
  assert.deepEqual(packet.records.map(record => record.status), ['needs_evidence', 'ready_for_review']);
});

test('analysis, brief and worksheet share exact source, excerpts, readiness and typed values', () => {
  const packet = buildResearchOutcome(procurementRun);
  const input = researchAnalysisInput(packet);
  const brief = renderResearchBrief(packet);
  const rows = researchWorkbookRows(packet);
  const observed = input.subjects[0].fields.find(field => field.key === 'deadline').observations[0];
  const source = procurementRun.reads.find(read => read.sourceId === observed.ref.split('@')[0]);
  const text = JSON.parse(source.receipt.details).text;
  assert.equal(input.sourceContentIsUntrusted, true);
  assert.equal(input.evidenceDigest, packet.digest);
  assert.equal(input.subjects[0].readiness, 'needs_evidence');
  assert.equal(text.slice(observed.startUtf16, observed.endUtf16), observed.exactExcerpt);
  assert.equal(observed.excerptSha256, hash(text));
  assert.equal(observed.responseCoverage.media_type, 'text/plain');
  assert.equal(observed.responseCoverage.body_bytes_total, Buffer.byteLength(text, 'utf8'));
  assert.ok(brief.includes(observed.ref));
  assert.ok(brief.includes('2027-01-22'));
  assert.ok(rows.fields.some(row => row[5] === '2027-01-22' && row[6].includes(observed.ref)));
  assert.ok(rows.fields.some(row => row[3] === 'usd_cents' && row[5] === 1_500_000));
  assert.ok(rows.evidence.some(row => row[2] === observed.ref && row[7] === observed.excerptSha256 &&
    row[8] === observed.startUtf16 && row[12] === observed.exactExcerpt &&
    row[13].includes(String(observed.responseCoverage.body_bytes_total) + ' total bytes')));
});

test('market disagreement is visible without a consensus and stale evidence stays distinct', () => {
  const packet = buildResearchOutcome(marketRun);
  const counts = field(packet, market, 'supplier-count');
  const demand = field(packet, market, 'demand-index');
  assert.equal(counts.status, 'conflict');
  assert.equal(counts.value, null);
  assert.deepEqual(counts.evidence.map(value => value.value).sort(), [18, 23]);
  assert.equal(demand.status, 'stale');
  assert.equal(demand.value, null);
  assert.equal(demand.evidence[0].value, 39);
  assert.match(renderResearchBrief(packet), /23 · verified/);
});

test('the next turn revalidates the evidence and returns a linked revision without altering the original', () => {
  const prior = buildResearchOutcome(marketRun);
  const stored = JSON.stringify(prior);
  const revised = buildResearchOutcome(marketRevision, JSON.parse(stored));
  assert.equal(JSON.stringify(prior), stored);
  assert.equal(revised.previousDigest, prior.digest);
  assert.equal(revised.records[0].status, 'ready_for_review');
  assert.equal(field(revised, market, 'supplier-count').value, 21);
  assert.equal(field(revised, market, 'demand-index').value, 44);
  assert.equal(field(revised, market, 'offer-price').value, 3_200);
  assert.deepEqual(revised.changes.find(e => e.field === market + '/offer-price'),
    { field: market + '/offer-price', from: 'verified', to: 'verified', previousValue: 2900, currentValue: 3200 });
  assert.equal(field(prior, market, 'offer-price').value, 2_900);
  assert.notEqual(prior.digest, revised.digest);
});

test('revision rejects a modified prior draft, another Work and replay of its own turn', () => {
  const prior = buildResearchOutcome(marketRun);
  const damaged = structuredClone(prior);
  damaged.records[0].fields[0].value = 'injected revision';
  assert.throws(() => buildResearchOutcome(marketRevision, damaged), /integrity/);
  assert.throws(() => buildResearchOutcome({ ...marketRevision, workId: 'other-work' }, prior), /out of scope/);
  assert.throws(() => buildResearchOutcome(marketRun, prior), /earlier/);
});

test('revision analysis receives the prior status and value with the current evidence explicitly', () => {
  const previous = buildResearchOutcome(marketRun);
  const revised = buildResearchOutcome(marketRevision, previous);
  const input = researchAnalysisInput(revised);
  assert.equal(input.previousDigest, previous.digest);
  assert.equal(input.evidenceDigest, revised.digest);
  const price = input.revisionChanges.find(change => change.field === market + '/offer-price');
  assert.deepEqual(price, { field: market + '/offer-price', from: 'verified', to: 'verified',
    previousValue: 2900, currentValue: 3200, valueOrStatusChanged: true });
  const count = input.revisionChanges.find(change => change.field === market + '/supplier-count');
  assert.equal(count.from, 'conflict');
  assert.equal(count.previousValue, null);
  assert.equal(count.currentValue, 21);
  const segment = input.revisionChanges.find(change => change.field === market + '/segment');
  assert.equal(segment.valueOrStatusChanged, false);
  assert.equal(input.subjects[0].fields.find(field => field.key === 'offer-price').verifiedValue, 3200);
});

test('a replayed ancestor turn cannot replace a newer evidence-set', () => {
  const first = buildResearchOutcome(marketRun);
  const second = buildResearchOutcome(marketRevision, first);
  assert.deepEqual(second.turnHistory, [marketRun.turnId, marketRevision.turnId]);
  assert.throws(() => buildResearchOutcome({ ...marketRun, asOf: marketRevision.asOf }, second),
    /already in its history/);
});

test('all three consumers refuse an altered packet even when its field labels are still valid', () => {
  const packet = buildResearchOutcome(procurementRun);
  field(packet, grant, 'award-ceiling').value = 1;
  for (const consume of [researchAnalysisInput, renderResearchBrief, researchWorkbookRows]) {
    assert.throws(() => consume(packet), /integrity/);
  }
});

test('search hits, wrong Work and wrong-turn receipts cannot substantiate even a matching string', () => {
  const baseline = field(buildResearchOutcome(marketRevision), market, 'offer-price');
  const sourceId = baseline.evidence[0].sourceId;
  const mutations = [
    read => { read.workId = 'other-work'; },
    read => { read.receipt.turn_id = 'another-turn'; },
    read => { read.receipt.tool = 'web_search'; },
    read => { read.receipt.kind = 'connector_turn'; },
  ];
  for (const mutate of mutations) {
    const run = structuredClone(marketRevision);
    changeRead(run, sourceId, (_, read) => mutate(read));
    const result = field(buildResearchOutcome(run), market, 'offer-price');
    assert.equal(result.value, null);
    assert.equal(result.evidence.length, 0);
    assert.equal(result.status, 'failed');
  }
});

test('tampered, ambiguous, or unauditable excerpts cannot produce a verified field', () => {
  const { evidence } = field(buildResearchOutcome(marketRevision), market, 'offer-price');
  const { sourceId, quote } = evidence[0];
  for (const alter of [
    detail => { detail.text_sha256 = 'f'.repeat(64); },
    detail => { detail.bytes = 1; },
    detail => { detail.source_coverage = { media_type: 'text/plain', representation: 'plain_text',
      body_bytes_observed: 128001, body_bytes_total: null }; },
    detail => { changeExcerpt(detail, detail.text + '\n' + quote); },
    detail => { changeExcerpt(detail, detail.text.replace(quote, 'Duplicate context ' + quote)); },
  ]) {
    const run = structuredClone(marketRevision);
    changeRead(run, sourceId, alter);
    const result = field(buildResearchOutcome(run), market, 'offer-price');
    assert.equal(result.value, null);
    assert.equal(result.evidence.length, 0);
  }
});

test('a fresh partial contradiction keeps the record open even beside a verified observation', () => {
  const run = structuredClone(marketRun);
  const p = field(buildResearchOutcome(run), market, 'supplier-count');
  changeRead(run, p.evidence[1].sourceId, detail => {
    detail.excerpt_limit = true;
    detail.truncated = true;
  });
  const revised = field(buildResearchOutcome(run), market, 'supplier-count');
  assert.equal(revised.status, 'conflict');
  assert.equal(revised.value, null);
  assert.ok(revised.evidence.some(entry => entry.status === 'partial'));
});

test('an exact character-cap result stays partial when a legacy read omitted its truncation flag', () => {
  const run = structuredClone(marketRevision);
  const { evidence } = field(buildResearchOutcome(run), market, 'demand-index');
  const sourceId = evidence[0].sourceId;
  changeRead(run, sourceId, detail => {
    const text = detail.text + '\n';
    changeExcerpt(detail, text + 'x'.repeat(24_000 - [...text].length));
    detail.source_coverage.media_type = 'text/html';
    detail.source_coverage.representation = 'static_html_text';
  });
  const packet = buildResearchOutcome(run);
  const result = field(packet, market, 'demand-index');
  assert.equal(result.status, 'partial');
  assert.equal(result.value, null);
  assert.equal(packet.records[0].status, 'needs_evidence');
});

test('a denied required source cannot be replaced by an unqualified source or the same issuer', () => {
  const run = structuredClone(procurementRun);
  const denied = buildResearchOutcome(run).sources.find(source => source.state === 'denied');
  const fallback = field(buildResearchOutcome(run), grant, 'award-ceiling').evidence[0].sourceId;
  run.reads = run.reads.filter(read => read.sourceId !== fallback);
  const alternate = run.sources.find(source => source.id === fallback);
  alternate.qualified = false;
  let result = field(buildResearchOutcome(run), grant, 'award-ceiling');
  assert.equal(result.value, null);
  assert.equal(result.alternatives.length, 0);
  alternate.qualified = true;
  alternate.issuer = run.sources.find(source => source.id === denied.id).issuer;
  result = field(buildResearchOutcome(run), grant, 'award-ceiling');
  assert.equal(result.alternatives.length, 0);
});

test('a successful read from a same-issuer fallback does not clear an applicable denial', () => {
  const run = structuredClone(procurementRun);
  const initial = buildResearchOutcome(run);
  const denied = initial.sources.find(source => source.state === 'denied');
  const fallback = field(initial, grant, 'award-ceiling').evidence[0].sourceId;
  const deniedIssuer = run.sources.find(source => source.id === denied.id).issuer;
  run.sources.find(source => source.id === fallback).issuer = ' ' + deniedIssuer.toUpperCase() + ' ';
  const packet = buildResearchOutcome(run);
  const result = field(packet, grant, 'deadline');
  assert.equal(result.status, 'denied');
  assert.equal(result.value, null);
  assert.deepEqual(result.evidence, []);
  assert.equal(packet.records.find(record => record.id === grant).status, 'needs_evidence');
});

test('a verified day-only closing date needs same-day confirmation and a past one cannot be ready', () => {
  const run = structuredClone(procurementRun);
  run.records = run.records.filter(row => row.id === grant);
  run.sources = run.sources.filter(source => source.supports.some(support => support.recordId === grant));
  run.reads = run.reads.filter(read => run.sources.some(source => source.id === read.sourceId));
  run.observations = run.observations.filter(observation => observation.recordId === grant);
  run.records[0].fields.forEach(field => { field.maxAgeDays = 365; });
  const sameDay = buildResearchOutcome({ ...run, asOf: '2027-02-05' });
  assert.equal(field(sameDay, grant, 'deadline').status, 'verified');
  assert.equal(sameDay.records[0].status, 'needs_evidence');
  assert.equal(buildResearchOutcome({ ...run, asOf: '2027-02-06' }).records[0].status, 'deadline_passed');
});

test('an unknown publication date and unverified zero stay separate from a verified numeric zero', () => {
  const run = structuredClone(marketRevision);
  const original = field(buildResearchOutcome(run), market, 'demand-index').evidence[0];
  run.sources.find(source => source.id === original.sourceId).publishedOn = null;
  assert.equal(field(buildResearchOutcome(run), market, 'demand-index').status, 'undated');
  run.sources.find(source => source.id === original.sourceId).publishedOn = run.asOf;
  const zeroQuote = original.quote.replace(/44$/, '0');
  changeRead(run, original.sourceId, detail => changeExcerpt(detail, detail.text.replace(original.quote, zeroQuote)));
  run.observations.find(observation => observation.quote === original.quote).quote = zeroQuote;
  const packet = buildResearchOutcome(run);
  const zero = field(packet, market, 'demand-index');
  assert.equal(zero.status, 'verified');
  assert.equal(zero.value, 0);
});
