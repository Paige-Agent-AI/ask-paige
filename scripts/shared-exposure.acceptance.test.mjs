// Replay one complete, ordered synthetic receipt trace. Authority and settlement
// labels stand in for verified Finance inputs. This does not prove that those
// inputs are authentic or that separate processes share an admission control.
import assert from 'node:assert/strict';
import test from 'node:test';

const balance = 8_320_000; // Synthetic opening balance in USD micros.
const pool = 'fixture-go-pool';
const actors = new Set(['opencode', 'paige', 'specialist']);

function validateTrace(events) {
  const attempts = new Map();
  let committed = 0;
  let held = 0;
  for (const event of events) {
    assert.equal(event.pool, pool, 'wrong billing pool');
    assert.ok(actors.has(event.actor), 'unattributed caller');
    assert.ok(typeof event.id === 'string' && event.id.length > 0 && event.id.trim() === event.id,
      'invalid attempt round');
    const prior = attempts.get(event.id);
    switch (event.kind) {
      case 'admit': {
        assert.ok(!prior, 'duplicate attempt round');
        assert.ok(Number.isSafeInteger(event.bound) && event.bound > 0, 'invalid charge bound');
        assert.ok(committed + held + event.bound <= balance, 'shared exposure exceeded');
        attempts.set(event.id, { actor: event.actor, bound: event.bound, sent: false });
        held += event.bound;
        break;
      }
      case 'send': {
        assert.ok(prior && prior.actor === event.actor && !prior.sent, 'send lacks a live bound');
        assert.equal(event.authority, 'current-prepaid-only', 'funding or authority unproven');
        assert.equal(event.model, 'deepseek-v4.1-flash', 'wrong model pin');
        prior.sent = true;
        break;
      }
      case 'unknown':
        assert.ok(prior?.sent && !prior.closed && prior.actor === event.actor, 'unbound uncertain outcome');
        break;
      case 'settle': {
        assert.ok(prior?.sent && prior.actor === event.actor && !prior.closed, 'unbound settlement');
        assert.equal(event.proof, 'settled', 'provider usage report cannot release funds');
        assert.ok(Number.isSafeInteger(event.cost) && event.cost >= 0 && event.cost <= prior.bound,
          'settlement outside reserved range');
        held -= prior.bound;
        committed += event.cost;
        prior.closed = true;
        break;
      }
      default:
        assert.fail('unrecognized event');
    }
  }
  return { held, committed };
}

const entry = (kind, id, actor, fields = {}) => ({ kind, id, actor, pool, ...fields });
const admitA = entry('admit', 'a/1', 'opencode', { bound: 5_000_000 });
const admitB = entry('admit', 'b/1', 'paige', { bound: 4_000_000 });
const admitC = entry('admit', 'c/1', 'specialist', { bound: 3_320_000 });
const sendA = entry('send', 'a/1', 'opencode', {
  authority: 'current-prepaid-only',
  model: 'deepseek-v4.1-flash',
});
const unknownA = entry('unknown', 'a/1', 'opencode');
const settleA = entry('settle', 'a/1', 'opencode', { proof: 'settled', cost: 1_230_000 });

test('OpenCode and a specialist can hold exactly the shared limit', () => {
  assert.deepEqual(validateTrace([admitA, sendA, admitC]), { held: balance, committed: 0 });
});
test('two independently affordable attempts cannot both exceed the shared limit', () => {
  assert.doesNotThrow(() => validateTrace([admitB]));
  assert.throws(() => validateTrace([admitA, admitB]), /shared exposure exceeded/);
});
test('a timeout or cancellation with unknown settlement keeps the hold', () => {
  assert.deepEqual(validateTrace([admitA, sendA, unknownA]), { held: 5_000_000, committed: 0 });
  assert.throws(() => validateTrace([admitA, sendA, unknownA, admitB]), /shared exposure exceeded/);
});
test('a provider-reported estimate cannot release the hold', () => {
  assert.throws(() => validateTrace([admitA, sendA, { ...settleA, proof: 'reported' }]), /cannot release/);
});
test('verified final settlement makes only the unused part available to another caller', () => {
  assert.deepEqual(validateTrace([admitA, sendA, unknownA, settleA, admitB]), {
    held: 4_000_000, committed: 1_230_000,
  });
});
test('replaying an already dispatched attempt cannot produce a second send', () => {
  assert.throws(() => validateTrace([admitA, sendA, sendA]), /lacks a live bound/);
  assert.throws(() => validateTrace([admitA, sendA, settleA, admitA]), /duplicate attempt round/);
});
test('cross-caller and cross-pool sends are rejected', () => {
  assert.throws(() => validateTrace([admitA, { ...sendA, actor: 'paige' }]), /lacks a live bound/);
  assert.throws(() => validateTrace([admitA, { ...sendA, pool: 'another-pool' }]), /wrong billing pool/);
});
test('missing, stale, non-prepaid, or mismatched authority rejects a synthetic send', () => {
  assert.throws(() => validateTrace([sendA]), /lacks a live bound/);
  for (const authority of [undefined, 'expired', 'auto-recharge', 'invoiced']) {
    assert.throws(() => validateTrace([admitA, { ...sendA, authority }]), /authority unproven/);
  }
  assert.throws(() => validateTrace([admitA, { ...sendA, model: 'deepseek-v4.1-flash-fast' }]), /wrong model/);
});
test('one actor cannot settle another actor’s send or apply settlement twice', () => {
  assert.throws(() => validateTrace([admitA, sendA, { ...settleA, actor: 'paige' }]), /unbound settlement/);
  assert.throws(() => validateTrace([admitA, sendA, settleA, settleA]), /unbound settlement/);
});
test('missing, blank and object attempt IDs cannot correlate send to admit', () => {
  for (const id of [undefined, '', ' ', { attempt: 'a', round: 1 }]) {
    assert.throws(() => validateTrace([{ ...admitA, id }, { ...sendA, id }]), /invalid attempt round/);
  }
});
