import assert from 'node:assert/strict';
import test from 'node:test';

import { assessSpecialistRecovery } from './specialist-recovery.mjs';

function fixture() {
  const expected = {
    candidateSha256: '1'.repeat(64),
    tenantId: 'tenant-a',
    workId: 'work-a',
    parentId: 'paige',
    parentAttemptId: 'parent-attempt-a',
    agentId: 'specialist-a',
    attemptId: 'child-attempt-a',
    roleId: 'document-review',
    roleVersion: '1',
    grantId: 'fixture-grant',
    grantEpoch: 3,
    routeId: 'fixture-route',
    sessionId: 'child-session-a',
    expiresAtMs: 3_000,
    targetId: 'draft-fixture',
    operation: 'create-draft',
    effectId: 'create-draft-once',
    effectReceiptId: 'verified-target-receipt',
    resultSha256: '2'.repeat(64),
  };
  const binding = {
    candidateSha256: expected.candidateSha256,
    tenantId: expected.tenantId,
    workId: expected.workId,
    parentId: expected.parentId,
    parentAttemptId: expected.parentAttemptId,
    agentId: expected.agentId,
    attemptId: expected.attemptId,
  };
  const grant = { grantId: expected.grantId, grantEpoch: expected.grantEpoch };
  const effect = {
    effectId: expected.effectId, operation: expected.operation, targetId: expected.targetId,
  };
  const outcome = {
    effectId: expected.effectId,
    effectReceiptId: expected.effectReceiptId,
    resultSha256: expected.resultSha256,
  };
  const event = (kind, actorId, data) => ({ kind, actorId, binding: { ...binding }, data });
  const records = [
    event('registered', 'paige', {
      ...grant, roleId: expected.roleId, roleVersion: expected.roleVersion, expiresAtMs: 3_000,
    }),
    event('dispatched', 'paige', { ...grant, routeId: expected.routeId, sessionId: expected.sessionId }),
    event('effect_started', 'specialist-a', { ...grant, ...effect }),
    event('interrupted', 'paige', { effectId: expected.effectId }),
    event('resumed', 'paige', { effectId: expected.effectId, sessionId: expected.sessionId }),
    event('effect_reconciled', 'paige', { ...effect, ...outcome, state: 'committed' }),
    event('handback', 'specialist-a', outcome),
    event('accepted', 'paige', outcome),
    event('retired', 'paige', {}),
  ].map((entry, index) => ({ ...entry, sequence: index * 3 + 1, atMs: 2_000 + index }));
  return { expected, records };
}

function check(change = () => {}) {
  const { expected, records } = fixture();
  change(records, expected);
  return assessSpecialistRecovery(expected, records);
}

test('accepts an ordered synthetic receipt chain, with no native acceptance credit', () => {
  const { expected, records } = fixture();
  const before = structuredClone({ expected, records });
  assert.deepEqual(assessSpecialistRecovery(expected, records), { matched: true });
  assert.deepEqual({ expected, records }, before);
});

test('requires registration before dispatch and a complete chain to retirement', () => {
  for (const change of [
    rows => rows.shift(),
    rows => { [rows[0], rows[1]] = [rows[1], rows[0]]; },
    rows => rows.pop(),
    rows => { rows[1].sequence = rows[0].sequence; },
    rows => { rows[1].atMs = rows[0].atMs - 1; },
  ]) assert.equal(check(change).matched, false);
});

test('does not accept another tenant, candidate, Work, agent, or attempt', () => {
  for (const field of ['candidateSha256', 'tenantId', 'workId', 'parentId', 'parentAttemptId', 'agentId', 'attemptId']) {
    assert.deepEqual(check(rows => { rows[5].binding[field] = 'other'; }), {
      matched: false, reason: 'binding', event: 'effect_reconciled',
    });
  }
});

test('requires a distinct child identity and attempt and scoped actors for each event', () => {
  assert.equal(check((_, key) => { key.agentId = key.parentId; }).matched, false);
  assert.equal(check((_, key) => { key.attemptId = key.parentAttemptId; }).matched, false);
  for (const index of [0, 2, 5, 6, 7]) {
    assert.equal(check(rows => { rows[index].actorId = 'wrong-actor'; }).matched, false);
  }
});

test('refuses missing or stale grants, wrong target, and alternate route or session', () => {
  for (const [index, field, value] of [
    [0, 'roleVersion', '2'], [1, 'grantId', 'other-grant'], [1, 'grantEpoch', 2],
    [1, 'routeId', 'other-route'], [1, 'sessionId', 'parent-session'],
    [2, 'grantEpoch', undefined], [2, 'targetId', 'other-draft'], [2, 'operation', 'send'],
    [4, 'sessionId', 'different-session'], [5, 'targetId', 'other-draft'],
  ]) {
    assert.equal(check(rows => { rows[index].data = { ...rows[index].data, [field]: value }; }).matched, false);
  }
});

test('requires dispatch, effect start and child handback before the lease expires', () => {
  for (const index of [1, 2, 6]) {
    assert.equal(check(rows => { for (const row of rows.slice(index)) row.atMs += 1_000; }).matched, false);
  }
  assert.equal(check(rows => { rows[7].atMs = rows[8].atMs = 3_000; }).matched, true);
});

test('refuses unknown delivery, a replay, or a handback disconnected from the confirmed effect', () => {
  for (const change of [
    rows => rows.splice(5, 0, structuredClone(rows[2])),
    rows => { rows[5].kind = 'effect_started'; },
    rows => { rows[5].data.state = 'unknown'; },
    rows => { rows[5].data.effectReceiptId = 'attempt-receipt'; },
    rows => { rows[6].data = { ...rows[6].data, resultSha256: '3'.repeat(64) }; },
    rows => { rows[7].data = { ...rows[7].data, effectId: 'different-effect' }; },
  ]) assert.equal(check(change).matched, false);
});

test('malformed input fails closed and reports contain no working identifiers', () => {
  assert.deepEqual(assessSpecialistRecovery(null, []), { matched: false, reason: 'operator-key' });
  assert.deepEqual(assessSpecialistRecovery(fixture().expected, null), { matched: false, reason: 'coverage' });
  const wrong = check(rows => { rows[0].data = 'private context'; });
  assert.equal(wrong.matched, false);
  assert.doesNotMatch(JSON.stringify(wrong), /private|fixture-grant|tenant-a|specialist-a/);
});

test('refuses contradictory or unrecognized top-level evidence fields', () => {
  assert.deepEqual(check(rows => { rows[5].outcome = 'denied'; }), {
    matched: false, reason: 'record-shape', event: 'effect_reconciled',
  });
  assert.equal(check(rows => { delete rows[0].sequence; }).matched, false);
});
