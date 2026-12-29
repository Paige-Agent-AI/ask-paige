import { spawn, execFileSync } from "node:child_process";
import path from "node:path";
import { isolatedFixture, runtimeProject } from "../scripts/packaged-test-fixture.mjs";

const exe = path.resolve("src-tauri/target-test/release/paige-desktop.exe");
const fixture = isolatedFixture(runtimeProject());

const child = spawn(exe, [], {
  env: {
    ...fixture.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9223 --remote-debugging-address=127.0.0.1",
    PAIGE_TEST_GATEWAY: "1", PAIGE_BROKER_TEST_MODE: "1",
  },
  stdio: "ignore",
});
await new Promise((r) => setTimeout(r, 11000));

let out = "";
try {
  out = execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass",
    "-File", "C:\\Users\\tonig\\paige\\ops\\dump-webview-cmdline.ps1"],
  { encoding: "utf8", maxBuffer: 8 << 20 });
} catch (e) { out = "(error) " + String(e.message).slice(0, 200); }

const lines = out.split(/\r?\n/);
for (const l of lines.slice(0, 6)) console.log(l.slice(0, 400));

console.log("\nremote-debugging present in real browser cmdline:", /remote-debugging/i.test(out) ? "YES" : "NO  <-- the env var was overridden");
console.log("tao/WebView2 own args visible:", /embedded-browser-webview|msSmartScreenProtection|edge-webview/i.test(out) ? "YES" : "no");

let listeners = "?";
try {
  listeners = execFileSync("powershell", ["-NoProfile", "-Command",
    "(Get-NetTCPConnection -State Listen -LocalPort 9223 -ErrorAction SilentlyContinue | Measure-Object).Count"],
  { encoding: "utf8" }).trim();
} catch { }
console.log("listeners on 9223:", listeners);

child.kill();
