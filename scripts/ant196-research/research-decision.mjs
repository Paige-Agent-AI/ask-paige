import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { researchAnalysisInput } from './research-outcome.mjs';

const identifier = /^[a-z0-9][a-z0-9-]{0,79}$/;
const isId = value => typeof value === 'string' && identifier.test(value);
const supportedMetric = (field) => ['integer', 'usd_cents'].includes(field.type) &&
  field.state === 'verified' && Number.isSafeInteger(field.value) && field.value >= 0;
const verifiedText = (field) => ['text', 'date'].includes(field.type) &&
  field.state === 'verified' && typeof field.value === 'string' && field.value.length > 0;

function fieldSummary(subject, key) {
  const field = subject.fields.find(entry => entry.key === key);
  return field ? {
    key, label: field.label, type: field.type, state: field.status,
    value: field.verifiedValue, refs: field.observations.map(entry => entry.ref),
  } : { key, state: 'missing', value: null, refs: [] };
}

function sameField(left, right) {
  return left.label === right.label && left.type === right.type;
}

function compare(row, reference) {
  if (!supportedMetric(row.metric) || !supportedMetric(reference.metric) ||
      ![row.basis, row.period, reference.basis, reference.period].every(verifiedText)) {
    return { state: 'needs_evidence', difference: null };
  }
  if (!sameField(row.metric, reference.metric) || !sameField(row.basis, reference.basis) ||
      row.basis.value !== reference.basis.value) return { state: 'different_metric_basis', difference: null };
  if (!sameField(row.period, reference.period) || row.period.value !== reference.period.value) {
    return { state: 'different_period', difference: null };
  }
  return { state: 'comparable', difference: row.metric.value - reference.metric.value };
}

function scenarioFor(row, reference, factor) {
  if (row.comparison.state !== 'comparable') return { state: row.comparison.state, value: null, difference: null };
  const value = BigInt(row.metric.value) * BigInt(factor);
  const baseline = BigInt(reference.metric.value) * BigInt(factor);
  const limit = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > limit || baseline > limit) return { state: 'out_of_range', value: null, difference: null };
  return { state: 'calculated', value: Number(value), difference: Number(value - baseline) };
}

// Read-only projection for an existing authorized Work surface. The Work
// owner supplies the selected packet and decision settings. This code grants
// no access and performs no retrieval, model send, edit, or scheduling.
export function projectResearchDecision(outcome, selection) {
  const input = researchAnalysisInput(outcome);
  if (selection?.workId !== input.workId || selection.turnId !== input.turnId ||
      selection.evidenceDigest !== input.evidenceDigest) {
    throw new TypeError('Revalidate the decision selection against the current Work and evidence packet.');
  }
  const { recordIds, referenceId, metricKey, basisKey, periodKey, geographyKey, inspect, factor } = selection;
  const keys = [metricKey, basisKey, periodKey, ...(geographyKey === undefined ? [] : [geographyKey])];
  const subjects = new Map(input.subjects.map(subject => [subject.id, subject]));
  if (!Array.isArray(recordIds) || recordIds.length === 0 || new Set(recordIds).size !== recordIds.length ||
      !recordIds.every(id => subjects.has(id)) || !recordIds.includes(referenceId) ||
      !keys.every(isId) || new Set(keys).size !== keys.length) {
    throw new TypeError('Select distinct comparison fields and research records already in this packet.');
  }
  if (factor !== undefined && (!Number.isSafeInteger(factor) || factor < 0)) {
    throw new TypeError('The scenario multiplier must be a nonnegative whole number.');
  }
  if (inspect !== undefined && (!recordIds.includes(inspect?.recordId) || !keys.includes(inspect.fieldKey))) {
    throw new TypeError('Inspect only a field in the current selection.');
  }
  const rows = recordIds.map(id => {
    const subject = subjects.get(id);
    return { id, title: subject.title, readiness: subject.readiness,
      metric: fieldSummary(subject, metricKey), basis: fieldSummary(subject, basisKey), period: fieldSummary(subject, periodKey),
      ...(geographyKey && { geography: fieldSummary(subject, geographyKey) }) };
  });
  const reference = rows.find(row => row.id === referenceId);
  const detail = inspect && subjects.get(inspect.recordId).fields.find(field => field.key === inspect.fieldKey);
  const multiplier = factor === 0 ? 0 : factor;
  const scope = {
    workId: input.workId, turnId: input.turnId, evidenceDigest: input.evidenceDigest,
    recordIds: [...recordIds], referenceId, metricKey, basisKey, periodKey,
    geographyKey: geographyKey ?? null, multiplier: multiplier ?? null,
  };
  const scopeSha256 = createHash('sha256').update(JSON.stringify(scope), 'utf8').digest('hex');
  return {
    workId: input.workId, turnId: input.turnId, evidenceDigest: input.evidenceDigest,
    previousDigest: input.previousDigest, asOf: input.asOf, referenceId, scope, scopeSha256, sourceContentIsUntrusted: true,
    rows: rows.map(row => {
      const comparison = compare(row, reference);
      const selected = { ...row, comparison };
      return multiplier === undefined ? selected : { ...selected, scenario: scenarioFor(selected, reference, multiplier) };
    }),
    ...(multiplier !== undefined && { assumption: { multiplier } }),
    ...(inspect && { inspection: {
      recordId: inspect.recordId, field: fieldSummary(subjects.get(inspect.recordId), inspect.fieldKey),
      observations: detail?.observations ?? [], alternatives: detail?.alternatives ?? [],
    } }),
  };
}

// Compare normalized data captured from an existing surface after its own Work
// and access checks. The caller supplies the current admitted evidence packet.
// This proof establishes agreement of typed data and cannot grant access or
// establish what a customer saw in a rendered interface.
export function verifyResearchDecisionReadback(outcome, selection, serializedView) {
  if (typeof serializedView !== 'string') throw new TypeError('Expected a serialized decision readback.');
  const observed = JSON.parse(serializedView);
  const current = projectResearchDecision(outcome, selection);
  if (observed?.scopeSha256 !== current.scopeSha256) {
    throw new TypeError('The readback selection does not match this decision scope.');
  }
  if (!isDeepStrictEqual(observed, current)) {
    throw new TypeError('The readback data does not match the selected research evidence.');
  }
  return { workId: current.workId, turnId: current.turnId, evidenceDigest: current.evidenceDigest,
    scopeSha256: current.scopeSha256, checkedRecords: current.rows.length };
}
