import { createHash } from 'node:crypto';

const ID = /^[a-z0-9][a-z0-9._:-]{0,119}$/;
const RESOURCE_KINDS = new Set(['api', 'mcp', 'database', 'dataset', 'website', 'document']);
const DATA_CLASSES = new Set(['public', 'workspace']);
const FIELD_TYPES = new Set(['text', 'integer', 'decimal', 'boolean']);
const DECIMAL_LEXEME = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/u;
const sha256 = value => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');

function isId(value) {
  return typeof value === 'string' && ID.test(value);
}

function check(condition, message) {
  if (!condition) throw new TypeError(message);
}

function index(items, key, label) {
  check(Array.isArray(items), 'Expected ' + label + '.');
  const result = new Map();
  for (const item of items) {
    const id = key(item);
    check(isId(id) && !result.has(id), 'Invalid or duplicate ' + label + ' identifier.');
    result.set(id, item);
  }
  return result;
}

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return NaN;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value ? milliseconds : NaN;
}

function requirements(intent) {
  check(isId(intent?.purposeId) && isId(intent.workId) && isId(intent.turnId) &&
    DATA_CLASSES.has(intent.dataClass) && Number.isFinite(timestamp(intent.asOf)),
  'Expected an existing Work and turn, data class and exact evaluation time.');
  const fields = index(intent.fields, field => field.id, 'required field');
  check(fields.size > 0 && Array.from(fields.values()).every(field => FIELD_TYPES.has(field.type)),
    'Expected one or more typed fields.');
  return fields;
}

function authorizationStatus(grant, intent, now) {
  if (!grant) return 'authorization_required';
  if (grant.state === 'denied' || grant.state === 'revoked') return grant.state;
  if (grant.state === 'unavailable') return 'unavailable';
  if (grant.state !== 'active' || !isId(grant.bindingId) ||
      grant.workId !== intent.workId || grant.purposeId !== intent.purposeId ||
      grant.dataClass !== intent.dataClass || grant.operation !== 'read' || !isId(grant.routeId) ||
      !isId(grant.operationId) || !Array.isArray(grant.fields) || !grant.fields.every(isId)) {
    return 'authorization_required';
  }
  if (!(timestamp(grant.validFrom) <= now && timestamp(grant.validUntil) > now)) return 'authorization_expired';
  if (grant.rights !== 'approved_for_purpose') return 'rights_unverified';
  if (grant.maxCostMicrodollars !== 0) return 'no_zero_cost_proof';
  return 'eligible';
}

function publicRecipe(recipe) {
  const { digest, ...submitted } = recipe ?? {};
  const serialized = JSON.stringify(submitted);
  const body = JSON.parse(serialized);
  check(body?.schema === 'research-skill-draft.v1' &&
    createHash('sha256').update(serialized, 'utf8').digest('hex') === digest, 'Draft integrity check failed.');
  const fields = index(body.requiredFields, field => field?.id, 'Draft contract field');
  const steps = index(body.steps, step => step?.resourceId, 'Draft contract step');
  check(isId(body.purposeId) && DATA_CLASSES.has(body.dataClass) && fields.size > 0 &&
    Array.from(fields.values()).every(field => FIELD_TYPES.has(field.type)),
  'Draft contract contains invalid purpose or fields.');
  const remaining = new Set(fields.keys());
  for (const step of steps.values()) {
    check(RESOURCE_KINDS.has(step.kind) && isId(step.routeId) && isId(step.operationId) &&
      Array.isArray(step.fields) && step.fields.length > 0 &&
      step.fields.every(field => remaining.delete(field)), 'Draft contract step coverage is invalid.');
  }
  check(Array.isArray(body.unfilledFields) && body.unfilledFields.length === remaining.size &&
    new Set(body.unfilledFields).size === remaining.size &&
    body.unfilledFields.every(field => remaining.has(field)) &&
    body.status === (remaining.size ? 'needs_resource' : 'ready_for_trial_review'),
  'Draft contract does not agree with its coverage and status.');
  return { ...body, digest };
}

function selectedFields(offered, grant) {
  return offered.filter(field => grant.fields.includes(field));
}

// Eligibility comes from the existing receiver in a real integration. Candidate
// descriptions cannot grant authority, and this projection executes no tools.
export function draftResearchSkill(intent, leads, receivingGrants, previous = null) {
  const fields = requirements(intent);
  const now = timestamp(intent.asOf);
  const prior = previous ? publicRecipe(previous) : null;
  if (prior) {
    check(prior.purposeId === intent.purposeId && prior.dataClass === intent.dataClass &&
      prior.requiredFields.length === fields.size &&
      prior.requiredFields.every(x => fields.get(x.id)?.type === x.type),
    'A revision must keep the workflow purpose, data class and field contract.');
  }
  const candidates = index(leads, candidate => candidate.resourceId, 'candidate');
  const grants = index(receivingGrants, grant => grant.resourceId, 'receiver grant');
  const qualified = [];
  const options = [];
  for (const candidate of candidates.values()) {
    check(RESOURCE_KINDS.has(candidate.kind) && Array.isArray(candidate.fields) &&
      candidate.fields.every(isId) && isId(candidate.resourceId) && candidate.operation === 'read',
    'A resource candidate must declare a read operation and the offered field names.');
    const grant = grants.get(candidate.resourceId);
    const offered = [...new Set(candidate.fields.filter(field => fields.has(field)))];
    const status = authorizationStatus(grant, intent, now);
    const covered = status === 'eligible' ? selectedFields(offered, grant) : [];
    const admitted = status === 'eligible' && grant.kind === candidate.kind && covered.length > 0;
    options.push({ resourceId: candidate.resourceId, kind: candidate.kind,
      status: admitted ? 'eligible' : status === 'eligible' ? 'scope_mismatch' : status, fields: admitted ? covered : [] });
    if (admitted) qualified.push({ resourceId: candidate.resourceId, kind: candidate.kind,
      routeId: grant.routeId, operationId: grant.operationId, fields: covered });
  }
  const remaining = new Set(fields.keys());
  const steps = [];
  while (remaining.size) {
    const ranked = qualified.map(option => ({
      ...option, fields: option.fields.filter(field => remaining.has(field)),
    })).sort((a, b) => b.fields.length - a.fields.length || a.resourceId.localeCompare(b.resourceId, 'en'));
    const selected = ranked[0];
    if (!selected?.fields.length) break;
    steps.push(selected);
    selected.fields.forEach(field => remaining.delete(field));
  }
  const body = {
    schema: 'research-skill-draft.v1',
    purposeId: intent.purposeId,
    dataClass: intent.dataClass,
    requiredFields: [...fields.values()].map(({ id, type }) => ({ id, type })),
    steps,
    unfilledFields: [...remaining],
    status: remaining.size ? 'needs_resource' : 'ready_for_trial_review',
    previousDigest: prior?.digest ?? null,
  };
  return { workflow: { ...body, digest: sha256(body) }, options };
}

function valueMatches(value, type) {
  if (type === 'integer') return Number.isSafeInteger(value);
  // Receipt adapters must supply the source's numeric token before any floating-point conversion.
  if (type === 'decimal') return typeof value === 'string' && value.length <= 128 && DECIMAL_LEXEME.test(value);
  if (type === 'boolean') return typeof value === 'boolean';
  return typeof value === 'string' && value.length > 0 && value.length <= 600 &&
    !/[\p{Cc}\p{Cf}]/u.test(value);
}

function admittedValues(value, step, fields) {
  if (!value || typeof value !== 'object') return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors);
  if (keys.length !== step.fields.length) return null;
  const pairs = [];
  for (const key of keys) {
    const property = descriptors[key];
    if (!step.fields.includes(key) || !property.enumerable ||
      !Object.hasOwn(property, 'value') || !valueMatches(property.value, fields.get(key).type)) return null;
    pairs.push([key, property.value]);
  }
  return Object.fromEntries(pairs);
}

function responseStatus(receipt, step, grant, intent, now, values) {
  if (!receipt) return 'unread';
  if (receipt.workId !== intent.workId || receipt.turnId !== intent.turnId ||
      receipt.bindingId !== grant.bindingId || receipt.routeId !== step.routeId ||
      receipt.operationId !== step.operationId) return 'binding_mismatch';
  if (receipt.outcome !== 'ok') return ['partial', 'denied', 'unavailable', 'interrupted'].includes(receipt.outcome)
    ? receipt.outcome : 'invalid_receipt';
  if (receipt.costMicrodollars === undefined) return 'cost_unverified';
  if (receipt.costMicrodollars !== 0) return 'cost_outside_scope';
  if (!isId(receipt.sourceRevision) || !Number.isFinite(timestamp(receipt.observedAt)) ||
      timestamp(receipt.observedAt) < timestamp(grant.validFrom) ||
      timestamp(receipt.observedAt) > now || timestamp(receipt.observedAt) >= timestamp(grant.validUntil) ||
      !values || sha256(values) !== receipt.deliveredSha256) return 'invalid_receipt';
  return 'verified';
}

// Recheck the existing receiver's current binding for every step. A reusable
// definition carries a resource/operation reference, never the earlier grant.
export function verifyResearchTrial(recipe, intent, receivingGrants, receipts) {
  const body = publicRecipe(recipe);
  const fields = requirements(intent);
  const now = timestamp(intent.asOf);
  check(body.purposeId === intent.purposeId && body.dataClass === intent.dataClass &&
    body.requiredFields.length === fields.size && body.requiredFields.every(x => fields.get(x.id)?.type === x.type),
  'Draft does not match the receiving Work purpose and required fields.');
  const grants = index(receivingGrants, grant => grant.resourceId, 'receiver grant');
  const evidence = index(receipts, receipt => receipt.resourceId, 'attributed read receipt');
  const steps = index(body.steps, step => step.resourceId, 'draft step');
  check(receipts.every(receipt => steps.has(receipt.resourceId)), 'Unexpected attributed read receipt.');
  const results = [];
  const findings = new Map();
  for (const step of body.steps) {
    const grant = grants.get(step.resourceId);
    const auth = authorizationStatus(grant, intent, now);
    const scopeMatches = auth === 'eligible' && grant.kind === step.kind &&
      grant.routeId === step.routeId && grant.operationId === step.operationId &&
      selectedFields(step.fields, grant).length === step.fields.length;
    const receipt = evidence.get(step.resourceId);
    const values = scopeMatches && receipt?.outcome === 'ok' ? admittedValues(receipt.fields, step, fields) : null;
    const status = scopeMatches ? responseStatus(receipt, step, grant, intent, now, values)
      : auth === 'eligible' ? 'scope_mismatch' : auth;
    results.push({ resourceId: step.resourceId, status });
    if (status !== 'verified') continue;
    for (const field of step.fields) {
      findings.set(field, { field, state: 'verified', value: values[field],
        resourceId: step.resourceId, routeId: step.routeId, operationId: step.operationId,
        workId: intent.workId, turnId: intent.turnId, sourceRevision: receipt.sourceRevision,
        observedAt: receipt.observedAt, deliveredSha256: receipt.deliveredSha256 });
    }
  }
  const missingFields = [...fields.keys()].filter(field => !findings.has(field));
  return {
    workId: intent.workId,
    turnId: intent.turnId,
    workflowDigest: body.digest,
    sourceContentIsUntrusted: true,
    state: missingFields.length ? 'needs_evidence' : 'ready_for_independent_review',
    missingFields, findings: [...findings.values()], results,
  };
}
