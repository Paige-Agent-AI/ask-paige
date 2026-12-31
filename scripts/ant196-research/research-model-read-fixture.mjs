import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { marketRevision } from './fixtures.mjs';

const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
export const digest = value => sha(JSON.stringify(value));

export function modelReadFixture(selectionCount = 2) {
  const run = structuredClone(marketRevision);
  run.turnId += '-analysis';
  const candidates = run.reads.filter(attempt => {
    if (attempt.receipt.outcome !== 'ok') return false;
    const details = JSON.parse(attempt.receipt.details);
    return details.truncated === false && details.source_coverage &&
      run.observations.some(observation => observation.sourceId === attempt.sourceId);
  });
  const chosen = candidates.slice(0, selectionCount);
  assert.equal(chosen.length, selectionCount);
  const identity = { turn_id: 'public-research', gateway: 'sovereign', model: 'acquiring-model', actor: 'agent' };
  const completion = { ...identity, timestamp: Math.max(...candidates.map(attempt => attempt.receipt.timestamp)) + 1,
    kind: 'model_turn', tool: 'final_answer', outcome: 'complete', summary: 'I reviewed the original pages.', details: '{}' };
  const selections = chosen.map((attempt, index) => {
    const page = JSON.parse(attempt.receipt.details);
    const url = run.sources.find(source => source.id === attempt.sourceId).url;
    const call_id = `read-${index + 1}`;
    const requested_url_sha256 = sha(new URL(url).href);
    const origin = { call_id, requested_url_sha256 };
    attempt.startReceipt = { ...identity, timestamp: page.retrieved_at_ms,
      kind: 'tool_start', tool: 'read_public_url', outcome: 'started', details: JSON.stringify(origin) };
    attempt.receipt = { ...attempt.receipt, ...identity, details: JSON.stringify({ ...page, model_read: origin }) };
    attempt.completionReceipt = structuredClone(completion);
    return { sourceId: attempt.sourceId, url, access: 'eligible', workId: run.workId,
      acquisitionTurnId: identity.turn_id, receiptSha256: digest(attempt.receipt),
      modelRead: { callId: call_id, gateway: identity.gateway, model: identity.model,
        startSha256: digest(attempt.startReceipt), completionSha256: digest(completion) } };
  });
  const receiving = { workId: run.workId, turnId: run.turnId, consumedAtMs: completion.timestamp + 1, selections };
  return { run, receiving, chosen };
}
