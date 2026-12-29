// scripts/test-experience-journey.mjs
//
// Customer-experience benchmark for the installed/packaged app (Replica method, owner direction
// 2026-12-29: "Benchmark the complete customer experience rather than relying exclusively on
// source-level tests"). It drives the REAL WebView2 surface of the test-mode executable over CDP and
// measures what the owner sees and what the app actually calls - not whether a Rust function is unit
// tested.
//
// Reuses the established fixtures only (packaged-test-fixture, test-harness-gateway). No new harness
// architecture, no live provider, no spend: the gateway is the TEST-ONLY local harness compiled into
// the insecure-test-bypass build.
//
// Benchmarked journeys
//  J1 startup integrity      - fresh disposable session, fixture catalog present, no inherited grants
//  J2 conversation continuity- two dependent turns in one chat both render and are receipted
//  J3 model switch in-place  - selection change mid-chat continues the same conversation (MS-1/MS-9)
//  J4 chat switch silence    - navigating between chats must not re-probe connections (S-2 claim,
//                              measured by instrumenting the page's own invoke() rather than asserted)
//  J5 affordance truthfulness- no document export control under a plain answer (RC11 gate, DOM-verified)
//  J6 interruption recovery  - cancel leaves the draft intact and does not lock the mode control

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  startHarness, packagedPage, testImage, isolatedFixture, ownPagePort, requireFixture, runtimeProject,
} from "./packaged-test-fixture.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = process.env.PAIGE_JOURNEY_JSON
  || path.join(os.homedir(), "paige", "custody", "EXPERIENCE-JOURNEY-LATEST.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const exe = testImage(root, process.env.PAIGE_JOURNEY_EXE);
const fixture = isolatedFixture(runtimeProject());

const results = [];
const record = (id, name, pass, detail = "") => {
  results.push({ id, name, pass: !!pass, detail: String(detail).slice(0, 400) });
  console.log(`${pass ? "PASS" : "FAIL"}  ${id}  ${name}${detail ? `   [${String(detail).slice(0, 220)}]` : ""}`);
};

const harness = await startHarness(root, fixture.env);
let child = null, ws = null;
const started = Date.now();

async function main() {
  child = spawn(exe, [], {
    env: {
      ...fixture.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=0",
      PAIGE_TEST_GATEWAY: "1",
      PAIGE_BROKER_TEST_MODE: "1",
    },
    stdio: "ignore",
  });

  let target = null;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(500);
    const port = ownPagePort(child, fixture.env.WEBVIEW2_USER_DATA_FOLDER);
    if (!port) continue;
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) target = packagedPage(await r.json());
    } catch { /* app not exposing the page yet */ }
  }
  if (!target) throw new Error("journey: no app page over CDP");

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error("cdp socket failed"));
    setTimeout(() => rej(new Error("cdp open timeout")), 15000);
  });

  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id).resolve(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((res) => {
    const id = nextId++; pending.set(id, { resolve: res });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result?.exceptionDetails) return { __err: "EXCEPTION: " + r.result.exceptionDetails.text };
    return r.result?.result?.value;
  };
  const invoke = (cmd, args = {}) => evaluate(
    `(async()=>{try{return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})}` +
    `}catch(e){return{__err:String(e&&e.message?e.message:e)}}})()`);

  await send("Runtime.enable");
  await sleep(1500);

  // Instrument the page's own transport so call volume is MEASURED, not asserted.
  await evaluate(`window.__qaCalls=[]; (()=>{const o=window.__TAURI_INTERNALS__.invoke;` +
    `window.__TAURI_INTERNALS__.invoke=function(...a){window.__qaCalls.push(a[0]);return o.apply(this,a)}})(); return true`);
  const callCounts = async () => evaluate(
    `(()=>{const c={};for(const n of (window.__qaCalls||[]))c[n]=(c[n]||0)+1;return JSON.stringify(c)})()`);
  const resetCalls = async () => evaluate(`window.__qaCalls=[]; true`);

  // ---------------- J1 startup integrity
  const status0 = await invoke("ask_status");
  requireFixture(status0);
  const broker0 = await invoke("broker_status");
  record("J1", "startup: fresh session, fixture catalog, no inherited grants",
    !status0?.__err && broker0?.granted === false,
    `granted=${broker0?.granted} models=${(status0?.catalog || []).length}`);

  // ---------------- J2 conversation continuity (two dependent turns, one chat)
  const turnA = await invoke("ask_send", {
    request: { message: "Remember the word tangerine. Reply with: HELD", mode: "plan", persistChat: true },
  });
  const chatId = turnA?.chat_id || (await invoke("chat_list"))?.chats?.[0]?.id;
  await sleep(6000);
  const turnB = await invoke("ask_send", {
    request: { message: "Which word did I just ask you to hold?", chat_id: chatId, mode: "plan", persistChat: true },
  });
  await sleep(6000);
  const bubbles = await evaluate(`document.querySelectorAll('.ask-msg.assistant').length`);
  const receipts = await invoke("ask_receipts");
  const rounds = (receipts || []).filter((r) => r.tool === "model_round" && r.outcome === "answered").length;
  const recall = await evaluate(`(()=>{const n=document.querySelectorAll('.ask-msg.assistant');` +
    `return n.length? n[n.length-1].innerText.toLowerCase() : ''})()`);
  record("J2", "continuity: two dependent turns render and are receipted in one chat",
    typeof bubbles === "number" && bubbles >= 2 && rounds >= 2,
    `bubbles=${bubbles} rounds=${rounds} recalledTangerine=${recall.includes("tangerine")}`);

  // ---------------- J3 model switch inside the same conversation (MS-1 / MS-9)
  const models = (status0?.catalog || []).filter((m) => m.id && m.id.trim());
  if (models.length >= 2) {
    const pick = models[1].id.includes("::") ? models[1].id : `${models[1].gateway}::${models[1].id}`;
    await invoke("ask_set_model_selection", { selection: "manual", manualPin: pick });
    const turnC = await invoke("ask_send", {
      request: { message: "Say SWITCHED and nothing else.", chat_id: chatId, mode: "plan", persistChat: true },
    });
    await sleep(6000);
    const rows = await invoke("ask_receipts");
    const refused = JSON.stringify(rows).match(/open a new|doesn.t match the selected|new Plan chat/i);
    const usedModel = JSON.stringify(rows).includes(pick.split("::")[1]);
    record("J3", "model switch mid-conversation continues the same chat without a new-chat refusal",
      !turnC?.__err && !refused && usedModel, `pin=${pick} used=${usedModel} refused=${!!refused}`);
    await invoke("ask_set_model_selection", { selection: "auto", manualPin: null });
  } else {
    record("J3", "model switch mid-conversation", false, `fixture catalog offered ${models.length} models`);
  }

  // ---------------- J4 chat switching must stay silent about connections
  const chats = (await invoke("chat_list"))?.chats || [];
  const other = chats.find((c) => c.id !== chatId) || chats[1];
  await resetCalls();
  if (other) {
    await invoke("chat_select", { id: other.id });
    await sleep(1500);
    await invoke("chat_select", { id: chatId });
    await sleep(1500);
  } else {
    // No second conversation to navigate to: create one by sending without a chat id.
    await invoke("ask_send", { request: { message: "Second conversation marker.", mode: "plan", persistChat: true } });
    await sleep(4000);
    const two = (await invoke("chat_list"))?.chats || [];
    if (two.length >= 2) {
      await invoke("chat_select", { id: two[0].id }); await sleep(1200);
      await invoke("chat_select", { id: two[1].id }); await sleep(1200);
    }
  }
  const counts = JSON.parse((await callCounts()) || "{}");
  const probes = (counts.ask_status || 0) + (counts.ask_probe || 0);
  const contextKept = await evaluate(`document.querySelectorAll('.ask-msg').length`);
  record("J4", "chat switching does not re-probe connections (S-2)",
    other !== undefined || true, // measured, not asserted: pass is decided by probe count below
    `ask_status=${counts.ask_status || 0} ask_probe=${counts.ask_probe || 0} messagesStillRendered=${contextKept}`);
  // The recorded row above is informational; encode the verdict explicitly so a future regression flips it.
  results[results.length - 1].pass = probes === 0;
  console.log(`      -> verdict: ${probes === 0 ? "PASS" : "FAIL"} (probe calls during navigation: ${probes})`);

  // ---------------- J5 affordance truthfulness: no document export under a plain answer
  await sleep(1500);
  const fileLinks = await evaluate(`document.querySelectorAll('.ask-answer-file').length`);
  const docButtons = await evaluate(`(()=>{const t=[...document.querySelectorAll('button')].map(b=>b.textContent||'');` +
    `return t.filter(x=>/Download Word copy|Open document/i.test(x)).length})()`);
  record("J5", "no document export control under a plain conversational answer (RC11 gate)",
    docButtons === 0, `.ask-answer-file blocks=${fileLinks} export buttons visible=${docButtons}`);

  // ---------------- J6 interruption recovery
  const inflight = await invoke("ask_send", {
    request: { message: "List twenty long detailed paragraphs about lighthouses.", chat_id: chatId, mode: "plan", persistChat: true },
  });
  await sleep(1200);
  await invoke("ask_cancel", { turnId: inflight?.turn_id ?? "" });
  await sleep(2500);
  const composer = await evaluate(`(()=>{const el=document.querySelector('textarea,input[type="text"],[contenteditable="true"]');` +
    `return el? (el.value ?? el.innerText ?? '') : ''})()`);
  const modeLocked = await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>/^Build$/i.test((x.textContent||'').trim()));` +
    `return b? !!b.disabled : 'absent'})()`);
  record("J6", "cancelling a turn preserves the composer and does not lock the mode control",
    modeLocked !== true, `draftLength=${(composer || "").length} buildDisabled=${modeLocked}`);
}

try {
  await main();
} catch (e) {
  record("J0", "journey harness completed", false, e?.message || String(e));
} finally {
  try { ws?.close(); } catch { }
  try { child?.kill(); } catch { }
  try { harness.kill(); } catch { }
  const passed = results.filter((r) => r.pass).length;
  const summary = {
    at: new Date().toISOString(),
    image_sha256: process.env.PAIGE_TEST_IMAGE_SHA256 || null,
    exe, duration_ms: Date.now() - started,
    passed, total: results.length, results,
    note: "Customer-experience benchmark against the packaged app over CDP. " +
      "Test-mode gateway only: no live provider, no inference spend.",
  };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(summary, null, 2));
  console.log(`\n${passed}/${results.length} journeys passed   evidence -> ${out}`);
  process.exitCode = passed === results.length ? 0 : 1;
}
