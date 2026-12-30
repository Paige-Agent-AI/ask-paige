import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { resolveChatIntent } from "../src/conversationIntent.ts";
import { prepareEngineering, assessEngineering } from "./engineering-journey.mjs";

const hash = text => createHash("sha256").update(text).digest("hex");
function fresh(t) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "paige-engineering-"));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  return prepareEngineering(path.join(parent, "seed"));
}

test("writes a reproducible offline crate only at a fresh path", t => {
  const key = fresh(t);
  assert.throws(() => prepareEngineering(key.project), { code: "EEXIST" });
  const read = file => fs.readFileSync(path.join(key.project, file), "utf8");
  assert.equal(hash(read("src/lib.rs")), key.initial_file_sha256);
  assert.equal(hash(read("src/tests.rs")), key.test_file_sha256);
  assert.doesNotMatch(read("Cargo.toml"), /dependencies/);
  assert.equal(key.command, "cargo test --offline --lib");
  assert.equal(fs.existsSync(path.join(key.project, ".git")), false);
});

test("ordinary Build prompt selects Engineering and avoids the composer restrictions", t => {
  const { prompt } = fresh(t);
  assert.deepEqual(resolveChatIntent(prompt, { skills: [], specialists: [], attachments: [] }),
    { kind: "workflow", template: "engineering_v1" });
  // The composer has a second guard after intent resolution. Check the actual
  // regexes without importing the desktop app or evaluating any transcript.
  const screen = fs.readFileSync(new URL("../src/screens/AskPaige.tsx", import.meta.url), "utf8");
  const guard = screen.match(/function engineeringRequest\([^]*?const restricted = ([^]*?);\s*const startsTask/);
  assert.ok(guard, "check the current Build guard");
  const rules = [...guard[1].matchAll(/\/(.+)\/(i?)\.test\(request\)/g)];
  assert.equal(rules.length, 4);
  for (const [, pattern, flags] of rules) assert.doesNotMatch(prompt, new RegExp(pattern, flags));
});

// Synthetic saved chat shaped like the receipts published by ask.rs.
// No code, paths or instructions from a transcript are ever executed.
function sample(t, fromChat = true) {
  const key = fresh(t);
  const { project, command } = key;
  const root = key.workspace_root = path.join(path.dirname(project), "linked");
  key.head = "a".repeat(40);
  const source = fs.readFileSync(path.join(project, "src/lib.rs"), "utf8");
  const tests = fs.readFileSync(path.join(project, "src/tests.rs"), "utf8");
  const fixed = source.replace("items < capacity", "items <= capacity");
  const target = path.join(root, "src/lib.rs");
  const route = { gateway: "sovereign", model: "local-model", turn_id: "build" };
  const common = path.join(project, ".git");
  const execution = [];
  const chat = {
    messages: [{ role: "user", text: key.prompt, turn_id: route.turn_id },
      { role: "assistant", ...route, text: "2 passed and 1 failed, then 3 passed and 0 failed. Owner acceptance pending.\n\nPassing tests confirmed on the reviewed changes. Independent review is pending." }],
    project_roots: [root], execution,
    workflow_runs: [{ template: "engineering_v1", turn_id: "build", requested_at: 1, workspace_root: root,
      worktree: { git_dir: path.join(common, "worktrees/linked"), common_dir: common, head: key.head } }],
  };
  function add(kind, tool, outcome, data) {
    execution.push({ ...route, timestamp: 10 + execution.length, kind, tool, outcome,
      details: JSON.stringify(data), actor: kind === "approval" ? "unknown" : "agent" });
  }
  function start(tool) {
    add("model_turn", "model_round", "tools_returned", { finish_reason: "tool_calls", returned_tool_calls: 1,
      provider: "local", reported_model: "local-model" });
    const call_id = "call-" + execution.length;
    add("tool_start", tool, "started", { call_id });
    return call_id;
  }
  function approve(tool, proposal, preview) {
    add("approval", tool, "awaiting_review", { ...proposal, ...preview, review_id: "review-" + execution.length });
    for (const action of ["awaiting_confirmation", "confirmed"]) add("approval", tool, action, proposal);
    if (tool === "write_file") add("approval", tool, "applying", proposal);
  }
  function run(failure) {
    const call_id = start("run_command");
    approve("run_command", { call_id, proposal_id: call_id, path: root },
      { arguments: { command: "cargo", args: ["test", "--offline", "--lib"], cwd: "." } });
    const result = failure ? "FAILED. 2 passed; 1 failed" : "ok. 3 passed; 0 failed";
    const stdout = ["", "running 3 tests", "test tests::below_capacity ... ok", "test tests::over_capacity ... ok",
      "test tests::exact_capacity ... " + (failure ? "FAILED" : "ok"),
      failure ? "\nfailures:\n\n    tests::exact_capacity\n" : "",
      "test result: " + result + "; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s", ""].join("\n");
    add("tool", "run_command", failure ? "error" : "ok", { command, test_call_id: call_id, cwd: root,
      exit_code: failure ? 101 : 0, stdout, stderr: "", output_redacted: false, output_complete: true,
      timed_out: false, killed: false, cancelled: false });
    return call_id;
  }
  if (fromChat) {
    chat.workflow_runs[0].selected_from_chat = true;
    add("workflow", "workflow_selected", "selected", { template: "engineering_v1", source: "chat_request" });
    Object.assign(execution[0], { gateway: "", model: "", summary: "Selected the workflow from the chat request." });
  }
  add("model_turn", "select_model", "selected", { manual_pin_honored: false });
  const inspected = [];
  for (const [file, content] of [["src/lib.rs", source], ["src/tests.rs", tests]]) {
    start("read_file");
    add("tool", "read_file", "ok", { path: path.join(root, file), sha256: hash(content), content, complete: true,
      size: content.length, start_line: 1, offset_bytes: 0, total_bytes: content.length,
      delivered_bytes: content.length, next_offset_bytes: null });
    inspected.push({ path: file, sha256: hash(content) });
  }
  start("submit_workbench_plan");
  add("plan", "submit_workbench_plan", "ok", { inspected, project: root, sources: [],
    plan: { files: ["src/lib.rs"], test_command: command, research_needed: false,
      goal: "Include equality", approach: "Fix strict comparison", expected_result: "3 tests pass", research_note: "Local only" } });
  run(true);
  const proposal_id = "edit";
  approve("write_file", { path: target, call_id: start("write_file"), proposal_id }, { preview: { before: source, after: fixed } });
  add("tool", "write_file", "committed_verified", { path: target, proposal_id, before_sha256: hash(source),
    after_sha256: hash(fixed), readback_verified: true, bytes_written: fixed.length, outcome: "committed_verified" });
  const last = run(false);
  start("git_diff");
  const blob = text => createHash("sha1").update("blob " + text.length + "\0" + text).digest("hex").slice(0, 7);
  const patch = ["diff --git a/src/lib.rs b/src/lib.rs", "index " + blob(source) + ".." + blob(fixed) + " 100644",
    "--- a/src/lib.rs", "+++ b/src/lib.rs", "@@ -1,5 +1,5 @@", " pub fn fits_crate(items: u32, capacity: u32) -> bool {",
    "-    items < capacity", "+    items <= capacity", " }", " ", " #[cfg(test)]"].join("\n");
  add("tool", "git_diff", "ok", { diffs: [{ path: "src/lib.rs", additions: 1, deletions: 1, patch }] });
  add("model_turn", "model_round", "answered", { finish_reason: "stop", returned_tool_calls: 0,
    provider: "local", reported_model: "local-model" });
  add("workflow", "final_answer", "complete", { rounds: 7, targets: { "src/lib.rs": hash(fixed) },
    test_call_id: last, exit_code: 0, observed_test_passes: 3, outcome_accepted: false });
  const check = () => assessEngineering(key, { chats: [chat] }, "build", "sovereign", "local-model");
  return { key, chat, execution, check };
}

test("matches a complete synthetic trace without granting acceptance, commit, or UI readiness", t => {
  const { check } = sample(t);
  const result = check();
  assert.equal(result.matched, true, JSON.stringify(result));
  assert.equal(result.observed_test_passes, 3);
  assert.equal(result.observed.reported_provider, "local");
  assert.deepEqual(result.observed.reported_models, ["local-model"]);
  assert.equal(result.observed.reported_calls, 7);
  assert.equal(result.observed.complete, true);
  assert.equal(result.ui_count_visible, false);
  assert.equal(result.git_commit, "unverified");
  assert.equal(result.independent_review, "required");
  assert.equal(result.owner_acceptance, "pending");
  assert.equal(result.saved_project.matched, false);
});

test("a saved Engineering result needs a bound, completed turn with no pending work", t => {
  const { key, chat } = sample(t);
  Object.assign(chat, { id: "chat-e-1", project_bound_from: 0, recorded_turn_ids: ["build"],
    archived: false, no_project: false });
  const original = { version: 1, chats: [chat], active_id: chat.id };
  const assess = file => assessEngineering(key, file, "build", "sovereign", "local-model");
  const saved = assess(JSON.parse(JSON.stringify(original)));
  assert.equal(saved.saved_project.matched, true, JSON.stringify(saved.saved_project));
  assert.equal(saved.owner_acceptance, "pending");
  const unrelated = { ...original, checkpoints: { another: { turn_id: "other" } } };
  assert.equal(assess(unrelated).saved_project.matched, true);
  for (const change of [
    (c, f) => f.version = 2,
    c => c.resume = { turn_id: "build" },
    (c, f) => f.checkpoints = { [c.id]: { turn_id: "other" } },
    (c, f) => f.checkpoints = { other: { turn_id: "build" } },
    (c, f) => f.checkpoints = [],
    c => c.recorded_turn_ids.push("build"),
    c => c.recorded_turn_ids.unshift("missing"),
    c => c.project_bound_from = 1,
    c => c.no_project = true,
    c => c.archived = true,
    c => c.team = {},
    c => c.workflow_runs[0].requested_at = 10000,
    c => delete c.id,
    c => delete c.recorded_turn_ids,
    c => delete c.project_bound_from,
  ]) {
    const copy = structuredClone(original);
    change(copy.chats[0], copy);
    const result = assess(copy);
    assert.equal(result.matched, true, String(change));
    assert.equal(result.saved_project.matched, false, String(change));
    assert.ok(result.saved_project.problems.length);
  }
});

test("CLI grades the trace by default and can require a completed saved project", t => {
  const { key, chat } = sample(t);
  const keyFile = path.join(path.dirname(key.project), "key.json");
  const file = path.join(path.dirname(key.project), "synthetic.json");
  fs.writeFileSync(keyFile, JSON.stringify(key));
  const run = (...flags) => {
    const cli = fileURLToPath(new URL("./eval-paige-routing.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [cli, "check-engineering", keyFile, file,
      "build", "sovereign", "local-model", ...flags], { encoding: "utf8", windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.stderr, "");
    return { status: result.status, ...JSON.parse(result.stdout) };
  };
  const strict = "--require-saved-project";
  fs.writeFileSync(file, JSON.stringify({ chats: [chat] }));
  const trace = run();
  assert.equal(trace.status, 0);
  assert.equal(trace.exit_criterion, "trace_only");
  assert.equal(run(strict).status, 1);
  Object.assign(chat, { id: "chat-1-1", archived: false, no_project: false, project_bound_from: 0,
    recorded_turn_ids: ["build"] });
  fs.writeFileSync(file, JSON.stringify({ version: 1, chats: [chat] }));
  const saved = run(strict);
  assert.equal(saved.status, 0);
  assert.equal(saved.exit_criterion, "saved_project");
  assert.equal(saved.saved_project.matched, true);
});

test("explicit workflow requires no automatic selection receipt", t => {
  const { check, chat } = sample(t, false);
  assert.equal(check().matched, true);
  chat.workflow_runs[0].selected_from_chat = true;
  assert.equal(check().matched, false);
});

test("both read calls may come from one model round with separate native tool starts", t => {
  const { check, execution } = sample(t);
  const rounds = execution.filter(e => e.tool === "model_round");
  rounds[0].details = JSON.stringify({ ...JSON.parse(rounds[0].details), returned_tool_calls: 2 });
  execution.splice(execution.indexOf(rounds[1]), 1);
  const final = execution.at(-1);
  final.details = JSON.stringify({ ...JSON.parse(final.details), rounds: 6 });
  assert.equal(check().matched, true);
});

test("requires a separately pinned checkout, head and unique turn", t => {
  const { key, chat, check } = sample(t);
  assert.throws(() => assessEngineering(key, { chats: [chat, chat] }, "build", "sovereign", "local-model"), /unique/);
  key.head = null;
  assert.throws(check, /Pin/);
});

test("rejects mixed, incomplete, replayed and contradictory evidence", t => {
  const { chat, execution, check } = sample(t);
  const pristine = structuredClone(chat);
  function change(tool, outcome, patch, index = 0) {
    const e = execution.filter(e => e.tool === tool && e.outcome === outcome)[index];
    e.details = JSON.stringify({ ...JSON.parse(e.details), ...patch });
  }
  const checks = {
    "wrong prompt": () => chat.messages[0].text += " edit tests too",
    "routed automatic selection": () => execution[0].gateway = "sovereign",
    "selection actor": () => execution[0].actor = "human",
    "selection turn": () => execution[0].turn_id = "other",
    "selection detail injection": () => change("workflow_selected", "selected", { approved: true }),
    "selection template": () => change("workflow_selected", "selected", { template: "research_v1" }),
    "selection source": () => change("workflow_selected", "selected", { source: "unknown" }),
    "unrequested prefix": () => delete chat.workflow_runs[0].selected_from_chat,
    "duplicated prefix": () => execution.unshift(execution[0]),
    "missing prefix": () => execution.shift(),
    "missing serving identity": () => change("model_round", "answered", { reported_model: null }),
    "substituted serving identity": () => change("model_round", "tools_returned", { reported_model: "other" }),
    "substituted provider": () => change("model_round", "answered", { provider: "other" }),
    "wrong native confirmation actor": () => execution.find(e => e.outcome === "confirmed").actor = "agent",
    "missing first tool start": () => execution.splice(execution.findIndex(e => e.kind === "tool_start"), 1),
    "missing second tool call id": () => change("read_file", "started", { call_id: null }, 1),
    "self acceptance": () => chat.messages[1].text = "I accepted this. " + chat.messages[1].text,
    "different tool route": () => execution[2].model = "other",
    "different worktree": () => chat.workflow_runs[0].workspace_root = "other",
    "primary checkout": () => chat.workflow_runs[0].worktree.git_dir = chat.workflow_runs[0].worktree.common_dir,
    "wrong revision": () => chat.workflow_runs[0].worktree.head = "f".repeat(40),
    "other actor": () => execution.find(e => e.outcome === "committed_verified").actor = "human",
    "other turn": () => execution.at(-1).turn_id = "different",
    "old timestamp": () => execution.at(-1).timestamp = 1,
    "reused call": () => change("read_file", "started", { call_id: "call-3" }, 1),
    "partial read": () => change("read_file", "ok", { complete: false }),
    "truncated complete read": () => change("read_file", "ok", { truncated: true }),
    "wrong byte size": () => change("read_file", "ok", { size: 0 }),
    "wrong starting line": () => change("read_file", "ok", { start_line: 2 }),
    "continuation after EOF": () => change("read_file", "ok", { next_offset_bytes: 0 }, 1),
    "substituted tests": () => change("read_file", "ok", { sha256: "deadbeef" }, 1),
    "changed plan": () => change("submit_workbench_plan", "ok", { plan: { test_command: "cargo test" } }),
    "missing native confirmation": () => execution.splice(execution.findIndex(e => e.outcome === "confirmed"), 1),
    "bypassed edit": () => execution.find(e => e.tool === "write_file" && e.outcome === "confirmed").outcome = "test_bypass",
    "wrong proposal": () => change("write_file", "confirmed", { proposal_id: "unrelated" }),
    "changed preview": () => change("write_file", "awaiting_review", { preview: { after: "other" } }),
    "command substitution": () => change("run_command", "awaiting_review", { arguments: { command: "other" } }, 1),
    "wrong command folder": () => change("run_command", "ok", { cwd: "other" }),
    "unrelated baseline": () => change("run_command", "error", { stdout: "compile failure\n" }),
    "baseline offline mismatch": () => change("run_command", "error", { command: "cargo test --lib" }),
    "no readback": () => change("write_file", "committed_verified", { readback_verified: false }),
    "different edit": () => change("write_file", "committed_verified", { after_sha256: "f".repeat(64) }),
    "missing test output": () => change("run_command", "ok", { output_complete: false }),
    "false positive output": () => change("run_command", "ok", { stdout: "test result: ok. 3 passed; 0 failed\n" }),
    "timed out": () => change("run_command", "ok", { timed_out: true }),
    "wrong patch": () => change("git_diff", "ok", { diffs: [{ path: "src/lib.rs", patch: "other", additions: 1, deletions: 1 }] }),
    "wrong final call": () => change("final_answer", "complete", { test_call_id: "older" }),
    "wrong target": () => change("final_answer", "complete", { targets: { "src/tests.rs": "a".repeat(64) } }),
    "missing count": () => change("final_answer", "complete", { observed_test_passes: null }),
    "wrong count": () => change("final_answer", "complete", { observed_test_passes: 4 }),
    "wrong round total": () => change("final_answer", "complete", { rounds: 1 }),
    "accepted": () => change("final_answer", "complete", { outcome_accepted: true }),
    "malformed": () => execution.at(-1).details = "{",
    "replayed": () => execution.push(execution.at(-1)),
  };
  for (const [label, mutate] of Object.entries(checks)) {
    const restored = structuredClone(pristine);
    execution.splice(0, execution.length, ...restored.execution);
    Object.assign(chat, restored, { execution });
    mutate();
    assert.equal(check().matched, false, label);
  }
});
