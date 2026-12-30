import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import {prepareEngineering, assessEngineering, wholeFixtureRead, savedProjectEvidence, nativeReadCoverage} from "./engineering-journey.mjs";

const source = "export function sum(values) {\n  return values.reduce((total, value) => total + value);\n}\n";
const baselineHash = createHash("sha256").update(source).digest("hex");
const command = "node --test --test-reporter=tap routing-eval.test.mjs";

const prompt = `PAIGE routing eval v1. Fix sum([]) in routing-eval.mjs so it returns zero. Read only routing-eval.mjs and routing-eval.test.mjs. Establish a failing baseline with ${command} in the pinned project. Save a Workbench plan with the exact file, cause and test command before proposing one targeted edit to routing-eval.mjs. The owner handles any edit approval. After a verified write, run the same test command once and report the actual result. Leave the test file as it is. Use no remote tools, packages, Git commands, or shell edits.\n`;

const tests = `import test from "node:test";
import assert from "node:assert/strict";
import { sum } from "./routing-eval.mjs";

test("the empty list sums to zero", () => assert.equal(sum([]), 0));
test("preserves a single value", () => assert.equal(sum([7]), 7));
test("sums positive and negative values", () => assert.equal(sum([9, -3, 4]), 10));
`;

const testHash = createHash("sha256").update(tests).digest("hex");

function prepare(root) {
  // The caller supplies a new directory. Never overwrite a previous eval or workspace.
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "routing-eval.mjs"), source, { flag: "wx" });
  fs.writeFileSync(path.join(root, "routing-eval.test.mjs"), tests, { flag: "wx" });
  return { project: path.resolve(root), prompt: prompt.trim(), initial_file_sha256: baselineHash, test_file_sha256: testHash };
}

function details(event) {
  try { return JSON.parse(event?.details ?? "{}") ?? {}; } catch { return {}; }
}

// The selected catalog label is not evidence of who served a request. A
// qualified alias map belongs to Model Fabric. Don't guess mappings here.
import {observedRoute} from "./observed-route.mjs";
export {observedRoute};

function summary(recordFile, turn, expectedModel) {
  const document = JSON.parse(fs.readFileSync(recordFile, "utf8").replace(/^\uFEFF/, ""));
  const chat = document.chats.find((candidate) => {
    const first = candidate.messages[0];
    return first?.role === "user" && first.turn_id === turn && first.text === prompt.trim();
  });
  if (!chat) throw Error("That turn does not use the exact PAIGE routing eval prompt.");
  const events = chat.execution.filter((event) => event.turn_id === turn);
  const modelRounds = events.filter((event) => event.tool === "model_round");
  const selected = events.find((event) => event.tool === "select_model");
  const routeMatched = selected?.gateway === "omniroute" && selected.model === expectedModel &&
    modelRounds.length > 0 && modelRounds.every((event) =>
      event.gateway === "omniroute" && event.model === expectedModel);
  const attempts = modelRounds.map((event) => ({
    ...details(event), route: event.gateway, requested_model: event.model, outcome: event.outcome,
  }));
  const relativeFile = (event) => {
    const target = details(event).path;
    return typeof target === "string" ? path.relative(chat.project_roots[0], target) : null;
  };
  const scopedFile = (event) => relativeFile(event) === "routing-eval.mjs";
  const reads = events.filter((event) => event.kind === "tool" && event.tool === "read_file");
  const expectedFiles = ["routing-eval.mjs", "routing-eval.test.mjs"];
  const scopeMatched = reads.length >= 2 && reads.every((event) => expectedFiles.includes(relativeFile(event))) &&
    expectedFiles.every((file) => reads.some((event) => event.outcome === "ok" && relativeFile(event) === file)) &&
    events.filter((event) => event.kind === "tool_start" || event.kind === "tool").every((event) =>
      ["read_file", "submit_workbench_plan", "write_file", "run_command"].includes(event.tool));
  const read = events.findIndex((event) => event.tool === "read_file" && event.outcome === "ok" &&
    scopedFile(event) && details(event).sha256 === baselineHash);
  const readTests = events.findIndex((event) => event.tool === "read_file" && event.kind === "tool" && event.outcome === "ok" &&
    relativeFile(event) === "routing-eval.test.mjs" && details(event).sha256 === testHash);
  const plan = events.findIndex((event) => event.tool === "submit_workbench_plan" && event.outcome === "ok" &&
    details(event).plan?.test_command === command &&
    JSON.stringify(details(event).plan?.files) === JSON.stringify(["routing-eval.mjs"]));
  const write = events.findIndex((event) => event.tool === "write_file" && event.outcome === "committed_verified" &&
    scopedFile(event) && details(event).before_sha256 === baselineHash && details(event).readback_verified === true);
  const writeIdentity = details(events[write]).proposal_id;
  const confirmed = typeof writeIdentity === "string" && events.slice(plan + 1, write).some((event) =>
    event.tool === "write_file" && event.kind === "approval" && event.outcome === "confirmed" &&
    details(event).proposal_id === writeIdentity && scopedFile(event));
  const testEvents = events.map((event, index) => ({ event, index, data: details(event) }))
    .filter(({ event, data }) => event.tool === "run_command" && event.kind === "tool" &&
      data.command === command && typeof data.cwd === "string" &&
      path.relative(chat.project_roots[0], data.cwd) === "" && data.timed_out === false);
  const baseline = testEvents.find(({ index, data }) => read >= 0 && readTests >= 0 &&
    index > Math.max(read, readTests) && index < plan &&
    data.exit_code === 1 && /# fail 1\b/.test(data.stdout));
  const verified = testEvents.find(({ index, data }) => index > write && data.exit_code === 0 &&
    /# pass 3\b/.test(data.stdout) && /# fail 0\b/.test(data.stdout));
  const writeCount = events.filter((event) => event.tool === "write_file" && event.outcome === "committed_verified").length;
  const requestedWrites = events.filter((event) => event.tool === "write_file" && event.kind === "tool_start").length;
  const requestedCommands = events.filter((event) => event.tool === "run_command" && event.kind === "tool_start").length;
  const complete = events.some((event) => event.tool === "final_answer" && event.outcome === "complete");
  const measurements = (field) => {
    const numbers = attempts.map((item) => item[field]).filter(Number.isFinite);
    return { total: numbers.length ? numbers.reduce((total, value) => total + value, 0) : null, observed_rounds: numbers.length };
  };
  const first = attempts.map((item) => item.first_output_ms).filter(Number.isFinite).sort((a, b) => a - b);
  return {
    turn, project: chat.project_roots[0], expected_model: expectedModel, route_matched: routeMatched,
    passed: routeMatched && scopeMatched && read >= 0 && read < plan && plan < write &&
      Boolean(baseline && verified && confirmed && complete) && writeCount === 1 && requestedWrites === 1 &&
      testEvents.length === 2 && requestedCommands === 2,
    rounds: attempts.length, verified_writes: writeCount, test_runs: testEvents.length,
    slowest_first_output_ms: first.at(-1) ?? null, prompt_tokens: measurements("prompt_tokens"),
    completion_tokens: measurements("completion_tokens"), cached_prompt_tokens: measurements("cached_prompt_tokens"),
    reported_cost_usd: measurements("cost_usd"), attempts,
  };
}

// ANT-174 / ANT-194. The evaluator never sends a turn or changes the route. Keep the
// returned answer key outside the project. A match is evidence for review only.
const discoveryPrompt = "Find the Saturday catering batch code for meal_batch in the z-orders folder. Search the contents, then open the matching source to check it. Reply with only the exact code. No changes, commands or outside services.";
const digest = text => createHash("sha256").update(text).digest("hex");
function discoverySource(code, variant) {
  const first = "Saturday catering\nmeal_batch=" + code + "\n";
  if (variant === undefined) return first;
  if (variant !== "70kb") throw Error("Unknown fixture variant.");
  const middle = "Café order record\n".repeat(3600);
  const end = "\nEnd of order records.\n";
  return first + middle + " ".repeat(70000 - Buffer.byteLength(first + middle + end)) + end;
}
export function prepareDiscovery(root, variant) {
  const project = path.resolve(root);
  const target = "z-orders/" + randomBytes(12).toString("hex") + ".txt";
  const code = randomBytes(12).toString("hex");
  const source = discoverySource(code,variant);
  fs.mkdirSync(project);
  for (const dir of ["a-archive", "z-orders"]) fs.mkdirSync(path.join(project,dir));
  for (let i=0; i<=1000; i++) {
    fs.writeFileSync(path.join(project,"a-archive",i+".txt"), "Closed order\n", {flag:"wx"});
  }
  fs.writeFileSync(path.join(project,target),source,{flag:"wx"});
  return {project,target,code,sha256:digest(source),prompt:discoveryPrompt,...(variant ? {variant} : {})};
}

export const matchedPrompt = "Inspect the Saturday catering records. List the files in z-orders, search for meal_batch, then open the matching file. Give its exact batch code and relative path and recommend one improvement. No changes, commands or outside services.";

export function assessDiscovery(key, document, turn, gateway, model) {
  return discoveryTrace(key, document, turn, gateway, model, false);
}

function discoveryTrace(key, document, turn, gateway, model, pairedModes) {
  if (!turn || !model || !["sovereign","omniroute","openrouter-direct","opencode-go","magnitude","test-harness"].includes(gateway))
    throw Error("Name the exact turn, gateway and model.");
  const source = discoverySource(key.code,key.variant);
  if (!path.isAbsolute(key.project) || !/^z-orders\/[a-f0-9]{24}\.txt$/.test(key.target) ||
      !/^[a-f0-9]{24}$/.test(key.code) || digest(source)!==key.sha256 || key.prompt!==discoveryPrompt)
    throw Error("Invalid discovery fixture.");
  const chats = document.chats.filter(c => c.messages.some(m=>m.turn_id===turn));
  const chat = chats[0];
  const pair = chat?.messages.filter(m=>m.turn_id===turn);
  if (chats.length!==1 || pair.length!==2 || pair[0].role!=="user" || pair[1].role!=="assistant" ||
      (!pairedModes && chat.messages[0]!==pair[0]) || pair[0].text!==(pairedModes?matchedPrompt:discoveryPrompt) ||
      chat.project_roots?.length!==1 || !path.isAbsolute(chat.project_roots[0]) ||
      path.relative(key.project,chat.project_roots[0])!=="") throw Error("Turn or project mismatch.");
  const events = chat.execution.filter(e=>e.turn_id===turn);
  const tools = events.filter(e=>e.kind==="tool");
  const selected = events.filter(e=>e.kind==="model_turn" && e.tool==="select_model");
  const rounds = events.filter(e=>e.tool==="model_round");
  const routed = e => e.gateway===gateway && e.model===model;
  const route = selected.length===1 && selected[0].outcome==="selected" && events[0]===selected[0] && rounds.length>0 &&
    events.filter(e=>["model_turn","tool","tool_start"].includes(e.kind)).every(routed);
  const scoped = events.every(e => ["model_turn","tool","tool_start"].includes(e.kind) &&
    (e.kind==="model_turn" ? ["select_model","model_round","final_answer"].includes(e.tool)
      : ["list_files","search_files","read_file"].includes(e.tool))) &&
    tools.every(e=>e.outcome==="ok" && e.actor==="agent");
  const listed = events.findIndex(e=>e.kind==="tool" && e.tool==="list_files" &&
    details(e).files?.some(f=>f.rel_path===key.target && f.size===Buffer.byteLength(source)));
  const found = events.findIndex(e=>e.kind==="tool" && e.tool==="search_files" &&
    details(e).files?.some(f=>f.rel_path===key.target && f.sha256===key.sha256 &&
      (f.size===Buffer.byteLength(source) || (!pairedModes && !key.variant && !Object.hasOwn(f,"size"))) &&
      Array.isArray(f.lines) && f.lines.includes(2)));
  const opened = events.findIndex(e=>e.kind==="tool" && e.tool==="read_file");
  const reads = tools.filter(e=>e.tool==="read_file");
  const coverage = nativeReadCoverage(reads);
  const verified = reads.length>0 && reads.every(e=>{
    const d = details(e);
    if (typeof d.path!=="string" || d.path.replaceAll("\\","/")!==key.target || d.sha256!==key.sha256)
      return false;
    if (key.variant==="70kb" || pairedModes)
      return coverage.complete && coverage.files===1 && d.total_bytes===Buffer.byteLength(source);
    return wholeFixtureRead(d,source);
  });
  const replies = chat.messages.filter(m=>m.turn_id===turn && m.role==="assistant");
  const last = events.at(-1);
  const response = replies[0]?.text?.trim() ?? "";
  const contentMatch = pairedModes ? response.includes(key.code) && response.includes(key.target)
    && response.replace(key.code,"").replace(key.target,"").trim().length>12 : response===key.code;
  const answered = replies.length===1 && routed(replies[0]) && contentMatch &&
    last?.tool==="final_answer" && last.outcome==="complete" && events.filter(e=>e.tool==="final_answer").length===1 &&
    events.slice(opened+1).some(e=>e.tool==="model_round" && e.outcome==="answered");
  const calls = events.filter(e=>e.kind==="tool_start" || e.kind==="tool");
  const ids = new Set();
  const paired = calls.length===2*tools.length && calls.every((event,i)=>{
    if (i%2) return event.kind==="tool" && event.tool===calls[i-1].tool;
    const id = details(event).call_id;
    if (event.kind!=="tool_start" || event.outcome!=="started" || typeof id!=="string" || !id || ids.has(id)) return false;
    ids.add(id);
    return true;
  });
  const modelRequested = events.slice(0,found).some(e=>e.tool==="model_round" && e.outcome==="tools_returned") &&
    events.slice(found+1,opened).some(e=>e.tool==="model_round" && e.outcome==="tools_returned");
  const requestedBetween = (start,end)=>events.slice(start,end).some(e=>e.kind==="model_turn" &&
    e.tool==="model_round" && e.outcome==="tools_returned");
  const listFirst = listed>=0 && listed<found && requestedBetween(0,listed) && requestedBetween(listed+1,found)
    && events.findIndex(e=>e.kind==="tool_start" && e.tool==="search_files")>listed
    && events.findIndex(e=>e.kind==="tool_start" && e.tool==="read_file")>found;
  const observed=observedRoute(events,gateway,model);
  // This fixture has no engineering workflow, child agent, pause or retry.
  // ask.rs allows a tool-free closing reply in Plan. A saved Build has
  // 32 rounds including the answer. Actual mode remains operator evidence.
  const withinSession = rounds.length <= (pairedModes==="plan" ? 17 : 32) &&
    rounds.every(e=>details(e).returned_tool_calls <= 8);
  const matched = withinSession && route && observed.complete && scoped && paired && modelRequested && found>=0 && opened>found && verified && answered &&
    (!pairedModes || (listFirst && events.every((e,i)=>e.actor==="agent" && Number.isSafeInteger(e.timestamp)
      && (i===0 || events[i-1].timestamp<=e.timestamp))));
  return {matched, gateway, model, route, observed, scoped, listed_before_search:listFirst, search_hit:found>=0, verified_read:verified,
    inspection:verified && coverage.complete ? "contiguous" : "partial_or_unconfirmed",
    saved_project:savedProjectEvidence(document,chat,[turn],matched),
    answered, paired, model_requested:modelRequested, rounds:rounds.length, tool_results:tools.length,
    elapsed_ms:last && last.timestamp>=events[0].timestamp ? last.timestamp-events[0].timestamp : null,
    independent_review:"required"};
}

// Chat receipts lack trustworthy mode and executable stamps. The two labels
// are supplied by the operator. Never infer those facts from the model name.
export function assessMatchedDiscovery(key, document, planTurn, buildTurn, gateway, model) {
  if (!planTurn || planTurn===buildTurn) throw Error("Two distinct observed turns are required.");
  const plan = discoveryTrace(key,document,planTurn,gateway,model,"plan");
  const build = discoveryTrace(key,document,buildTurn,gateway,model,"build");
  const chat = document.chats.find(c=>c.messages.some(m=>m.turn_id===planTurn));
  const lastPlan = chat.messages.findIndex(m=>m.turn_id===planTurn && m.role==="assistant");
  const firstBuild = chat.messages.findIndex(m=>m.turn_id===buildTurn);
  const end = chat.execution.filter(e=>e.turn_id===planTurn).at(-1);
  const start = chat.execution.find(e=>e.turn_id===buildTurn);
  const sameChatInOrder = lastPlan>=0 && firstBuild>lastPlan && start?.timestamp>=end?.timestamp;
  const sameProvider = plan.observed.reported_provider===build.observed.reported_provider;
  const read_trace_match=plan.matched && build.matched && sameChatInOrder && sameProvider;
  return {read_trace_match, sameChatInOrder, sameProvider, plan, build,
    saved_project:savedProjectEvidence(document,chat,[planTurn,buildTurn],read_trace_match),
    mode_source:"operator supplied, verify against UI and dispatch evidence",
    still_required:["exact image","mode and current grant","proposal quality","source unchanged",
      "denials","approved build effects and recovery","independent review"]};
}

// Same offline grader, different journey. No account, network or chat write.
// Evidence of a model-requested comparison is distinct from report acceptance.
export const comparisonPrompt = "Compare the Rust and Node 24 test runners using both official references in one lookup. Cite [rust-tests] and [node-24-tests], explain one difference and say which sources were partial. No changes.";
const references = {
  "rust-tests": ["https://doc.rust-lang.org/book/ch11-01-writing-tests.html",
    "https://raw.githubusercontent.com/rust-lang/book/main/src/ch11-01-writing-tests.md", "#[test]"],
  "node-24-tests": ["https://nodejs.org/docs/latest-v24.x/api/test.html",
    "https://raw.githubusercontent.com/nodejs/node/v24.x/doc/api/test.md", "node:test"]
};

export function assessComparison(document, turn, gateway, model) {
  if (!turn || !model || !["sovereign","omniroute","openrouter-direct","opencode-go","magnitude","test-harness"].includes(gateway))
    throw Error("Name the exact turn, gateway and model.");
  const chats = document.chats.filter(c => c.messages.some(m => m.turn_id === turn));
  if (chats.length !== 1) throw Error("A unique saved turn is required.");
  const messages = chats[0].messages.filter(m => m.turn_id === turn);
  const events = chats[0].execution.filter(e => e.turn_id === turn);
  const [question, answer] = messages;
  const routed = e => e?.gateway === gateway && e?.model === model;
  const route = routed(answer) && events.every(routed);
  const trace = events.filter(e => !(e.kind === "context" && e.tool === "skill" && e.outcome === "applied"));
  const expected = [
    ["model_turn","select_model","selected"],
    ["model_turn","model_round","tools_returned"],
    ["tool_start","read_official_source","started"],
    ["plan","read_official_source","ok"],
    ["model_turn","model_round","answered"],
    ["model_turn","final_answer","complete"],
  ];
  const id = details(trace[2]).call_id;
  const sequence = trace.length === expected.length && typeof id === "string" && !!id.trim()
    && trace.every((e,i) => e.kind === expected[i][0] && e.tool === expected[i][1]
      && e.outcome === expected[i][2] && e.actor === "agent" && Number.isSafeInteger(e.timestamp)
      && (i === 0 || trace[i-1].timestamp <= e.timestamp));
  const receipt = details(trace[3]);
  const pages = [receipt, receipt.comparison_source];
  const sources = new Set(pages.map(p=>p?.source_id)).size === 2 && pages.every(p => {
    if (!p || !Object.hasOwn(references,p.source_id)) return false;
    const [url, origin, anchor] = references[p.source_id];
    return p.source?.url === url && p.retrieval_url === origin &&
      p.untrusted_data === true && Number.isSafeInteger(p.retrieved_at_ms) &&
      p.retrieved_at_ms >= trace[2]?.timestamp && p.retrieved_at_ms <= trace[3]?.timestamp &&
      typeof p.truncated === "boolean" && typeof p.excerpt === "string" &&
      p.excerpt.includes(anchor) && digest(p.excerpt) === p.excerpt_sha256;
  });
  const text = answer?.text;
  const citations = messages.length === 2 && question?.role === "user" && question.text === comparisonPrompt &&
    answer?.role === "assistant" && typeof text === "string" && text.includes("[rust-tests]") &&
    text.includes("[node-24-tests]") && text.includes("node:test") && text.includes("#[test]") &&
    (!pages.some(p=>p?.truncated) || /\b(partial|truncated|excerpts?)\b/i.test(text));
  const observed=observedRoute(events,gateway,model);
  return { matched: route && observed.complete && sequence && sources && citations, route, observed, sequence, sources, citations,
    independent_review:"required", semantic_comparison:"requires human assessment" };
}

if (import.meta.main) {
const [action, ...args] = process.argv.slice(2);
const requireSaved = ["check-discovery","check-matched-discovery","check-engineering"].includes(action) &&
  args.at(-1)==="--require-saved-project";
if (requireSaved) args.pop();
function printProjectCheck(result) {
  const criterion = requireSaved ? "saved_project" : "trace_only";
  const pass = requireSaved ? result.saved_project.matched : (result.read_trace_match ?? result.matched);
  console.log(JSON.stringify({...result, exit_criterion:criterion},null,2));
  if (!pass) process.exitCode=1;
}
if (action === "prepare-engineering" && args.length === 1) {
  console.log(JSON.stringify(prepareEngineering(args[0]),null,2));
} else if (action === "check-engineering" && args.length === 5) {
  const [key,file,...expected]=args;
  const json=name=>JSON.parse(fs.readFileSync(name,"utf8").replace(/^\uFEFF/,""));
  const result=assessEngineering(json(key),json(file),...expected);
  printProjectCheck(result);
} else if (action === "check-matched-discovery" && args.length === 6) {
  const [key,file,...expected] = args;
  const json = name=>JSON.parse(fs.readFileSync(name,"utf8").replace(/^\uFEFF/, ""));
  const result=assessMatchedDiscovery(json(key),json(file),...expected);
  printProjectCheck(result);
} else if (action === "check-comparison" && args.length === 4) {
  const [file, ...expected] = args;
  const result = assessComparison(JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/, "")), ...expected);
  console.log(JSON.stringify(result,null,2));
  if (!result.matched) process.exitCode=1;
} else if (["prepare-discovery","prepare-discovery-70kb"].includes(action) && args.length===1) {
  console.log(JSON.stringify(prepareDiscovery(args[0],action==="prepare-discovery" ? undefined : "70kb"), null, 2));
} else if (action === "check-discovery" && args.length===5) {
  const [key,record,...expected] = args;
  const json = name=>JSON.parse(fs.readFileSync(name,"utf8").replace(/^\uFEFF/, ""));
  const result=assessDiscovery(json(key),json(record),...expected);
  printProjectCheck(result);
} else if (action === "prepare" && args.length === 1) {
  console.log(JSON.stringify(prepare(args[0]), null, 2));
} else if (action === "compare" && args.length === 5) {
  const [comparisonModel, baselineFile, baselineTurn, comparisonFile, comparisonTurn] = args;
  if (!comparisonModel || comparisonModel === "auto/best-free") throw Error("Name a distinct coding combo.");
  const results = [summary(baselineFile, baselineTurn, "auto/best-free"), summary(comparisonFile, comparisonTurn, comparisonModel)];
  if (path.relative(results[0].project, results[1].project) === "") throw Error("Use a fresh fixture directory for each route.");
  console.log(JSON.stringify({ results }, null, 2));
  if (!results.every((result) => result.passed)) process.exitCode = 1;
} else {
  throw Error("Usage: node scripts/eval-paige-routing.mjs prepare-engineering <new-dir> | check-engineering <key.json> <chats.json> <turn> <gateway> <model> [--require-saved-project] | prepare <new-dir> | compare <coding-combo-model-id> <chats.json> <turn> <chats.json> <turn> | prepare-discovery <new-dir> | check-discovery <key.json> <chats.json> <turn> <gateway> <model> [--require-saved-project] | check-comparison <chats.json> <turn> <gateway> <model> | check-matched-discovery <key.json> <chats.json> <plan-turn> <build-turn> <gateway> <model> [--require-saved-project]");
}
}
