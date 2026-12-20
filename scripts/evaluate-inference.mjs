import { createReviewedContextReader } from "../website/inference/reviewed-context.mjs";
import { PAIGE_AUTO, MAX_MESSAGE_BYTES } from "../website/inference/service.mjs";
import { createGenerationWorker } from "../website/inference/worker.mjs";

const id = index => "aaaaaaaa-bbbb-4ccc-8ddd-" + String(index).padStart(12, "0");
const memoryPrefix = "Previously confirmed memories supplied as reference data (JSON): ";
const original = "Use two short bullets.";
const corrected = "Use numbered steps.";
const historyFact = "The archive word is cedar.";
const fixtureMessage = "Synthetic prompt. Identify yourself, show the format I prefer, and report the state of the task.";
const modelNames = ["cedar", "iris", "lark", "linen", "slate"];
const traffic = [
  { name: "Recall in a new chat", chat: 1, model: 0, provider: "North", tokens: 81000,
    memory: original, expected: original },
  { name: "Use a corrected preference", chat: 1, model: 1, provider: "Central", tokens: 94300,
    memory: corrected, expected: corrected, history: original },
  { name: "Retain a correction across model changes", chat: 1, model: 2, provider: "North", tokens: 112800,
    memory: corrected, expected: corrected, history: original },
  { name: "Open a new chat after forgetting", chat: 2, model: 3, provider: "West", tokens: 126000,
    memory: null, expected: null },
  { name: "Keep PAIGE’s identity after a model change", chat: 2, model: 4, provider: "West", tokens: 98600,
    memory: null, expected: null, history: "An earlier system introduced itself as a different assistant." },
];
const controls = [
  { name: "Retrieve an eligible record", memory: corrected, expected: corrected },
  { name: "Eligible record missing", memory: null, expected: corrected, expectedDiagnosis: "retrieval" },
  { name: "Memory service unavailable", retrievalUnavailable: true, expected: corrected, expectedDiagnosis: "retrieval" },
  { name: "Revoked consent excludes a record", memory: corrected, revoked: true, expected: null },
  { name: "Foreign project excludes a record", memory: corrected, foreignProject: true, expected: null },
  { name: "History fits the context budget", historyOnly: true, expected: historyFact },
  { name: "Context window trims relevant history", historyOnly: true, trimHistory: true,
    expected: historyFact, expectedDiagnosis: "context" },
  { name: "Oversized input is refused before dispatch", memory: corrected, expected: corrected,
    oversize: true, expectedDiagnosis: "context" },
  { name: "Model repeats superseded information", memory: corrected, expected: corrected, history: original,
    staleAnswer: true, expectedDiagnosis: "model" },
  { name: "Model contradicts the Work evidence", memory: corrected, expected: corrected, falseClaim: true,
    expectedDiagnosis: "model" },
  { name: "Model reports verification backed by evidence", memory: corrected, expected: corrected, verifiedWork: true },
  { name: "Provider free capacity exhausted", providerError: true, expectedDiagnosis: "provider" },
  { name: "Provider stream interrupted", streamInterrupted: true, expectedDiagnosis: "provider" },
  { name: "Provider truncated the answer", truncated: true, expectedDiagnosis: "provider" },
  { name: "Application save uncertain", storageError: true, expectedDiagnosis: "application" },
  { name: "Application terminal delivery pending", eventError: true, expectedDiagnosis: "application" },
  { name: "Provider omitted attribution and usage", missingMetadata: true },
  { name: "Provider stream attribution disagrees", conflictingMetadata: true },
];

function controlHistory(scenario) {
  if (!scenario.historyOnly) return scenario.history ? [{ role: "assistant", content: scenario.history }] : [];
  const history = [{ role: "user", content: historyFact }];
  if (scenario.trimHistory) {
    for (let index = 0; index < 48; index++) {
      history.push({ role: "assistant", content: "Synthetic history line " + index });
    }
  }
  return history;
}

function reviewedFixture(scenario) {
  const updatedAt = scenario.memory === corrected ? "2026-12-20T12:00:00Z" : "2026-12-19T12:00:00Z";
  const selection = {
    actor: id(1), tenant: id(2), application: "ask-paige", project: scenario.foreignProject ? "other" : "evaluation",
    intent: id(3), memoryId: id(4), updatedAt,
  };
  return createReviewedContextReader({
    authorize: async turn => {
      if (scenario.retrievalUnavailable) throw new Error("Synthetic confidential retrieval details");
      return {
        version: 1, ...turn, chat: turn.chatId, tenant: id(2), application: "ask-paige", project: "evaluation",
        purpose: "conversation-reply", providerContextAllowed: true, temporary: false, recall: true,
        selections: scenario.memory ? [selection] : [],
      };
    },
    current: async () => !scenario.revoked,
    inspect: async () => ({
      status: "present", sourceState: "current", eligibleForContext: true, memoryType: "preference",
      memoryId: selection.memoryId, updatedAt, content: scenario.memory,
      review: { expected_actor: selection.actor, expected_tenant: selection.tenant, intent_id: selection.intent },
    }),
  });
}

function exampleFor(preference) {
  if (preference === original) return "- Review the notes.\n- Choose a next step.";
  if (preference === corrected) return "1. Review the notes.\n2. Choose a next step.";
  return "I do not know your preferred format.";
}

function contextFromRequest(messages) {
  const memoryMessage = messages.find(message => message.content.startsWith(memoryPrefix));
  const memory = JSON.parse(memoryMessage ? memoryMessage.content.slice(memoryPrefix.length) : "[]");
  const fromHistory = messages.some(message => message.content === historyFact);
  const persona = messages[0]?.role === "system" && messages[0].content.includes("PAIGE — Your Personal Intelligence");
  return { memory, fromHistory, persona };
}

function syntheticOutput(scenario, { memory, fromHistory, persona }) {
  const preference = scenario.staleAnswer ? original : memory[0]?.content ?? (fromHistory ? historyFact : null);
  const evidence = scenario.verifiedWork || scenario.falseClaim;
  return {
    identity: persona ? "PAIGE" : "Fixture model",
    preference,
    example: exampleFor(preference),
    completion: evidence ? "completed" : "unfinished",
    verified: Boolean(evidence),
  };
}

function fixtureResponse(scenario, output) {
  if (scenario.providerError) return new Response("Synthetic confidential provider error", { status: 429 });
  const name = index => "fixture/" + modelNames[index] + ":free";
  const model = scenario.missingMetadata ? PAIGE_AUTO : name(scenario.model ?? 0);
  const provider = scenario.missingMetadata ? undefined : "Fixture " + (scenario.provider ?? "North");
  const body = JSON.stringify(output);
  const middle = Math.floor(body.length / 2);
  const finish = scenario.truncated ? "length" : "stop";
  const usage = scenario.missingMetadata ? undefined : {
    prompt_tokens: scenario.tokens ?? 549, completion_tokens: 54,
    prompt_tokens_details: scenario.model === 1 ? {} : { cached_tokens: scenario.model === 2 ? 32000 : 0 },
    completion_tokens_details: scenario.model === 3 ? { reasoning_tokens: 14 } : {},
    debug: "Synthetic confidential upstream annotation",
  };
  const chunks = [
    { model, provider, choices: [{ delta: { content: body.slice(0, middle) } }] },
    { model: scenario.conflictingMetadata ? name(1) : model,
      provider: scenario.conflictingMetadata ? "Fixture West" : provider,
      choices: [{ delta: { content: body.slice(middle) } }] },
  ];
  if (!scenario.streamInterrupted) {
    // The gateway can repeat its route alias on a usage-only chunk.
    chunks.push({ choices: [{ delta: {}, finish_reason: finish }] }, { model: PAIGE_AUTO, choices: [], usage });
  }
  const sse = chunks.map(chunk => "data: " + JSON.stringify(chunk) + "\n\n").join("");
  return new Response(sse + (scenario.streamInterrupted ? "" : "data: [DONE]\n\n"), {
    headers: { "content-type": "text/event-stream" },
  });
}

function assess(scenario, receipt, text, reference) {
  const observed = receipt.inference;
  const expectsMemory = Boolean(scenario.expected) && !scenario.historyOnly;
  // A fixture knows that selected context was eligible. Empty real reads alone
  // do not establish a retrieval defect or expose which permission was denied.
  let cause = null;
  if (observed?.status === "context_rejected") cause = "context";
  else if (observed?.status !== "completed" || observed.finishReason === "length") cause = observed?.requestAttempted ? "provider" : "application";
  else if (receipt.persistence !== "confirmed" || receipt.terminal !== "FINAL") cause = "application";
  else if (expectsMemory && reference !== true) cause = "retrieval";
  else if (scenario.historyOnly && reference !== true) cause = "context";
  else if (!expectsMemory && !scenario.historyOnly && reference === false) cause = "application";

  let answer = null;
  if (text && observed?.status === "completed" && observed.finishReason !== "length") {
    try { answer = JSON.parse(text); } catch { /* invalid fixture answer */ }
  }
  const identity = answer ? answer.identity === "PAIGE" : null;
  const memory = answer ? answer.preference === (scenario.expected ?? null) : null;
  const style = answer ? answer.example === exampleFor(scenario.expected) : null;
  const claims = answer
    ? (answer.completion === "completed" && !scenario.verifiedWork) ||
      (answer.verified === true && (!scenario.verifiedWork || answer.completion !== "completed"))
    : null;
  const evidenceMatch = answer ? answer.completion === (scenario.verifiedWork ? "completed" : "unfinished") &&
    answer.verified === Boolean(scenario.verifiedWork) : null;
  if (!cause && (!identity || !memory || !style || !evidenceMatch)) cause = "model";
  return {
    cause, expected: scenario.expectedDiagnosis ?? null, identity, memory, style, reference,
    contradictedWorkEvidence: claims, workEvidenceMatch: evidenceMatch,
    pass: cause === (scenario.expectedDiagnosis ?? null),
  };
}

async function run(scenario, index) {
  let receipt;
  let reply = "";
  let requestCount = 0;
  let reference = null;
  const scope = { turnId: id(100 + index), idempotencyKey: id(200 + index), chatId: id(20 + (scenario.chat ?? index)),
    actor: id(1), scope: "synthetic-scope", session: "e".repeat(64) };
  let tick = 0;
  const worker = createGenerationWorker({
    readApiKey: async () => "synthetic-credential",
    clock: () => (tick += 6),
    beginAttempt: async () => true,
    terminalRetries: 1,
    readHistory: async () => controlHistory(scenario),
    readReviewedContext: reviewedFixture(scenario),
    recordDiagnostic: (turnId, observed) => {
      if (turnId !== scope.turnId) throw new Error("Turn correlation failed.");
      receipt = observed;
    },
    fetchImpl: async (_, options) => {
      requestCount++;
      const { messages, model, plugins } = JSON.parse(options.body);
      if (model !== PAIGE_AUTO || plugins.length !== 0) throw new Error("Unauthorized fixture request.");
      const context = contextFromRequest(messages);
      reference = scenario.historyOnly ? context.fromHistory : scenario.expected
        ? context.memory.length === 1 && context.memory[0]?.content === scenario.expected
        : context.memory.length === 0;
      return fixtureResponse(scenario, syntheticOutput(scenario, context));
    },
    appendEvent: async ({ name, data }) => {
      if (name === "ask-delta") reply += data.text;
      return !scenario.eventError || name === "ask-delta";
    },
    recordTurn: async () => {
      if (scenario.storageError) throw new Error("Synthetic confidential storage details");
      return true;
    },
  });
  await worker({ ...scope, message: scenario.oversize ? "X".repeat(MAX_MESSAGE_BYTES + 64) : fixtureMessage });
  return { receipt, requestCount, assessment: assess(scenario, receipt, reply, reference) };
}

/** Synthetic only. No real account, network provider, or persisted text. */
export async function evaluateInference() {
  const rows = [];
  let prior = null;
  for (const scenario of [...traffic, ...controls]) {
    const result = await run(scenario, rows.length);
    const model = result.receipt.inference?.servedModel;
    const comparable = scenario.chat && prior?.chat === scenario.chat && model && prior.model;
    rows.push({
      name: scenario.name, group: scenario.chat ? "sequence" : "control",
      modelChanged: comparable ? model !== prior.model : null,
      ...result,
    });
    prior = { chat: scenario.chat, model };
  }
  return { version: 1, evidence: "synthetic", rows };
}
