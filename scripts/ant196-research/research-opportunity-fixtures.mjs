import { createHash } from 'node:crypto';
import { procurementRun } from './fixtures.mjs';

const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const asOf = procurementRun.asOf;
const catalog = [
  { key: 'deadline', label: 'Submission deadline', type: 'date', required: true },
  { key: 'applicant', label: 'Eligible applicant group', type: 'text', required: true },
  { key: 'theme', label: 'Project theme', type: 'text', required: true },
  { key: 'award', label: 'Published amount', type: 'usd_cents', required: false },
  { key: 'basis', label: 'Amount basis', type: 'text', required: false },
  { key: 'period', label: 'Reporting period', type: 'text', required: false },
  { key: 'geography', label: 'Coverage geography', type: 'text', required: false },
  { key: 'units', label: 'Amount units', type: 'text', required: false },
];
const scope = {
  applicant: 'Public library systems', theme: 'Digital accessibility',
  basis: 'Maximum award per recipient', period: '2027 funding cycle', geography: 'Synthetic district', units: 'USD',
};

function notice(run, { id, title, values }) {
  const sourceId = id + '-announcement';
  const url = 'https://' + id + '.example.org/notice';
  const record = { id, title, type: 'grant', fields: catalog.map(field => ({ ...field, maxAgeDays: 30 })) };
  const source = {
    id: sourceId, url, label: title + ' fixture announcement', issuer: title + ' fixture issuer',
    qualified: true, publishedOn: asOf,
    supports: catalog.map(({ key }) => ({ recordId: id, field: key })),
  };
  const observations = catalog.filter(({ key }) => Object.hasOwn(values, key)).map(({ key, label }) => ({
    recordId: id, field: key, sourceId, quote: label + ': ' + values[key],
  }));
  const text = ['Synthetic funding notice. No application may be submitted from this fixture.',
    ...observations.map(observation => observation.quote)].join('\n');
  const bytes = Buffer.byteLength(text, 'utf8');
  const timestamp = Date.parse(asOf + 'T15:00:00Z');
  const details = {
    url, text, untrusted_data: true, text_sha256: sha(text), bytes, characters: [...text].length,
    truncated: false, body_limit: false, excerpt_limit: false, retrieved_at_ms: timestamp - 1,
    source_coverage: {
      media_type: 'text/plain', representation: 'plain_text', body_bytes_observed: bytes, body_bytes_total: bytes,
    },
  };
  run.records.push(record);
  run.sources.push(source);
  run.observations.push(...observations);
  run.reads.push({ workId: run.workId, sourceId, receipt: {
    kind: 'tool', tool: 'read_public_url', gateway: 'direct-web-read', turn_id: run.turnId,
    timestamp, outcome: 'ok', details: JSON.stringify(details),
  } });
}

export function opportunityFixture(turnId = 'opportunity-first') {
  const run = structuredClone(procurementRun);
  run.turnId = turnId;
  run.title = 'Synthetic accessibility opportunity review';
  for (const { receipt } of run.reads) receipt.turn_id = turnId;
  for (const [id, title, specifics] of [
    ['rapid-access', 'Synthetic rapid access grant', { deadline: '2027-01-05', award: '30000.99' }],
    ['regional-access', 'Synthetic regional access grant', { deadline: '2027-01-20', award: '45000.02' }],
    ['programme-envelope', 'Synthetic programme umbrella', {
      deadline: '2027-01-20', award: '250000.00', basis: 'Total programme budget',
    }],
    ['today-access', 'Synthetic same-day grant', { deadline: asOf, award: '27000.00' }],
    ['private-access', 'Synthetic private entity grant', {
      deadline: '2027-01-04', award: '120000.00', applicant: 'Private businesses',
    }],
    ['archived-access', 'Synthetic archived grant', { deadline: '2026-12-29', award: '21000.00' }],
  ]) notice(run, { id, title, values: { ...scope, ...specifics } });

  const comparisonContexts = run.records.filter(record => record.fields.some(field => field.key === 'award'))
    .map(record => ({
      field: record.id + '/award', basisKey: 'basis', periodKey: 'period', geographyKey: 'geography', unitKey: 'units',
    }));
  const objective = {
    workId: run.workId, turnId: run.turnId, id: 'library-access-goal',
    goal: 'Shortlist funding for a public library accessibility project in the synthetic district.',
    priority: ['urgency', 'relevance', 'value'],
    requirements: [{ field: 'applicant', anyOf: [scope.applicant] }],
    preferences: [{ field: 'theme', anyOf: [scope.theme] }],
    deadline: { field: 'deadline', reviewWithinDays: 15 },
    value: {
      field: 'award', type: 'usd_cents', direction: 'higher',
      basis: { field: 'basis', equals: scope.basis }, period: { field: 'period', equals: scope.period },
      geography: { field: 'geography', equals: scope.geography }, unit: { field: 'units', equals: scope.units },
    },
  };
  const occurrence = {
    id: turnId + '-occurrence', kind: 'manual', workId: run.workId, turnId: run.turnId,
    completedAtMs: Date.parse(asOf + 'T16:00:00Z'),
  };
  return { objective, watch: { run, occurrence, comparisonContexts, reportNew: true } };
}
