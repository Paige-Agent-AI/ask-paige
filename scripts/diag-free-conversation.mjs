#!/usr/bin/env node
// Diagnostic for the Free Auto conversation path: captures the exact ask_send
// result, the streamed DOM text over time and WebView console errors.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = path.join(root, "src-tauri/target/release/paige-desktop.exe");
const PORT = 9238;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const child = spawn(exe, [], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
  stdio: "ignore",
});
let ws;
try {
  let target = null;
  for (let attempt = 0; attempt < 120; attempt++) {
    await sleep(500);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = list.filter((e) => e.type === "page" && e.webSocketDebuggerUrl)
        .find((e) => /tauri\.localhost/.test(e.url));
      if (target) break;
    } catch { /* not up */ }
  }
  if (!target) throw new Error("no DevTools target");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("ws failed")); setTimeout(() => rej(new Error("ws timeout")), 10000); });
  let nextId = 1;
  const pending = new Map();
  const events = [];
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    else if (message.method === "Runtime.consoleAPICalled") events.push(message.params.args?.map((a) => a.value ?? a.description).join(" "));
    else if (message.method === "Runtime.exceptionThrown") events.push("EXCEPTION " + (message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text));
  };
  const send = (method, params = {}) => new Promise((resolve) => { const id = nextId++; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const m = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    return m.result?.exceptionDetails ? `EXCEPTION ${m.result.exceptionDetails.text}` : m.result?.result?.value;
  };
  await send("Runtime.enable");
  await sleep(2500);

  console.log("--- ask_status ---");
  const status = await evaluate("(async()=>{ try { return await window.__TAURI_INTERNALS__.invoke('ask_status') } catch(e){ return 'ERR:'+e } })()");
  console.log(JSON.stringify(status?.gateways ?? status));

  console.log("--- ask_send ---");
  const sent = await evaluate(`(async()=>{ try { return await window.__TAURI_INTERNALS__.invoke('ask_send', { request: { message: 'Hello PAIGE. Reply with one short sentence about what you can help with.', chatId: null } }) } catch(e){ return 'ERR:'+e } })()`);
  console.log(JSON.stringify(sent));

  console.log("--- stream ---");
  let last = "";
  for (let tick = 0; tick < 30; tick++) {
    await sleep(3000);
    const text = await evaluate("document.body.innerText");
    const busy = await evaluate("!![...document.querySelectorAll('button')].find(b=>/^(Cancel|Pause)$/.test(b.textContent.trim()))");
    const tail = String(text).slice(-400).replace(/\n+/g, " | ");
    if (tail !== last) { console.log(`t+${(tick + 1) * 3}s busy=${busy}: ${tail.slice(0, 300)}`); last = tail; }
    if (!busy && tick > 1) break;
  }
  console.log("--- console ---");
  console.log(events.slice(-15).join("\n"));
} finally {
  try { ws?.close(); } catch { /* closed */ }
  try { child.kill(); } catch { /* gone */ }
}
