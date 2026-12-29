import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { startHarness, packagedPage, isolatedFixture, runtimeProject } from "../scripts/packaged-test-fixture.mjs";

const root = path.resolve(".");
const exe = path.resolve("src-tauri/target-test/release/paige-desktop.exe");
const fixture = isolatedFixture(runtimeProject());

// Deliberately NO WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: this must come from the config layer.
const env = { ...fixture.env, PAIGE_TEST_GATEWAY: "1", PAIGE_BROKER_TEST_MODE: "1" };
delete env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;

const child = spawn(exe, [], { env, stdio: "ignore" });
console.log("app pid", child.pid, "(config-level debug port only)");

let portFile = null, port = null, pages = null;
for (let i = 0; i < 30 && !pages; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const wv = env.WEBVIEW2_USER_DATA_FOLDER;
  const cands = [path.join(wv, "DevToolsActivePort"), path.join(wv, "EBWebView", "DevToolsActivePort")];
  portFile = cands.find((p) => fs.existsSync(p)) || null;
  if (portFile) {
    port = Number(fs.readFileSync(portFile, "utf8").split("\n")[0].trim());
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) pages = await r.json();
    } catch { }
  }
  if (i % 5 === 0) console.log(`  t+${i + 1}s portFile=${portFile ? "yes" : "no"} port=${port ?? "-"} pages=${pages ? pages.length : 0}`);
}

console.log("\nDevToolsActivePort :", portFile ? `FOUND (port ${port})` : "still absent");
if (pages) {
  console.log("CDP page list:");
  for (const p of pages) console.log(`   [${p.type}] ${String(p.url).slice(0, 70)}`);
  const page = packagedPage(pages);
  console.log("packagedPage match:", page ? "YES -> app page attachable" : "no (list shown above)");
  if (page) {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(Error("ws")); setTimeout(() => rej(Error("t")), 8000); });
    const reply = await new Promise((res) => {
      ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id === 1) res(m); };
      ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "document.title", returnByValue: true } }));
    });
    console.log("Runtime.evaluate document.title =", JSON.stringify(reply.result?.result?.value));
    ws.close();
  }
}
child.kill();
process.exitCode = pages ? 0 : 1;
