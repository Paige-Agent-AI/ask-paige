#!/usr/bin/env node
// Native workspace UI journey against the REAL release executable.
// Drives the compiled WebView over CDP, clicks the actual rendered controls
// and reads what the owner would see. No stubbing, no broker bypass needed.
//
// Run: node scripts/test-native-workspace-runtime.mjs
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.env.PAIGE_EXE
  ? path.resolve(process.env.PAIGE_EXE)
  : path.join(root, "src-tauri/target/release/paige-desktop.exe");
const PORT = 9236;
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
      const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      if (response.ok) {
        const list = await response.json();
        const pages = list.filter((entry) => entry.type === "page" && entry.webSocketDebuggerUrl);
        const page = pages.find((entry) => /tauri\.localhost/.test(entry.url))
          ?? pages.find((entry) => entry.url && entry.url !== "about:blank" && !entry.url.startsWith("devtools://"));
        if (page) { target = page; break; }
      }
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
  await sleep(1500);

  const click = (label) => evaluate(`(()=>{ const el=[...document.querySelectorAll('button,a')].find(e=>(e.getAttribute('aria-label')||e.textContent||'').trim().startsWith(${JSON.stringify(label)})); if(!el) return 'MISSING'; el.click(); return 'clicked'; })()`);
  const mainText = () => evaluate("document.querySelector('#app-main')?.innerText?.slice(0,400) ?? ''");

  check("workspace shell rendered", (await evaluate("!!document.querySelector('#app-main') && !!document.querySelector('.rail')")) === true);

  await click("Projects");
  await sleep(300);
  const projects = await mainText();
  check("Projects destination opens", /Projects/.test(projects), projects.split("\n")[0]);

  await click("Models & Connections");
  await sleep(300);
  const models = await mainText();
  check("Models & Connections destination opens", /Models & Connections/.test(models), models.split("\n")[0]);

  await click("Account options");
  await sleep(250);
  const account = await evaluate("document.querySelector('.rail-account-panel')?.innerText ?? ''");
  check("account menu is available with settings", /Settings/.test(account), account.replace(/\n/g, " | ").slice(0, 120));
  check("no owner sign-out control is invented natively", !/Sign out/.test(account), account.replace(/\n/g, " | ").slice(0, 120));
  await evaluate("document.querySelector('.rail-account-panel')?.hidePopover?.()");

  await click("Ask PAIGE");
  await sleep(300);
  await click("Workbench");
  await sleep(300);
  const tabs = await evaluate("[...document.querySelectorAll('[role=tab]')].map(t=>t.textContent.trim())");
  check("Workbench exposes its views", Array.isArray(tabs) && ["Plan", "Changes", "Versions", "Files", "Terminal", "Activity"].every((t) => tabs.includes(t)), (tabs ?? []).join(", "));
  const versionsTab = await evaluate("(()=>{ const t=[...document.querySelectorAll('[role=tab]')].find(t=>t.textContent.trim()==='Versions'); t?.click(); return !!t; })()");
  await sleep(250);
  const panel = await evaluate("document.getElementById('workbench-view-Versions')?.innerText?.slice(0,200) ?? ''");
  check("Versions view renders its review surface", versionsTab && /drafts|versions/i.test(panel), panel.replace(/\n/g, " | "));

  const typed = await evaluate(`(()=>{ const t=document.querySelector('textarea'); if(!t) return 'MISSING';
    const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
    const before=t.getBoundingClientRect().height;
    setter.call(t, Array.from({length:8},(_,i)=>'native line '+(i+1)).join('\\n'));
    t.dispatchEvent(new Event('input',{bubbles:true}));
    return new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r({before, after:t.getBoundingClientRect().height, disabled:t.disabled}))));
  })()`);
  check("composer accepts a multiline draft and expands",
    typed?.disabled === false && typed?.after > typed?.before, JSON.stringify(typed));
} catch (error) {
  check("native workspace journey", false, error?.message ?? error);
} finally {
  try { ws?.close(); } catch { /* closed */ }
  try { child.kill(); } catch { /* gone */ }
  const failed = results.filter((result) => !result.pass).length;
  console.log(`\n${results.length - failed}/${results.length} native workspace checks passed`);
  if (failed) exitCode = 1;
}
process.exit(exitCode);
