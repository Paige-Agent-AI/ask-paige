// Offline consistency check for one interrupted specialist attempt and one effect.
// The caller supplies an independent operator key and a normalized evidence projection.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const bindingFields = [
  'candidateSha256', 'tenantId', 'workId', 'parentId', 'parentAttemptId', 'agentId', 'attemptId',
];
const identityFields = [
  ...bindingFields.slice(1), 'roleId', 'roleVersion', 'grantId', 'routeId', 'sessionId',
  'targetId', 'operation', 'effectId', 'effectReceiptId',
];
const recordFields = ['kind', 'actorId', 'binding', 'data', 'sequence', 'atMs'];

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const token = value => typeof value === 'string' && value.length > 0 && value.length <= 256 &&
  value === value.trim() && value.isWellFormed() && !/[\p{Cc}\p{Cf}]/u.test(value);
const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;

function validOperatorKey(key) {
  return object(key) && identityFields.every(field => token(key[field])) &&
    sha256(key.candidateSha256) && sha256(key.resultSha256) &&
    positiveInteger(key.grantEpoch) && positiveInteger(key.expiresAtMs) &&
    key.parentId !== key.agentId && key.parentAttemptId !== key.attemptId;
}

function exactFields(actual, expected) {
  return object(actual) && Object.keys(actual).length === Object.keys(expected).length &&
    Object.entries(expected).every(([field, value]) => Object.hasOwn(actual, field) && actual[field] === value);
}

function expectedSteps(key) {
  const grant = { grantId: key.grantId, grantEpoch: key.grantEpoch };
  const effect = { effectId: key.effectId, operation: key.operation, targetId: key.targetId };
  const result = {
    effectId: key.effectId, effectReceiptId: key.effectReceiptId, resultSha256: key.resultSha256,
  };
  return [
    ['registered', key.parentId, {
      ...grant, roleId: key.roleId, roleVersion: key.roleVersion, expiresAtMs: key.expiresAtMs,
    }, true],
    ['dispatched', key.parentId, { ...grant, routeId: key.routeId, sessionId: key.sessionId }, true],
    ['effect_started', key.agentId, { ...grant, ...effect }, true],
    ['interrupted', key.parentId, { effectId: key.effectId }, false],
    ['resumed', key.parentId, { effectId: key.effectId, sessionId: key.sessionId }, false],
    ['effect_reconciled', key.parentId, { ...effect, ...result, state: 'committed' }, false],
    ['handback', key.agentId, result, true],
    ['accepted', key.parentId, result, false],
    ['retired', key.parentId, {}, false],
  ];
}

export function assessSpecialistRecovery(operatorKey, records) {
  if (!validOperatorKey(operatorKey)) return { matched: false, reason: 'operator-key' };
  const steps = expectedSteps(operatorKey);
  if (!Array.isArray(records) || records.length !== steps.length) {
    return { matched: false, reason: 'coverage' };
  }

  const binding = Object.fromEntries(bindingFields.map(field => [field, operatorKey[field]]));
  let previousSequence = 0;
  let previousTime = 0;
  for (const [index, [event, actorId, data, requiresLiveLease]] of steps.entries()) {
    const entry = records[index];
    const fail = reason => ({ matched: false, reason, event });
    if (!object(entry) || Object.keys(entry).length !== recordFields.length ||
        !recordFields.every(field => Object.hasOwn(entry, field))) return fail('record-shape');
    if (entry.kind !== event) return fail('event-order');
    if (!positiveInteger(entry.sequence) || entry.sequence <= previousSequence ||
        !positiveInteger(entry.atMs) || entry.atMs < previousTime) return fail('journal-order');
    if (!exactFields(entry.binding, binding)) return fail('binding');
    if (entry.actorId !== actorId) return fail('actor');
    if (!exactFields(entry.data, data)) return fail('payload');
    if (requiresLiveLease && entry.atMs >= operatorKey.expiresAtMs) return fail('lease-expired');
    previousSequence = entry.sequence;
    previousTime = entry.atMs;
  }
  return { matched: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw new Error('usage');
    const load = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/u, ''));
    const result = assessSpecialistRecovery(load(process.argv[2]), load(process.argv[3]));
    console.log(JSON.stringify(result));
    if (!result.matched) process.exitCode = 1;
  } catch {
    console.error('Expected readable JSON. Usage: node specialist-recovery.mjs operator-key.json records.json');
    process.exitCode = 2;
  }
}
