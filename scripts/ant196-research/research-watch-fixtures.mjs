import { createHash } from 'node:crypto';
import { marketRun as original, marketRevision as revision } from './fixtures.mjs';

const recordId = original.records[0].id;
const definitions = [
  { field: 'supplier-count', source: 'market-registry', basis: 'Registered qualifying firms', unit: 'Firms' },
  { field: 'demand-index', source: 'demand-digest', basis: 'Publisher service demand index', unit: 'Index points' },
  { field: 'offer-price', source: 'competitor-catalog', basis: 'Standard plan before tax', unit: 'USD per month' },
];
const roles = ['basis', 'period', 'geography', 'unit'];
export const comparisonContexts = definitions.map(({ field }) => ({
  field: recordId + '/' + field,
  ...Object.fromEntries(roles.map(role => [role + 'Key', field + '-' + role])),
}));

export function addMarketComparisonContext(raw, { priceGeography = 'Synthetic district' } = {}) {
  const run = structuredClone(raw);
  for (const definition of definitions) {
    const source = run.sources.find(source => source.id === definition.source);
    const { receipt } = run.reads.find(read => read.sourceId === source.id);
    const detail = JSON.parse(receipt.details);
    const values = {
      basis: definition.basis, unit: definition.unit, period: 'Current like-for-like snapshot',
      geography: definition.field === 'offer-price' ? priceGeography : 'Synthetic district',
    };
    for (const role of roles) {
      const key = definition.field + '-' + role;
      const label = definition.field + ' comparison ' + role;
      const quote = label + ': ' + values[role];
      run.records[0].fields.push({ key, label, type: 'text', required: false, maxAgeDays: 30 });
      source.supports.push({ recordId, field: key });
      run.observations.push({ recordId, field: key, sourceId: source.id, quote });
      detail.text += '\n' + quote;
    }
    detail.text_sha256 = createHash('sha256').update(detail.text, 'utf8').digest('hex');
    detail.bytes = Buffer.byteLength(detail.text);
    detail.characters = [...detail.text].length;
    detail.source_coverage.body_bytes_observed = detail.bytes;
    detail.source_coverage.body_bytes_total = detail.bytes;
    receipt.details = JSON.stringify(detail);
  }
  return run;
}

export const marketRun = addMarketComparisonContext(original);
export const marketRevision = addMarketComparisonContext(revision);
