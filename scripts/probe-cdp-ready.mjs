import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { startHarness, packagedPage, isolatedFixture, ownPagePort, runtimeProject } from "../scripts/packaged-test-fixture.mjs";

const root = path.resolve(".");
const exe = path.resolve("src-tauri/target-test/release/paige-desktop.exe");
console.log("image sha256:", execFileSync("powershell", ["-NoProfile", "-Command", `(Get-FileHash '${exe}').Hash.ToLower()`], { encoding: "utf8" }).trim());

const fixture = isolatedFixture(runtimeProject());
const harness = await startHarness(root, fixture.env);
console.log("harness gateway: bound on 41011");

const child = spawn(exe, [], {
  env: {
    ...fixture.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=0",
    PAIGE_TEST_GATEWAY: "1",
    PAIGE_BROKER_TEST_MODE: "1",
  },
  stdio: "ignore",
});

let page = null, port = null, attempts = 0;
for (let i = 0; i < 60 && !page; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  attempts = i + 1;
  port = ownPagePort(child, fixture.env.WEBVIEW2_USER_DATA_FOLDER);
  if (!port) continue;
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/list`);
    if (r.ok) page = packagedPage(await r.json());
  } catch { }
}

console.log(`\nDevToolsActivePort discovered: ${port ? "YES on port " + port : "NO"} after ${attempts}s`);
console.log("app page attachable over CDP:", page ? "YES" : "NO");
if (page) console.log("  url:", page.url, "\n  ws:", (page.webSocketDebuggerUrl || "").slice(0, 60) + "...");

// Prove the transport end-to-end: open a socket and read back a value.
if (page) {
  try {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(Error("ws")); setTimeout(() => rej(Error("timeout")), 8000); });
    const id = 1;
    const reply = await new Promise((res) => {
      ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id === id) res(m); };
      ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: "1+1", returnByValue: true } }));
    });
    console.log("Runtime.evaluate 1+1 =", JSON.stringify(reply.result?.result?.value));
    ws.close();
  } catch (e) { console.log("cdp round-trip FAILED:", e.message); }
}

child.kill(); harness.kill();
process.exitCode = page ? 0 : 1;
