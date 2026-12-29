import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isolatedFixture, runtimeProject } from "../scripts/packaged-test-fixture.mjs";
import { execFileSync } from "node:child_process";

const exe = path.resolve("src-tauri/target-test/release/paige-desktop.exe");
const fixture = isolatedFixture(runtimeProject());
const webview = fixture.env.WEBVIEW2_USER_DATA_FOLDER;

const env = {
  ...fixture.env,
  // Fixed port + explicit address: removes "port 0 discovery" as a variable.
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222 --remote-debugging-address=127.0.0.1",
  PAIGE_TEST_GATEWAY: "1",
  PAIGE_BROKER_TEST_MODE: "1",
};

const child = spawn(exe, [], { env, stdio: "ignore" });
console.log("app pid", child.pid);
await new Promise((r) => setTimeout(r, 12000));

const tree = (pid) => {
  try {
    return execFileSync("powershell", ["-NoProfile", "-Command",
      `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -eq ${pid} -or $_.ParentProcessId -eq ${pid} } | For-Object { "$($_.Name):$($_.ProcessId)" }`],
      { encoding: "utf8" }).trim().split(/\r?\n/).filter(Boolean);
  } catch { return []; }
};
console.log("process tree:", tree(child.pid).join(", ") || "(only the app)");

const webviewKids = (() => {
  try {
    return execFileSync("powershell", ["-NoProfile", "-Command",
      `Get-Process msedgewebview2 -EA SilentlyContinue | Measure-Object | For-Object Count`],
      { encoding: "utf8" }).trim();
  } catch { return "?"; }
})();
console.log("msedgewebview2 processes running:", webviewKids);

console.log("webview dir exists:", fs.existsSync(webview));
if (fs.existsSync(webview)) console.log("  contents:", fs.readdirSync(webview).join(", ") || "(empty)");
const ebw = path.join(webview, "EBWebView");
console.log("EBWebView dir exists:", fs.existsSync(ebw), fs.existsSync(ebw) ? fs.readdirSync(ebw).slice(0, 8).join(", ") : "");
console.log("DevToolsActivePort anywhere under webview root:",
  [path.join(webview, "DevToolsActivePort"), path.join(ebw, "DevToolsActivePort")].filter((p) => fs.existsSync(p)).join(",") || "none");

let endpoint = "unreachable";
try {
  const r = await fetch("http://127.0.0.1:9222/json/version", { signal: AbortSignal.timeout(4000) });
  endpoint = `${r.status} ${(await r.text()).slice(0, 120)}`;
} catch (e) { endpoint = "FAILED: " + e.message; }
console.log("CDP endpoint:", endpoint);

console.log("\n=== is remote debugging blocked by policy? ===");
for (const hive of ["HKCU", "HKLM"]) {
  for (const key of ["Software\\Policies\\Microsoft\\Edge", "Software\\Policies\\Microsoft\\Edge\\WebView2", "Software\\Microsoft\\EdgeUpdate"]) {
    try {
      const out = execFileSync("reg", ["query", `${hive}\\${key}`, "/v", "RemoteDebuggingAllowed"], { encoding: "utf8" });
      console.log(`  ${hive}\\${key} ->`, out.split(/\r?\n/).filter((l) => l.includes("REG_")).join(" ").trim());
    } catch { /* key absent */ }
  }
}

child.kill();
console.log("\ncleanup: app killed; fixture left at", fixture.root);
