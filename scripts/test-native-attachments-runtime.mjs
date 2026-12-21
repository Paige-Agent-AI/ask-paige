#!/usr/bin/env node
// Native attachment and file inspection journey against the REAL release
// executable. Drives the compiled WebView over the Chrome DevTools Protocol
// and calls the application's own IPC commands; nothing is stubbed.
//
// Run: node scripts/test-native-attachments-runtime.mjs
// Requires the release build at src-tauri/target/release/paige-desktop.exe.
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.env.PAIGE_EXE
  ? path.resolve(process.env.PAIGE_EXE)
  : path.join(root, "src-tauri/target/release/paige-desktop.exe");
const PORT = 9235;
const LAB = "C:\\Users\\tonig\\paige-desktop-lab";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass: !!pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `   [${String(detail).slice(0, 220)}]` : ""}`);
};

if (!fs.existsSync(exe)) {
  console.error(`missing release executable: ${exe}`);
  process.exit(1);
}

// ---- deterministic fixtures inside the compile-time lab root ----
fs.mkdirSync(LAB, { recursive: true });
const markdown = "# Native journey\n\nThe broker inspected this file over real IPC.\n";
const textPath = path.join(LAB, "native-journey.md");
fs.writeFileSync(textPath, markdown);
const pngPath = path.join(LAB, "native-journey.png");
fs.copyFileSync(path.join(root, "public", "favicon.png"), pngPath);
const unsupportedPath = path.join(LAB, "native-journey.bin");
fs.writeFileSync(unsupportedPath, Buffer.from([0, 1, 2, 3]));
const expected = {
  text: createHash("sha256").update(markdown).digest("hex"),
  png: createHash("sha256").update(fs.readFileSync(pngPath)).digest("hex"),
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
    if (message.result?.exceptionDetails) return { exception: message.result.exceptionDetails.text };
    return message.result?.result?.value;
  };
  await send("Runtime.enable");
  await sleep(1500);

  const render = await evaluate("document.querySelector('#root')?.children.length ?? 0");
  check("native application rendered", render > 0, `root children=${render}`);
  const internals = await evaluate("typeof window.__TAURI_INTERNALS__");
  check("Tauri IPC internals present", internals === "object", String(internals));

  const inspect = (paths) => evaluate(`(async()=>{ try { return await window.__TAURI_INTERNALS__.invoke('attachment_inspect',{
    paths:${JSON.stringify(paths)}, chatId:null, pendingProject:null, availableBytes:8388608 }) } catch(e){ return 'ERR:'+e } })()`);

  const text = await inspect([textPath]);
  const textResult = Array.isArray(text) ? text[0] : null;
  check("text attachment inspected over real IPC", textResult?.state === "ready" && textResult?.kind === "text",
    JSON.stringify(textResult));
  check("text attachment reports exact bytes and digest",
    textResult?.bytes === Buffer.byteLength(markdown) && textResult?.sha256 === expected.text,
    `${textResult?.bytes} bytes ${textResult?.sha256}`);

  const image = await inspect([pngPath]);
  const imageResult = Array.isArray(image) ? image[0] : null;
  check("image attachment inspected with a real thumbnail",
    imageResult?.state === "ready" && imageResult?.kind === "image" &&
      imageResult?.sha256 === expected.png && /^data:image\/png;base64,/.test(imageResult?.thumbnail ?? ""),
    `${imageResult?.bytes} bytes ${String(imageResult?.thumbnail).slice(0, 32)}`);

  const unsupported = await inspect([unsupportedPath]);
  const unsupportedResult = Array.isArray(unsupported) ? unsupported[0] : null;
  check("unsupported format is explained, not staged",
    unsupportedResult?.state === "unsupported" && /PNG|text file/.test(unsupportedResult?.detail ?? ""),
    unsupportedResult?.detail);

  const malformed = await inspect(["..\\outside.txt"]);
  const malformedResult = Array.isArray(malformed) ? malformed[0] : null;
  check("malformed path is refused with a reason",
    malformedResult?.state === "failed" && Boolean(malformedResult?.detail), malformedResult?.detail);

  const oversize = await evaluate(`(async()=>{ try { return await window.__TAURI_INTERNALS__.invoke('attachment_inspect',{
    paths:${JSON.stringify([textPath])}, chatId:null, pendingProject:null, availableBytes:1 }) } catch(e){ return 'ERR:'+e } })()`);
  const oversizeResult = Array.isArray(oversize) ? oversize[0] : null;
  check("size limit is enforced with a message",
    oversizeResult?.state === "failed" && /size limit/.test(oversizeResult?.detail ?? ""), oversizeResult?.detail);
} catch (error) {
  check("native attachment journey", false, error?.message ?? error);
} finally {
  try { ws?.close(); } catch { /* already closed */ }
  try { child.kill(); } catch { /* already gone */ }
  const failed = results.filter((result) => !result.pass).length;
  console.log(`\n${results.length - failed}/${results.length} native attachment checks passed`);
  if (failed) exitCode = 1;
}
process.exit(exitCode);
