import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { isolatedFixture, runtimeProject, ownPagePort } from "../scripts/packaged-test-fixture.mjs";

const exe = path.resolve("src-tauri/target-test/release/paige-desktop.exe");
console.log("exe:", fs.existsSync(exe) ? exe : "MISSING");

// Mirror the suite environment exactly.
let fixture;
try { fixture = isolatedFixture(runtimeProject()); console.log("fixture root:", fixture.root, "\nproject:", fixture.project); }
catch (e) { console.log("FIXTURE FAILED:", e.message); process.exit(1); }

const env = {
  ...fixture.env,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=0",
  PAIGE_TEST_GATEWAY: "1",
  PAIGE_BROKER_TEST_MODE: "1",
};
console.log("\nenv dirs handed to the app:");
for (const k of ["APPDATA", "LOCALAPPDATA", "USERPROFILE", "TEMP", "WEBVIEW2_USER_DATA_FOLDER", "PAIGE_TEST_CONFIG_DIR"]) {
  console.log(`  ${k.padEnd(26)} ${env[k]}`);
}
console.log("  PAIGE_OFFLINE_FIXTURE set?  ", env.PAIGE_OFFLINE_FIXTURE !== undefined || process.env.PAIGE_OFFLINE_FIXTURE !== undefined);

const child = spawn(exe, [], { env, stdio: "ignore" });
console.log("\nspawned pid", child.pid);
let exit = null;
child.once("exit", (code, sig) => { exit = { code, sig }; });

const webview = env.WEBVIEW2_USER_DATA_FOLDER;
for (let i = 0; i < 20; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const alive = exit === null;
  const portFile = [
    path.join(webview, "DevToolsActivePort"),
    path.join(webview, "EBWebView", "DevToolsActivePort"),
  ].find((p) => fs.existsSync(p));
  const port = ownPagePort(child, webview);
  if (i % 3 === 0 || !alive) {
    console.log(`  t+${i + 1}s alive=${alive} portFile=${portFile ? path.basename(path.dirname(portFile)) : "none"} ownPagePort=${port ?? "-"}`);
  }
  if (!alive) break;
}

console.log("\nexit:", exit ? JSON.stringify(exit) : "still running");
if (!exit) { child.kill(); console.log("killed after observation window"); }

// Does the lab directory requirement hold on this machine?
const lab = path.join(os.homedir(), "paige-desktop-lab");
console.log("lab exists:", fs.existsSync(lab), "| is dir:", (() => { try { return fs.lstatSync(lab).isDirectory(); } catch { return false; } })());
