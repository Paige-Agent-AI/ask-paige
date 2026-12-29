import { spawn, execFileSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { isolatedFixture, runtimeProject } from "../scripts/packaged-test-fixture.mjs";

const exe = path.resolve("src-tauri/target-test/release/paige-desktop.exe");
const fixture = isolatedFixture(runtimeProject());
const env = { ...fixture.env, PAIGE_TEST_GATEWAY: "1", PAIGE_BROKER_TEST_MODE: "1" };
delete env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;

const child = spawn(exe, [], { env, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 9000));

const dumpFile = "C:\\Users\\tonig\\paige\\ops\\dump-webview-cmdline.ps1";
let out = "";
try { out = execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", dumpFile], { encoding: "utf8", maxBuffer: 8 << 20 }); }
catch (e) { out = "(dump error)"; }

const lines = out.split(/\r?\n/);
console.log("sampled browser-process lines:", lines.filter((l) => l.startsWith("PID")).length);
console.log("contains --remote-debugging-port=9223 :", out.includes("--remote-debugging-port=9223"));
console.log("contains --remote-debugging-address   :", out.includes("--remote-debugging-address"));
console.log("contains wry default msSmartScreen    :", out.includes("msSmartScreenProtection"));
console.log("\nfirst block:\n" + lines.slice(0, 3).map((l) => l.slice(0, 380)).join("\n"));

// Is anything bound on 9223 at all?
let bound = "?";
try { bound = execFileSync("powershell", ["-NoProfile", "-Command", "(Get-NetTCPConnection -State Listen -LocalPort 9223 -EA SilentlyContinue | Measure-Object).Count"], { encoding: "utf8" }).trim(); } catch { }
console.log("\nlisteners on 9223:", bound);

child.kill();
