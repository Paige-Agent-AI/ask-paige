#!/usr/bin/env node
// Customer Zero NATIVE runtime verification: launches the REAL release
// executable (no test flags, production feature set) against the REAL local
// Magnitude runtime and proves: lane discovery, pin, genuine streamed local
// conversation, receipts attesting gateway:magnitude, hosted-free routing,
// identity anchor behavior, and honest refusal of hosted intents on the pin.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.env.PAIGE_EXE || path.join(root, "src-tauri/target/release/paige-desktop.exe");
const PORT = process.env.PAIGE_CDP_PORT || 9241;
const BASELINE = process.env.PAIGE_NATIVE_MODEL || "hf:unsloth/Qwen3.5-0.8B-GGUF/Qwen3.5-0.8B-Q4_K_M.gguf";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass: !!pass, detail: String(detail).slice(0, 300) });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `   [${String(detail).slice(0, 220)}]` : ""}`);
};

const ATTACH = process.env.PAIGE_ATTACH === "1";
const child = ATTACH ? null : spawn(exe, [], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
  stdio: "ignore",
});
let ws, exitCode = 0;
try {
  let target = null;
  for (let i = 0; i < 60; i++) {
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
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("ws fail")); setTimeout(() => rej(new Error("ws timeout")), 10000); });
  let nextId = 1; const pending = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id).resolve(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res) => { const id = nextId++; pending.set(id, { resolve: res }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result?.exceptionDetails) return { __err: "EXCEPTION: " + r.result.exceptionDetails.text };
    return r.result?.result?.value;
  };
  const invoke = (cmd, args = {}) => evaluate(`(async()=>{ try { return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}) } catch(e){ return {__err: String(e)} } })()`);
  await send("Runtime.enable");
  await sleep(1500);

  // 1. Discovery: ask_status reports the magnitude lane honestly.
  const status = await invoke("ask_status");
  const mg = status?.gateways?.find((g) => g.gateway === "magnitude");
  check("1a. magnitude lane present in status", !!mg, JSON.stringify(mg));
  check("1b. lane READY via identity anchor", mg?.reachable === true && mg?.authenticated === true, JSON.stringify(mg));
  check("1c. baseline model in catalog as tier 1", (status?.catalog ?? []).some((c) => c.gateway === "magnitude" && c.id === BASELINE && c.coding_tier === 1),
    JSON.stringify((status?.catalog ?? []).filter((c) => c.gateway === "magnitude").slice(0, 3)));

  // 2. Genuine conversation: ask_send pinned to the native baseline, PLAN mode.
  const chat = await invoke("chat_new", { noProject: true });
  const chatId = chat?.id;
  await invoke("chat_select", { id: chatId });
  const sendRes = await invoke("ask_send", {
    request: {
      message: "In two sentences, what should a small business include in a client retainer agreement?",
      mode: "plan", chat_id: typeof chatId === "string" ? chatId : undefined,
      model_choice: "magnitude::" + BASELINE, attachments: [], context_refs: [],
    },
  });
  check("2a. ask_send accepted on native pin", !sendRes?.__err && !sendRes?.error, JSON.stringify(sendRes));

  // 3. Poll for completion + receipts.
  let done = false, err = null, receipts = [];
  for (let i = 0; i < 90; i++) {
    await sleep(2000);
    receipts = (await invoke("ask_receipts")) ?? [];
    const modelRounds = receipts.filter((r) => r.tool === "model_round" && r.gateway === "magnitude");
    const anyErr = receipts.find((r) => r.kind === "error" || (r.outcome === "error" && r.gateway === "magnitude"));
    const st = await invoke("ask_status");
    if (modelRounds.some((r) => r.outcome === "ok" || r.outcome === "completed" || r.summary?.length > 40)) { done = true; break; }
    if (anyErr) { err = JSON.stringify(anyErr); break; }
    if (st?.busy === false && i > 3 && modelRounds.length > 0) { done = true; break; }
  }
  const magRounds = receipts.filter((r) => r.tool === "model_round" && r.gateway === "magnitude");
  check("3a. model_round receipt(s) exist with gateway=magnitude", magRounds.length > 0, JSON.stringify(magRounds[0]?.summary));
  check("3b. turn completed without error", done && !err, err ?? "");

  // 4. The answer content must exist locally: read the chat transcript.
  const raw = await invoke("chat_export", { id: String(chatId ?? "") });
  let msgs = []; try { msgs = JSON.parse(raw)?.messages ?? [] } catch {}
  const asstMsg = msgs.filter((m) => m.role === "assistant").pop();
  const text = typeof asstMsg?.content === "string" ? asstMsg.content : JSON.stringify(asstMsg?.content ?? "");
  const looksReal = typeof text === "string" && text.length > 80 && /retainer|agreement|scope|payment|deliverab/i.test(text);
  check("4a. assistant answer present and on-topic (local processing)", looksReal, String(text).slice(0, 200));

  // 5. Hosted-free routing: NO model_round receipts on hosted gateways this turn.
  const hostedRounds = receipts.filter((r) => r.tool === "model_round" && ["openrouter-direct", "omniroute"].includes(r.gateway));
  check("5a. zero hosted model rounds during native turn", hostedRounds.length === 0, JSON.stringify(hostedRounds[0] ?? "none"));

  // 6. Honest refusal of hosted intents while pinned native.
  const webRes = await invoke("ask_send", {
    request: { message: "/web latest AI funding news", mode: "plan",
      model_choice: "magnitude::" + BASELINE, attachments: [], context_refs: [] },
  });
  const refused = !!webRes?.__err && /on this computer|disabled|unavailable/i.test(String(webRes.__err));
  check("6a. /web refused on native pin", refused, JSON.stringify(webRes));

  // 7. Selection policy: auto never picks magnitude (status-level evidence).
  const sel = await invoke("ask_status");
  check("7a. selection remains explicit (no auto-native)", !(sel?.selection === "auto" && sel?.manual_pin?.startsWith?.("magnitude")), JSON.stringify({ s: sel?.selection, p: sel?.manual_pin }));
} catch (e) {
  exitCode = 1;
  console.log("RUNTIME ERROR", e.message);
} finally {
  try { ws?.close(); } catch {}
  if (!ATTACH) { try { child.kill(); } catch {} }
  const fails = results.filter((r) => !r.pass);
  console.log(`\nNATIVE RUNTIME VERIFICATION: ${results.length - fails.length}/${results.length} passed`);
  fs.writeFileSync(path.join(root, "native-runtime-verification.json"), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  process.exit(fails.length ? 1 : 0);
}
