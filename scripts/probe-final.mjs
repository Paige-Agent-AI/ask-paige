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
await new Promise((r) => setTimeout(r, 12000));
try {
  console.log(execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass",
    "-File", "C:\\Users\\tonig\\paige\\ops\\which-process-has-debug.ps1"], { encoding: "utf8", maxBuffer: 8 << 20 }));
} catch (e) { console.log("(err)", String(e.message).slice(0, 300)); }
child.kill();
