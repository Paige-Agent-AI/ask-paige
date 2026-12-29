import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { isolatedFixture, runtimeProject } from "../scripts/packaged-test-fixture.mjs";

const exe = path.resolve("src-tauri/target-test/release/paige-desktop.exe");
const fixture = isolatedFixture(runtimeProject());
const wv = fixture.env.WEBVIEW2_USER_DATA_FOLDER;

const child = spawn(exe, [], {
  env: {
    ...fixture.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9223 --remote-debugging-address=127.0.0.1",
    PAIGE_TEST_GATEWAY: "1", PAIGE_BROKER_TEST_MODE: "1",
  },
  stdio: "ignore",
});
await new Promise((r) => setTimeout(r, 12000));

const ps = (cmd) => { try { return execFileSync("powershell", ["-NoProfile", "-Command", cmd], { encoding: "utf8" }).trim(); } catch (e) { return "(err " + e.message.slice(0, 60) + ")"; } };

console.log("msedgewebview2 count:", ps("(Get-Process msedgewebview2 -ErrorAction SilentlyContinue).Count"));
console.log("app window title    :", ps("(Get-Process -Id " + child.pid + " -ErrorAction SilentlyContinue).MainWindowTitle"));

const found = [];
const walk = (dir, depth) => {
  if (depth > 4) return;
  let items = [];
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const it of items) {
    const p = path.join(dir, it.name);
    if (it.isDirectory()) walk(p, depth + 1);
    else if (/DevToolsActivePort/i.test(it.name)) found.push(p);
  }
};
walk(wv, 0);
console.log("DevToolsActivePort  :", found.length ? found.join(", ") : "NONE found under the webview data dir");

try {
  const r = await fetch("http://127.0.0.1:9223/json/version", { signal: AbortSignal.timeout(4000) });
  console.log("CDP 9223            :", r.status, (await r.text()).slice(0, 140));
} catch (e) { console.log("CDP 9223            : UNREACHABLE -", e.message); }

const policyScript = [
  "$hits = @()",
  "foreach ($h in @('HKCU:','HKLM:')) {",
  "  foreach ($k in @('Software\\Policies\\Microsoft\\Edge','Software\\Policies\\Microsoft\\Edge\\WebView2')) {",
  "    $p = $h + $k",
  "    if (Test-Path $p) {",
  "      $props = (Get-Item $p).Property | Where-Object { $_ -match 'Remote|Debug|Browser' }",
  "      foreach ($x in $props) { $hits += ($p + ' -> ' + $x + '=' + (Get-ItemPropertyValue $p -Name $x)) }",
  "    }",
  "  }",
  "}",
  "if ($hits.Count) { $hits -join \"`n\" } else { 'no WebView2/Edge remote-debugging policy values found' }",
].join("\n");
console.log("\npolicy:\n ", ps(policyScript).split("\n").join("\n  "));

child.kill();
fs.rmSync(fixture.root, { recursive: true, force: true });
console.log("\napp killed, fixture removed");
