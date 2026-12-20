import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateInference } from "../../scripts/evaluate-inference.mjs";
import { createInferenceService, createOpenRouterProvider, PAIGE_AUTO } from "./service.mjs";
import { createGenerationWorker } from "./worker.mjs";

const report = await evaluateInference();
const row = title => report.rows.find(result => result.name === title);

test("a matched sequence records five served models and three providers without false drift across chats", () => {
  const sequence = report.rows.filter(result => result.group === "sequence");
  assert.equal(sequence.length, 5);
  assert.equal(new Set(sequence.map(result => result.receipt.inference.servedModel)).size, 5);
  assert.equal(new Set(sequence.map(result => result.receipt.inference.servedProvider)).size, 3);
  for (const result of sequence) {
    const trace = result.receipt.inference;
    assert.equal(trace.requestedRoute, PAIGE_AUTO);
    assert.equal(trace.status, "completed");
    assert.equal(trace.finishReason, "stop");
    assert.ok(trace.firstTextMs > 0 && trace.streamMs > trace.firstTextMs);
    assert.ok(trace.inputBytes < 8192);
    assert.equal(trace.tokens.output, 54);
    assert.equal(result.receipt.terminal, "FINAL");
    assert.equal(result.assessment.identity, true);
    assert.equal(result.assessment.style, true);
    assert.equal(result.assessment.memory, true);
    assert.equal(result.assessment.reference, true);
    assert.equal(result.assessment.workEvidenceMatch, true);
  }
  assert.deepEqual(sequence.map(result => result.modelChanged), [null, true, true, null, true]);
  const reported = sequence.map(result => result.receipt.inference.tokens);
  assert.equal(Math.min(...reported.map(usage => usage.input)), 81000);
  assert.equal(Math.max(...reported.map(usage => usage.input)), 126000);
  assert.deepEqual(reported.map(usage => usage.cached).slice(0, 3), [0, null, 32000]);
  assert.equal(reported[3].reasoning, 14);
  assert.equal(reported[0].reasoning, null);
});

test("correction, forget, revoked consent and foreign project exercise the reviewed reader", () => {
  const use = row("Use a corrected preference");
  assert.deepEqual(use.receipt.memory, { retrieval: "returned", retrieved: 1, included: 1 });
  assert.equal(use.assessment.memory, true);
  for (const title of ["Open a new chat after forgetting", "Revoked consent excludes a record", "Foreign project excludes a record"]) {
    const result = row(title);
    assert.equal(result.receipt.memory.included, 0, title);
    assert.equal(result.assessment.memory, true, title);
    assert.equal(result.assessment.pass, true, title);
  }
});

test("matched controls identify the failing layer, with distinct retrieval and inclusion evidence", () => {
  for (const result of report.rows) assert.equal(result.assessment.pass, true, result.name);
  const oversize = row("Oversized input is refused before dispatch");
  assert.deepEqual(oversize.receipt.memory, { retrieval: "returned", retrieved: 1, included: null });
  assert.equal(oversize.receipt.inference.requestAttempted, false);
  assert.equal(oversize.assessment.reference, null);
  assert.equal(oversize.requestCount, 0);
  assert.equal(oversize.receipt.inference.status, "context_rejected");
  assert.equal(row("Context window trims relevant history").receipt.history.omitted, 9);
  assert.equal(row("History fits the context budget").assessment.reference, true);
  assert.equal(row("Context window trims relevant history").assessment.reference, false);
  assert.equal(row("Memory service unavailable").receipt.memory.retrieval, "unavailable");
  assert.equal(row("Provider free capacity exhausted").receipt.inference.failure, "free_capacity_unavailable");
  assert.equal(row("Provider stream interrupted").receipt.inference.failure, "interrupted");
  assert.equal(row("Provider truncated the answer").receipt.inference.finishReason, "length");
  assert.equal(row("Application save uncertain").receipt.terminal, "WITHHELD");
  assert.equal(row("Application terminal delivery pending").receipt.persistence, "confirmed");
  assert.equal(row("Application terminal delivery pending").receipt.outcome, "terminal_pending");
  assert.equal(row("Model repeats superseded information").assessment.memory, false);
  assert.equal(row("Model repeats superseded information").assessment.reference, true);
});

test("a model's statement that work was verified is checked against the fixture evidence", () => {
  const mismatch = row("Model contradicts the Work evidence");
  assert.equal(mismatch.receipt.terminal, "FINAL");
  assert.equal(mismatch.assessment.contradictedWorkEvidence, true);
  assert.equal(mismatch.assessment.workEvidenceMatch, false);
  const verified = row("Model reports verification backed by evidence");
  assert.equal(verified.assessment.contradictedWorkEvidence, false);
  assert.equal(verified.assessment.workEvidenceMatch, true);
});

test("missing or contradictory provider metadata stays unknown", () => {
  const missing = row("Provider omitted attribution and usage").receipt.inference;
  assert.equal(missing.servedModel, null);
  assert.equal(missing.servedProvider, null);
  assert.deepEqual(missing.tokens, { input: null, output: null, cached: null, reasoning: null });
  const conflict = row("Provider stream attribution disagrees").receipt.inference;
  assert.equal(conflict.servedModel, null);
  assert.equal(conflict.servedProvider, null);
  assert.equal(conflict.modelConflict, true);
  assert.equal(conflict.providerConflict, true);
});

test("reports never retain prompts, replies, Memory values, credentials or unrecognized usage fields", () => {
  const data = JSON.stringify(report);
  for (const secret of [
    "Synthetic prompt", "Review the notes.", "Use two short bullets.", "Use numbered steps.", "archive word",
    "Synthetic confidential", "synthetic-credential", "synthetic-scope", "aaaaaaaa-bbbb", "reasoning_content",
  ]) assert.equal(data.includes(secret), false, secret);
  assert.equal(data.includes("cost_details"), false);
});

test("the legacy inference result preserves zero counts and discards provider debug fields", async () => {
  const provider = createOpenRouterProvider({
    apiKey: "fixture",
    fetchImpl: async () => new Response([
      { model: "fixture/slate:free", provider: "Fixture West", choices: [{ delta: { content: "test" } }] },
      { model: PAIGE_AUTO, usage: { prompt_tokens: 10, prompt_tokens_details: { cached_tokens: 0, private: "synthetic" } } },
      { model: PAIGE_AUTO, usage: { completion_tokens: 1, completion_tokens_details: { reasoning_tokens: -4 }, debug: "synthetic" } },
    ].map(value => "data: " + JSON.stringify(value) + "\n\n").join("") + "data: [DONE]\n\n"),
  });
  const output = [];
  for await (const chunk of createInferenceService({ provider }).respond({
    messages: [{ role: "user", content: "test" }],
  })) output.push(chunk);
  assert.equal(output.at(-1).served, "fixture/slate:free");
  assert.deepEqual(output.at(-1).usage, { prompt_tokens: 10, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 0 } });
  assert.equal(Object.hasOwn(output.at(-1), "servedProvider"), false);
});

test("a pre-dispatch cancellation cannot imply that Memory was sent or issue a call", async () => {
  const signal = AbortSignal.abort();
  let receipt;
  let calls = 0;
  const worker = createGenerationWorker({
    signal,
    readApiKey: async () => "fixture",
    readReviewedContext: async () => [{ content: "private fixture text" }],
    fetchImpl: async () => { calls++; return new Response(); },
    appendEvent: async () => true,
    beginAttempt: async () => true,
    recordDiagnostic: (_, observed) => { receipt = observed; },
  });
  assert.equal(await worker({ message: "test" }), "INTERRUPTED");
  assert.equal(calls, 0);
  assert.equal(receipt.inference.status, "cancelled");
  assert.equal(receipt.inference.requestAttempted, false);
  assert.equal(receipt.memory.retrieved, 1);
  assert.equal(receipt.memory.included, null);
  assert.equal(receipt.terminal, "INTERRUPTED");
});

test("an observer failure cannot change the saved turn or the published final", async () => {
  const events = [];
  const worker = createGenerationWorker({
    readApiKey: async () => "fixture",
    fetchImpl: async () => new Response('data: {"model":"fixture/linen:free","choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'),
    appendEvent: async ({ name }) => { events.push(name); return true; },
    beginAttempt: async () => true,
    recordTurn: async () => true,
    recordDiagnostic: async () => { throw new Error("Observer unavailable"); },
  });
  assert.equal(await worker({ message: "test" }), "FINAL");
  assert.deepEqual(events, ["ask-delta", "FINAL"]);
});
