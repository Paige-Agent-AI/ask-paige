import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { buildResearchOutcome } from './research-outcome.mjs';
import { projectResearchDecision, verifyResearchDecisionReadback } from './research-decision.mjs';

const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const definitions = [
  { key: 'monthly-price', label: 'Published monthly price', type: 'usd_cents', required: true, maxAgeDays: 30 },
  { key: 'period', label: 'Comparable reporting period', type: 'text', required: true, maxAgeDays: 30 },
  { key: 'basis', label: 'Compared unit', type: 'text', required: true, maxAgeDays: 30 },
  { key: 'geography', label: 'Geography identifier', type: 'text', required: false, maxAgeDays: 30 },
];

function market({ turnId = 'analysis', asOf = '2026-12-30', westPeriod = '2026-12',
  westBasis = 'USD per organization per month', westPrice = '32.00', westPartial = false } = {}) {
  const workId = 'synthetic-opportunity-decision';
  const rows = [
    ['east', '29.00', '2026-12', 'USD per organization per month', '01001'],
    ['west', westPrice, westPeriod, westBasis, '06037'],
    ['unlocated', '0.00', '2026-12', 'USD per organization per month'],
  ];
  const timestamp = Date.parse(asOf + 'T15:00:00Z');
  const records = [], sources = [], reads = [], observations = [];
  const selections = [];
  for (const [area, ...values] of rows) {
    const id = area + '-catalog';
    const url = 'https://' + id + '.example.org/';
    records.push({ id: area, title: area + ' market', type: 'market', fields: definitions });
    sources.push({ id, url, label: area + ' catalog', issuer: area + ' publisher', qualified: true,
      publishedOn: asOf, supports: definitions.map(field => ({ recordId: area, field: field.key })) });
    const lines = values.map((value, i) => {
      const quote = definitions[i].label + ': ' + value;
      observations.push({ recordId: area, field: definitions[i].key, quote, sourceId: id });
      return quote;
    });
    const text = lines.join('\n');
    const bytes = Buffer.byteLength(text, 'utf8');
    const partial = area === 'west' && westPartial;
    const acquisitionTurnId = turnId + '-' + area + '-read';
    const receipt = { kind: 'tool', tool: 'read_public_url', gateway: 'direct-web-read',
      turn_id: acquisitionTurnId, outcome: 'ok', timestamp,
      details: JSON.stringify({ url, text, text_sha256: sha(text), bytes, characters: [...text].length,
        untrusted_data: true, retrieved_at_ms: timestamp - 1,
        body_limit: false, excerpt_limit: partial, truncated: partial,
        source_coverage: { media_type: 'text/plain', representation: 'plain_text',
          body_bytes_observed: bytes, body_bytes_total: bytes } }) };
    reads.push({ sourceId: id, workId, receipt });
    selections.push({ sourceId: id, url, access: 'eligible', workId, acquisitionTurnId,
      receiptSha256: sha(JSON.stringify(receipt)) });
  }
  return { run: { workId, turnId, title: 'Synthetic market decision', asOf, records, sources, reads, observations },
    receiving: { workId, turnId, consumedAtMs: timestamp + 1, selections } };
}

function decision(settings = {}) {
  const { run, receiving } = market(settings);
  return buildResearchOutcome(run, null, receiving);
}

const select = packet => ({ workId: packet.workId, turnId: packet.turnId, evidenceDigest: packet.digest,
  recordIds: ['east', 'west', 'unlocated'], referenceId: 'east', metricKey: 'monthly-price',
  basisKey: 'basis', periodKey: 'period', geographyKey: 'geography' });

test('the same evidence version needs a distinct comparison identity for changed subjects, reference or assumption', () => {
  const packet = decision();
  const selection = select(packet);
  const baseline = projectResearchDecision(packet, selection);
  const replay = projectResearchDecision(packet, { ...selection, inspect: { recordId: 'west', fieldKey: 'monthly-price' } });
  const alternatives = [
    { recordIds: ['west', 'east'] },
    { referenceId: 'west' },
    { factor: 0 },
    { factor: 12 },
    { geographyKey: undefined },
  ].map(patch => projectResearchDecision(packet, { ...selection, ...patch }));
  assert.match(baseline.scopeSha256, /^[a-f0-9]{64}$/);
  assert.equal(replay.scopeSha256, baseline.scopeSha256);
  assert.ok(alternatives.every(view => view.evidenceDigest === baseline.evidenceDigest));
  assert.equal(new Set([baseline, ...alternatives].map(view => view.scopeSha256)).size, 6);
});

test('a valid scope fingerprint cannot excuse altered data in a surface readback', () => {
  const packet = decision();
  const selection = { ...select(packet), factor: 12, inspect: { recordId: 'west', fieldKey: 'monthly-price' } };
  const display = projectResearchDecision(packet, selection);
  const serialized = JSON.stringify(display);
  assert.deepEqual(verifyResearchDecisionReadback(packet, selection, serialized), {
    workId: packet.workId, turnId: packet.turnId, evidenceDigest: packet.digest,
    scopeSha256: display.scopeSha256, checkedRecords: 3,
  });
  for (const change of [
    view => { view.rows.reverse(); },
    view => { view.scope.referenceId = 'west'; },
    view => { view.rows[1].period.value = '2025-12'; },
    view => { view.rows[1].basis.value = 'USD per person per month'; },
    view => { view.rows[0].geography.value = 1001; },
    view => { view.rows[2].geography = { key: 'geography', state: 'verified', value: '06037', refs: [] }; },
    view => { view.rows[1].metric.value = view.rows[1].scenario.value; },
    view => { view.rows[1].scenario.value = view.rows[1].metric.value; },
    view => { view.rows[0].metric.refs = view.rows[1].metric.refs; },
    view => { view.inspection.observations[0].lineage.acquisitionTurnId = 'other-turn'; },
    view => { view.inspection.observations[0].responseCoverage.body_bytes_total = null; },
  ]) {
    const after = JSON.parse(serialized);
    change(after);
    assert.equal(after.scopeSha256, display.scopeSha256);
    assert.throws(() => verifyResearchDecisionReadback(packet, selection, JSON.stringify(after)), /selected research evidence/);
  }
  assert.throws(() => verifyResearchDecisionReadback(packet, { ...selection, referenceId: 'west' }, serialized), /decision scope/);
});

test('a reopened view cannot restore an earlier comparison after current source access is withdrawn', () => {
  const initial = market();
  const original = buildResearchOutcome(initial.run, null, initial.receiving);
  const before = JSON.stringify(projectResearchDecision(original, select(original)));
  initial.receiving.selections.find(row => row.sourceId === 'west-catalog').access = 'revoked';
  const current = buildResearchOutcome(initial.run, null, initial.receiving);
  assert.equal(current.workId, original.workId);
  assert.equal(current.turnId, original.turnId);
  assert.notEqual(current.digest, original.digest);
  assert.throws(() => verifyResearchDecisionReadback(current, select(current), before), /decision scope/);
  const blocked = projectResearchDecision(current, select(current));
  assert.deepEqual(blocked.rows[1].comparison, { state: 'needs_evidence', difference: null });
  assert.equal(blocked.rows[1].metric.state, 'revoked');
  assert.equal(blocked.rows[1].metric.value, null);
  assert.equal(verifyResearchDecisionReadback(current, select(current), JSON.stringify(blocked)).checkedRecords, 3);
});

test('compare verified costs and keep missing geography and a verified zero distinct', () => {
  const packet = decision();
  const display = projectResearchDecision(packet, { ...select(packet), factor: 12 });
  assert.equal(display.evidenceDigest, packet.digest);
  assert.equal(display.sourceContentIsUntrusted, true);
  const [east, west, unlocated] = display.rows;
  assert.equal(east.geography.value, '01001');
  assert.equal(west.metric.value, 3200);
  assert.equal(west.period.value, '2026-12');
  assert.deepEqual(west.comparison, { state: 'comparable', difference: 300 });
  assert.deepEqual(west.scenario, { state: 'calculated', value: 38400, difference: 3600 });
  assert.deepEqual(display.assumption, { multiplier: 12 });
  assert.equal(unlocated.metric.value, 0);
  assert.equal(unlocated.geography.state, 'missing');
  assert.equal(unlocated.geography.value, null);
});

test('switch comparison and citation inspection without changing selected facts or source lineage', () => {
  const packet = decision();
  const initial = select(packet);
  const selection = { ...initial, recordIds: ['west', 'east'], referenceId: 'west',
    inspect: { recordId: 'west', fieldKey: 'monthly-price' } };
  const view = projectResearchDecision(packet, selection);
  const [west, east] = view.rows;
  assert.deepEqual(view.rows.map(row => row.id), ['west', 'east']);
  assert.equal(east.comparison.difference, -300);
  assert.equal(view.inspection.field.refs[0], west.metric.refs[0]);
  const source = view.inspection.observations[0];
  assert.equal(source.exactExcerpt, 'Published monthly price: 32.00');
  assert.equal(source.lineage.acquisitionTurnId, 'analysis-west-read');
  assert.equal(source.lineage.consumingTurnId, packet.turnId);
  assert.equal(source.responseCoverage.representation, 'plain_text');
  assert.deepEqual(projectResearchDecision(JSON.parse(JSON.stringify(packet)), selection), view);
  assert.throws(() => projectResearchDecision(packet,
    { ...selection, inspect: { recordId: 'unlocated', fieldKey: 'monthly-price' } }), /current selection/);
});

test('a different reporting period, comparison basis or partial response cannot produce a difference', () => {
  for (const [settings, expected] of [
    [{ westPeriod: '2026-11' }, 'different_period'],
    [{ westBasis: 'USD per employee per month' }, 'different_metric_basis'],
    [{ westPartial: true }, 'needs_evidence'],
  ]) {
    const packet = decision(settings);
    const view = projectResearchDecision(packet, { ...select(packet), factor: 2,
      inspect: { recordId: 'west', fieldKey: 'monthly-price' } });
    const west = view.rows[1];
    assert.deepEqual(west.comparison, { state: expected, difference: null });
    assert.equal(west.scenario.value, null);
    if (settings.westPartial) {
      assert.equal(west.metric.value, null);
      assert.equal(view.inspection.observations[0].state, 'partial');
    }
  }
});

test('scenario math is exact and an overflowing assumption leaves the observed value intact', () => {
  const packet = decision({ westPrice: '90071992547409.90' });
  const view = projectResearchDecision(packet, { ...select(packet), factor: 2 });
  const west = view.rows[1];
  assert.equal(west.metric.value, 9007199254740990);
  assert.equal(west.comparison.difference, 9007199254738090);
  assert.deepEqual(west.scenario, { state: 'out_of_range', value: null, difference: null });
  assert.equal(projectResearchDecision(packet, { ...select(packet), factor: 0 }).rows[1].scenario.value, 0);
  assert.throws(() => projectResearchDecision(packet, { ...select(packet), factor: -1 }), /whole number/);
});

test('a revision preserves its original view and requires the consuming Work to reselect the evidence packet', () => {
  const initial = decision();
  const selection = select(initial);
  const originalView = projectResearchDecision(initial, selection);
  const { run, receiving } = market({ turnId: 'revision', asOf: '2026-12-31', westPrice: '33.00' });
  receiving.previousArtifactDigest = initial.digest;
  const revised = buildResearchOutcome(run, initial, receiving);
  assert.throws(() => projectResearchDecision(revised, selection), /current Work and evidence/);
  const updated = projectResearchDecision(revised, select(revised));
  assert.equal(updated.previousDigest, initial.digest);
  assert.equal(updated.rows[1].comparison.difference, 400);
  assert.deepEqual(projectResearchDecision(initial, selection), originalView);
  const altered = structuredClone(revised);
  altered.records[1].fields[0].value = 0;
  assert.throws(() => projectResearchDecision(altered, select(revised)), /integrity/);
});
