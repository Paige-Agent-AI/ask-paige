#!/usr/bin/env node
// Genuine Free Auto conversation journey against the REAL release executable.
//
// Drives the actual customer UI in the compiled WebView over CDP:
// send a message, receive the streamed model reply, ask a context-aware
// follow-up, reload the application and reopen the saved conversation.
// Reopening must not produce another model request.
//
// Run: node scripts/test-native-conversation-runtime.mjs
// Requires a stored OpenRouter key and the free-only policy build.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.env.PAIGE_EXE
  ? path.resolve(process.env.PAIGE_EXE)
  : path.join(root, "src-tauri/target/release/paige-desktop.exe");
const PORT = 9237;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass: !!pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `   [${String(detail).slice(0, 200)}]` : ""}`);
};

const child = spawn(exe, [], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
  stdio: "ignore",
});

let ws;
let exitCode = 0;
try {
  let target = null;
  for (let attempt = 0; attempt < 120; attempt++) {
    await sleep(500);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = list.filter((entry) => entry.type === "page" && entry.webSocketDebuggerUrl)
        .find((entry) => /tauri\.localhost/.test(entry.url));
      if (target) break;
    } catch { /* not up yet */ }
  }
  if (!target) throw new Error("WebView2 DevTools endpoint never became available");

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("CDP websocket failed"));
    setTimeout(() => reject(new Error("CDP websocket timeout")), 10000);
  });
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const message = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (message.result?.exceptionDetails) return `EXCEPTION: ${message.result.exceptionDetails.text}`;
    return message.result?.result?.value;
  };
  await send("Runtime.enable");
  await sleep(2500);

  const bodyText = () => evaluate("document.body.innerText");
  const busy = () => evaluate("!![...document.querySelectorAll('button')].find(b=>/^(Cancel|Pause)$/.test(b.textContent.trim()))");
  const assistantCount = () => evaluate("document.querySelectorAll('.ask-msg-assistant').length");
  const lastAssistant = () => evaluate("[...document.querySelectorAll('.ask-msg-assistant')].at(-1)?.innerText ?? ''");
  const compose = (text) => evaluate(`(()=>{ const t=document.querySelector('textarea[aria-label="Message Ask PAIGE"]');
    if(!t) return 'MISSING'; const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
    setter.call(t, ${JSON.stringify(text)}); t.dispatchEvent(new Event('input',{bubbles:true})); return 'typed'; })()`);
  const pressSend = () => evaluate(`(()=>{ const b=document.querySelector('button[aria-label="Send message"]');
    if(!b || b.disabled) return b ? 'DISABLED' : 'MISSING'; b.click(); return 'sent'; })()`);

  async function waitForComposer(timeoutMs) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const state = await evaluate("(()=>{ const t=document.querySelector('textarea[aria-label=\"Message Ask PAIGE\"]'); return t ? (t.disabled ? 'disabled' : 'enabled') : 'missing'; })()");
      if (state === "enabled") return true;
      await sleep(1000);
    }
    return false;
  }

  async function converse(text, timeoutMs) {
    const ready = await waitForComposer(timeoutMs);
    if (!ready) return { sent: "composer never became ready", reply: null };
    const before = Number(await assistantCount()) || 0;
    const typed = await compose(text);
    if (typed !== "typed") return { sent: typed, reply: null };
    let send = "DISABLED";
    for (let attempt = 0; attempt < 10 && send !== "sent"; attempt++) {
      await sleep(500);
      send = await pressSend();
    }
    if (send !== "sent") return { sent: send, reply: null };
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      await sleep(2000);
      const count = Number(await assistantCount()) || 0;
      const stillBusy = await busy();
      if (count > before && !stillBusy) return { sent: send, reply: await lastAssistant() };
      const text = await bodyText();
      if (!stillBusy && /rate limit|HTTP 4\d\d|Free-only policy/i.test(String(text))) return { sent: send, reply: null, failure: "provider refused" };
    }
    return { sent: send, reply: null, failure: "timeout" };
  }

  const status = await evaluate("(async()=>{ try { return await window.__TAURI_INTERNALS__.invoke('ask_status') } catch(e){ return 'ERR:'+e } })()");
  const openrouter = (status?.gateways ?? []).find((gateway) => gateway.gateway === "openrouter-direct");
  check("OpenRouter gateway is reachable and authenticated",
    openrouter?.reachable === true && openrouter?.authenticated === true,
    JSON.stringify((status?.gateways ?? []).map((gateway) => [gateway.gateway, gateway.reachable, gateway.authenticated])));

  // 1-5: genuine message with a real streamed reply.
  const first = await converse("Hello PAIGE. In one short sentence, what is 2 + 2?", 180_000);
  check("genuine streamed model reply received", first.reply && /\b4\b|four/i.test(first.reply), first.reply?.slice(0, 160) ?? first.sent);

  // 6-7: context-aware follow-up.
  const second = await converse("Now add 3 to that answer and reply with just the number.", 180_000);
  check("follow-up reply understands the prior turn", second.reply && /\b7\b|seven/i.test(second.reply), second.reply?.slice(0, 160) ?? second.sent);

  // 8-10: persistence and reopen without inference.
  const savedBefore = await evaluate("(async()=>{ try { return await window.__TAURI_INTERNALS__.invoke('chat_list') } catch(e){ return 'ERR:'+e } })()");
  const list = Array.isArray(savedBefore) ? savedBefore : savedBefore?.chats ?? [];
  const saved = [...list].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
  check("conversation persisted in the app store", Boolean(saved?.id), saved?.title);

  await send("Page.reload", { ignoreCache: false });
  await sleep(5000);
  const countBeforeReopen = Number(await assistantCount()) || 0;
  const reopened = saved?.id
    ? await evaluate(`(async()=>{ try { return await window.__TAURI_INTERNALS__.invoke('chat_select', { id: ${JSON.stringify(saved.id)} }) } catch(e){ return 'ERR:'+e } })()`)
    : null;
  await sleep(3000);
  const reopenedText = await bodyText();
  const countAfterReopen = Number(await assistantCount()) || 0;
  check("saved conversation reopens after reload",
    typeof reopenedText === "string" && /2 \+ 2|In one short sentence/i.test(reopenedText), String(reopened).slice(0, 120));
  check("reopen starts no new inference", countAfterReopen <= countBeforeReopen && (await busy()) === false,
    `assistant messages ${countBeforeReopen} -> ${countAfterReopen}`);
} catch (error) {
  check("native free conversation journey", false, error?.message ?? error);
} finally {
  try { ws?.close(); } catch { /* closed */ }
  try { child.kill(); } catch { /* gone */ }
  const failed = results.filter((result) => !result.pass).length;
  console.log(`\n${results.length - failed}/${results.length} native conversation checks passed`);
  if (failed) exitCode = 1;
}
process.exit(exitCode);
