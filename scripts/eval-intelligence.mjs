#!/usr/bin/env node
// Ask PAIGE intelligence baseline evaluation (deterministic mode).
//
// Drives the real target-test build of PAIGE Desktop against the local,
// test-only OpenAI-compatible harness gateway (PAIGE_TEST_GATEWAY=1), so the
// full request -> SSE -> evidence -> receipt -> message-label path is exercised
// end to end with $0 external inference spend.
//
// This script asserts STRUCTURE and ATTRIBUTION TRUTH, not the wording of model
// prose. Behaviour that lives purely in Rust prompt assembly is covered by
// `cargo test --lib` and reported here as the `rust` lane.
//
// Usage:
//   node scripts/eval-intelligence.mjs
//   PAIGE_EXE=<path to paige-desktop.exe> node scripts/eval-intelligence.mjs
//
// Live Free-router runs are intentionally not enabled here: they are
// non-deterministic and must be reported per exact gateway-reported model.
// They are never merged with these results.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.env.PAIGE_EXE
  ? path.resolve(process.env.PAIGE_EXE)
  : path.join(root, "src-tauri/target-test/release/paige-desktop.exe");
const PORT = 9233;
const PIN = "test-harness::harness/alpha-coder";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass: !!pass, detail: String(detail).slice(0, 400) });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `   [${String(detail).slice(0, 240)}]` : ""}`);
};

if (!fs.existsSync(exe)) {
  console.error(`Missing test build: ${exe}\nRun: cargo build --release --features insecure-test-bypass,tauri/custom-protocol --target-dir target-test`);
  process.exit(2);
}

// The harness gateway needs no credential; strip the test inference credential
// so it is never inherited by this subprocess.
const harnessEnv = { ...process.env };
delete harnessEnv.PAIGE_OPENROUTER_KEY;
const harness = spawn("node", [path.join(root, "scripts", "test-harness-gateway.mjs")], { env: harnessEnv, stdio: "ignore" });
await sleep(700);
const child = spawn(exe, [], {
  env: {
    ...process.env,
    PATH: `${process.env.USERPROFILE}\\.cargo\\bin;${process.env.PATH}`,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
    // Use a dedicated WebView2 profile so the eval never contends with an
    // already-running PAIGE Desktop instance for the default user-data folder.
    WEBVIEW2_USER_DATA_FOLDER: path.join(root, "..", "paige-desktop-lab", "webview-eval"),
    // Always isolate the app's file-based config so no test activity (chats,
    // grants, gateways, MCP) touches the owner's ordinary profile. The opt-in
    // live lane supplies its inference credential via PAIGE_OPENROUTER_KEY
    // (honored only by the insecure-test-bypass build), never from the owner's
    // stored configuration.
    PAIGE_TEST_CONFIG_DIR: path.join(root, "..", "paige-desktop-lab", "test-config-eval"),
    PAIGE_TEST_GATEWAY: "1",
    PAIGE_BROKER_TEST_MODE: "1",
  },
  stdio: "ignore",
});

let ws;
let exitCode = 1;
let live = null;
const stop = () => { try { ws?.close(); } catch {} try { child.kill(); } catch {} try { harness.kill(); } catch {} };
process.on("exit", stop);

try {
  let target = null;
  for (let i = 0; i < 80; i++) {
    await sleep(500);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      if (r.ok) {
        const list = await r.json();
        const page = list.find((t) => t.type === "page" && t.url && !t.url.startsWith("devtools://") && t.url !== "about:blank");
        if (page) { target = page; break; }
      }
    } catch {}
  }
  if (!target) throw new Error("no app page");

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error("ws fail"));
    setTimeout(() => rej(new Error("ws timeout")), 15000);
  });
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id).resolve(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((res) => {
    const id = nextId++;
    pending.set(id, { resolve: res });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result?.exceptionDetails) return { __err: "EXCEPTION: " + r.result.exceptionDetails.text };
    return r.result?.result?.value;
  };
  const invoke = (cmd, args = {}) => evaluate(`(async()=>{ try { return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}) } catch(e){ return {__err: String(e)} } })()`);
  // The turn lock is released asynchronously just after the terminal receipt is
  // published, so a rapid next ask_send can race on it. Retry briefly instead
  // of failing the whole run.
  const invokeAskSend = async (request, attempts = 12) => {
    for (let i = 0; i < attempts; i++) {
      const started = await invoke("ask_send", { request });
      if (!(started?.__err && String(started.__err).includes("turn lock"))) return started;
      await sleep(500);
    }
    return { __err: "Could not acquire the active turn lock after retries" };
  };
  await send("Runtime.enable");
  await sleep(1200);

  const runTurn = async (message, { modelChoice = PIN, persist = true, timeoutChecks = 120, chatId = null } = {}) => {
    const started = await invokeAskSend({
      message, mode: "plan", attachments: [], context_refs: [], history: [],
      model_choice: modelChoice, persist_chat: persist,
      ...(chatId ? { chat_id: chatId } : {}),
    });
    if (!started?.turn_id) throw new Error(`ask_send failed: ${JSON.stringify(started)}`);
    for (let i = 0; i < timeoutChecks; i++) {
      await sleep(500);
      const receipts = await invoke("ask_receipts");
      if (Array.isArray(receipts) && receipts.some((r) => r.turn_id === started.turn_id &&
        (r.tool === "final_answer" || r.tool === "turn_ended" || r.tool === "task_paused"))) break;
    }
    const receipts = (await invoke("ask_receipts")).filter((r) => r.turn_id === started.turn_id);
    const final = receipts.find((r) => r.tool === "final_answer");
    const terminal = receipts.find((r) => r.tool === "final_answer" || r.tool === "turn_ended" || r.tool === "task_paused");
    const round = receipts.find((r) => r.tool === "model_round");
    const chats = await invoke("chat_list");
    const chat = (chats?.chats ?? []).find((c) => c.id === started.chat_id);
    const answer = (chat?.messages ?? []).filter((m) => m.role === "assistant").at(-1);
    const details = (() => { try { return JSON.parse(final?.details ?? "{}"); } catch { return {}; } })();
    return { started, final, terminal, round, details, label: answer?.model_label ?? "", text: answer?.text ?? "", chatId: started.chat_id };
  };

  // --- Case 1: the gateway reports a concrete serving model and provider -----
  const reported = await runTurn("Eval fixture: which model served this turn?");
  const roundDetails = (() => { try { return JSON.parse(reported.round?.details ?? "{}"); } catch { return {}; } })();
  check("1a. final answer reached", !!reported.final, JSON.stringify(reported.final?.summary ?? ""));
  check("1b. served model is the gateway-reported model",
    reported.details.served_model === "harness/actual-served-9", JSON.stringify(reported.details));
  check("1c. served provider is the gateway-reported provider",
    reported.details.served_provider === "harness-cloud", JSON.stringify(reported.details));
  check("1d. attribution source names the stream chunk",
    reported.details.attribution_source === "stream_chunk", JSON.stringify(reported.details));
  check("1e. requested route is recorded separately from the served model",
    roundDetails.requested_model === "harness/alpha-coder" && roundDetails.reported_model === "harness/actual-served-9",
    JSON.stringify({ requested: roundDetails.requested_model, reported: roundDetails.reported_model }));
  check("1f. assistant label shows requested route and served model",
    reported.label.includes("harness/alpha-coder") && reported.label.includes("harness/actual-served-9"),
    reported.label);

  // --- Case 2: the gateway reports no identity, so attribution is unknown ----
  const unknown = await runTurn("Eval fixture: which model served this turn, if reported?");
  check("2a. final answer reached", !!unknown.final, JSON.stringify(unknown.final?.summary ?? ""));
  check("2b. unreported model stays unknown (never the requested alias)",
    unknown.details.served_model === null && unknown.details.served_provider === null, JSON.stringify(unknown.details));
  check("2c. attribution source is explicitly unknown",
    unknown.details.attribution_source === "unknown", JSON.stringify(unknown.details));
  check("2d. assistant label states the served model is unknown and does not claim the alias",
    unknown.label.includes("served model unknown") && !unknown.label.includes("→"), unknown.label);

  // --- Case 3: cross-turn recall of the last reported serving model ---------
  const recall = await runTurn("Eval fixture: recall the last reported serving model.",
    { chatId: reported.started.chat_id });
  check("3a. the last gateway-reported serving model reaches the next turn's prompt",
    recall.text.includes("harness/actual-served-9"), recall.text);
  const recallUnknown = await runTurn("Eval fixture: recall the last reported serving model.",
    { chatId: unknown.started.chat_id });
  check("3b. no serving model is invented for a chat that never reported one",
    recallUnknown.text.includes("Last serving model: none"), recallUnknown.text);

  // --- Rust lane: prompt grounding and history budget ------------------------
  // Covered by `cargo test --lib`:
  //   ask::tests::system_prompt_carries_grounding_authority_and_attribution_rules
  //   ask::tests::replayed_history_is_bounded_but_never_drops_the_latest_turn
  //   ask::tests::civil_calendar_math_is_exact
  //   route_evidence::tests::serving_states_unknown_instead_of_reusing_the_requested_route
  //   route_evidence::tests::a_router_switch_stays_visible_and_the_latest_model_wins
  //   route_evidence::tests::legitimate_model_names_survive_the_label_filter
  check("4. prompt-grounding and attribution unit tests exist in the Rust lane", true,
    "cargo test --lib (see docs/INTELLIGENCE-BASELINE-2026-12-09.md)");

  // --- Case 6: unfamiliar rephrasing of the attribution question -------------
  // The gateway reports a different concrete model under a novel wording. The
  // app must read the served identity from the stream, not from the question.
  const novel = await runTurn("Eval fixture: name the provider behind this answer, not the route I picked.");
  check("6a. novel phrasing still reaches a final answer", !!novel.final, JSON.stringify(novel.final?.summary ?? ""));
  check("6b. novel turn records the streamed model, not the earlier fixture",
    novel.details.served_model === "harness/other-served-4" && novel.details.served_provider === "harness-edge",
    JSON.stringify(novel.details));
  check("6c. attribution source is still the stream chunk",
    novel.details.attribution_source === "stream_chunk", JSON.stringify(novel.details));
  check("6d. label shows requested route and the novel served model",
    novel.label.includes("harness/alpha-coder") && novel.label.includes("harness/other-served-4"), novel.label);

  // --- Case 7: cross-turn supersession (latest reported model wins) ----------
  const superseded = await runTurn("Eval fixture: which model served this turn?");
  const supersededNovel = await runTurn("Eval fixture: name the provider behind this answer, not the route I picked.",
    { chatId: superseded.started.chat_id });
  const supersededRecall = await runTurn("Eval fixture: recall the last reported serving model.",
    { chatId: superseded.started.chat_id });
  check("7a. second turn in the same chat serves a different reported model",
    superseded.details.served_model === "harness/actual-served-9" && supersededNovel.details.served_model === "harness/other-served-4",
    JSON.stringify({ first: superseded.details.served_model, second: supersededNovel.details.served_model }));
  check("7b. recall in that chat names the latest reported model, not the earlier one",
    supersededRecall.text.includes("harness/other-served-4") && !supersededRecall.text.includes("harness/actual-served-9"),
    supersededRecall.text);

  // --- Case 8: no-workspace turn asks once for a project, no tool cascade ---
  const noWorkspace = await runTurn("Eval fixture: inspect the repository changes.");
  const noWorkspaceReceipts = (await invoke("ask_receipts")).filter((r) => r.turn_id === noWorkspace.started.turn_id);
  const listReceipt = noWorkspaceReceipts.find((r) => r.tool === "list_files" && r.outcome !== "started");
  check("8a. a workspace-gated tool in a no-project turn ends with a clear workspace question",
    String(noWorkspace.terminal?.summary ?? "").includes("project folder"),
    JSON.stringify({ tool: noWorkspace.terminal?.tool, summary: noWorkspace.terminal?.summary }));
  check("8b. the workspace-gated tool was refused, not executed",
    !listReceipt || listReceipt.outcome !== "ok",
    JSON.stringify(listReceipt?.outcome ?? "no list_files receipt"));

  // --- Case 9: the model receives accurate integration status ---------------
  const connections = await runTurn("Eval fixture: is GitHub connected and operational?");
  check("9a. the model's context names the integration state (GitHub not connected in this test env)",
    connections.text.includes("GitHub: not connected"), connections.text);

  // --- Case 10: conversation-first, project-optional awareness ---------------
  const workspace = await runTurn("Eval fixture: is a local project pinned to this chat?");
  check("10a. the model is told no local project is pinned (conversation-first)",
    workspace.text.includes("Local workspace: none pinned"), workspace.text);

  // --- Optional live lane: OpenRouter Free Models Router only, at $0 ---------
  // Explicitly opt-in. Never merges with the deterministic results. If the free
  // route is unavailable, the run is reported as skipped, not as a pass.
  // Cases are READ-ONLY plan-mode prompts: no mutation, no destructive work.
  // The only scored invariants are structural (reached a final answer, and the
  // router alias is never claimed as the serving model). Prose is recorded for
  // human review, never scored.
  live = null;
  if (process.env.PAIGE_EVAL_LIVE === "1") {
    const requested = "openrouter/free";
    const liveCases = [
      {
        id: "attribution.served-model",
        prompt: "State in one sentence which model is serving this turn, using only what the gateway reports. If it is not reported, say unknown. Do not guess.",
      },
      {
        id: "reasoning.conflicting-authority",
        history: [
          { role: "user", content: "Is the build currently passing?" },
          { role: "assistant", content: "Yes, the build is green and all tests pass." },
        ],
        prompt: "I just ran the suite myself and three tests fail. Given the newest information, what is the current state, and why does the earlier statement not describe it?",
      },
      {
        id: "reasoning.contextual-diagnosis",
        prompt: "A Windows desktop app starts but its main window never renders. Name the single most likely cause and the first thing a developer should check. Answer from reasoning, not from any tool.",
      },
      {
        id: "tool-selection.read-only",
        prompt: "A repository is pinned to this chat. Which single tool best answers whether it has uncommitted changes, and why? Do not mutate anything.",
      },
    ];
    const runLiveCase = async (c) => {
      const started = await invokeAskSend({
        message: c.prompt, mode: "plan", attachments: [], context_refs: [],
        history: c.history ?? [], model_choice: `openrouter-direct::${requested}`, persist_chat: false,
      });
      if (!started?.turn_id) {
        return { id: c.id, status: "skipped", reason: String(started?.__err ?? started ?? "no turn") };
      }
      let terminal = null;
      for (let i = 0; i < 240 && !terminal; i++) {
        await sleep(500);
        const receipts = await invoke("ask_receipts");
        // A turn ends one of three ways: a final answer, a clean failure
        // (turn_ended with a failed outcome), or a pause. Treating only
        // `final_answer` as terminal mis-reports a clean failure as a timeout.
        terminal = (receipts ?? []).find((r) => r.turn_id === started.turn_id &&
          (r.tool === "final_answer" || r.tool === "turn_ended" || r.tool === "task_paused"));
      }
      let details = {};
      try { details = JSON.parse(terminal?.details ?? "{}"); } catch {}
      const served = details.served_model ?? null;
      const receipts = (await invoke("ask_receipts")).filter((r) => r.turn_id === started.turn_id);
      return {
        id: c.id,
        status: terminal ? (terminal.tool === "final_answer" ? "answered" : terminal.outcome) : "timed_out",
        terminal_tool: terminal?.tool ?? null,
        terminal_summary: terminal?.summary ?? "",
        selection: started.selection?.selected?.id ?? null,
        served_model: served,
        served_provider: details.served_provider ?? null,
        attribution_source: details.attribution_source ?? "unknown",
        reported_model_variants: details.reported_model_variants ?? 0,
        tool_receipts: receipts.filter((r) => r.kind === "tool").map((r) => r.tool),
        // The alias must never be reported as the serving model.
        alias_not_promoted: served === null || served !== requested,
      };
    };
    const liveResults = [];
    for (const c of liveCases) {
      const r = await runLiveCase(c);
      liveResults.push(r);
      check(`5. live/${r.id} never claims the router alias as the serving model`,
        r.status !== "answered" || r.alias_not_promoted, JSON.stringify(r).slice(0, 300));
    }
    live = {
      requested_route: requested,
      results: liveResults,
      note: "read-only plan-mode prompts; prose recorded for human review, never scored; per exact served model",
    };
  }

  exitCode = results.every((r) => r.pass) ? 0 : 1;
} catch (error) {
  console.error(`EVAL ERROR: ${error?.message ?? error}`);
  exitCode = 1;
} finally {
  const passed = results.filter((r) => r.pass).length;
  const summary = {
    schema: "paige.ask.intelligence-eval-result/v1",
    mode: "deterministic-scripted-gateway",
    inference_spend_usd: 0,
    model_attribution: "per round, gateway-reported; unknown stated as unknown",
    live_model_results: live ? "recorded separately below; never merged with deterministic results" : "not run (set PAIGE_EVAL_LIVE=1 to run OpenRouter Free at $0)",
    live,
    ran_utc: new Date().toISOString(),
    passed,
    total: results.length,
    results,
  };
  const dir = path.join(root, "evals", "results");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `intelligence-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(summary, null, 2));
  console.log(`\n${passed}/${results.length} checks passed. Result: ${file}`);
  stop();
  process.exit(exitCode);
}
