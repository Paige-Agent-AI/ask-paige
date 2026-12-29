#!/usr/bin/env node
// Windows, Node 26. PAIGE_EXE must point to the reviewed, packaged release
// built with the restrictive offline guard. Never point this at an installed app.
// This test exercises rendered history only. No send, resume or grant commands.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";

import os from "node:os";

import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../", import.meta.url));
const exe = path.resolve(process.env.PAIGE_EXE || path.join(source, "src-tauri/target/release/paige-desktop.exe"));
assert.equal(process.platform, "win32");
const binary = fs.readFileSync(exe);
assert(binary.includes("PAIGE_OFFLINE_FIXTURE") && binary.includes("Command unavailable in offline qualification"),
  "Missing offline build guard");
for (const flag of ["PAIGE_TEST_GATEWAY", "PAIGE_BROKER_TEST_MODE"]) {
  assert(!binary.includes(flag), "Refusing a test-bypass build");
}
const digest = value => createHash("sha256").update(value).digest("hex");
const binarySha256 = digest(binary);
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "ask-founder-reopen-"));
const active = "chat-381";
const turn = "fixture-paused-39";
const hold = "Offline fixture paused for manual review";
const total = 77;
const now = 1_800_000_000_000;

function seed(root) {
  const messages = Array.from({ length: total }, (_, i) => ({
    role: i % 2 ? "assistant" : "user",
    turn_id: i === total - 1 ? turn : "fixture-turn-" + (1 + Math.floor(i / 2)),
    text: "Reading marker " + i + ". " + Array.from({ length: 4 }, (_, n) =>
      "Observation " + (n + 1) + " records the light and wind at station " + i +
      " during the synthetic winter survey.").join(" "),
  }));
  const chat = {
    id: active, title: "Winter survey", created_at: now, updated_at: now,
    archived: false, messages, no_project: true, project_roots: [],
    workflow_runs: [{ template: "engineering_v1", turn_id: turn, requested_at: now, workspace_root: root }],
    execution: [{ turn_id: turn, timestamp: now, kind: "model_turn", tool: "task_paused",
      gateway: "offline", model: "synthetic", outcome: "paused", summary: hold, details: "{}", actor: "agent" }],
  };
  const paused = {
    turn_id: turn, model: { id: "synthetic", gateway: "offline", coding_tier: 1, tools: false, context_bytes: 8192 },
    root, messages: [{ role: "user", content: messages.at(-1).text }], rounds: 1,
    pending: [], in_flight: null, blocked: hold, seen_calls: [], verified_edits: [], workspace_access: [false, false],
  };
  const newer = { id: "chat-382", title: "Newer unrelated chat", created_at: now + 1, updated_at: now + 1,
    archived: false, messages: [], execution: [] };
  return { version: 1, chats: [newer, chat], active_id: active, checkpoints: { [active]: paused } };
}

function profile(name, populated) {
  const dir = path.join(fixture, name);
  fs.mkdirSync(dir);
  const sub = key => {
    const folder = path.join(dir, key);
    fs.mkdirSync(folder, { recursive: true });
    return folder;
  };
  fs.writeFileSync(path.join(dir, ".fixture"), "ask-founder-v1");
  const settings = sub("settings");
  const webview = sub("webview");
  const tmp = sub("temp");
  const home = sub("user");
  const chats = path.join(settings, "chats.json");
  const data = populated ? seed(sub("workspace")) : { version: 1, chats: [], active_id: null };
  fs.writeFileSync(chats, JSON.stringify(data));
  const config = path.join(settings, "gateways.json");
  const prefs = { selection: "auto", sovereign_window: { enabled: false, start_hour: 9, end_hour: 19 } };
  fs.writeFileSync(config, JSON.stringify(prefs));
  const system = process.env.SystemRoot;
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(ProgramFiles(?:\(x86\))?|ProgramW6432|PROCESSOR_ARCHITECTURE|OS|COMSPEC|SystemDrive|PATHEXT|NUMBER_OF_PROCESSORS)$/i.test(k))),
    SystemRoot: system, WINDIR: system, PATH: path.join(system, "System32") + ";" + system,
    USERPROFILE: home, HOME: home, TEMP: tmp, TMP: tmp, APPDATA: sub("roaming"), LOCALAPPDATA: sub("local"),
    PAIGE_TEST_CONFIG_DIR: settings, PAIGE_OFFLINE_FIXTURE: dir, WEBVIEW2_USER_DATA_FOLDER: webview,
  };
  return { dir, env, chats, webview, populated, config, configDigest: digest(fs.readFileSync(config)), original: digest(fs.readFileSync(chats)) };
}



// Request a normal WM_CLOSE on our process only. Forced cleanup always fails the test.
async function close(app, exited) {
  if (!app.pid) return;
  assert.equal(app.exitCode, null, "Unexpected early app exit");
  const system = path.join(process.env.SystemRoot, "System32");
  const closed = spawnSync(path.join(system, "WindowsPowerShell/v1.0/powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", "if (!(Get-Process -Id " + app.pid + ").CloseMainWindow()) { exit 2 }"],
    { windowsHide: true, timeout: 6000, stdio: "ignore" });
  if (closed.status !== 0 || !await Promise.race([exited, wait(12000, false, { ref: false })])) {
    if (app.exitCode === null && app.signalCode === null) {
      spawnSync(path.join(system, "taskkill.exe"), ["/PID", String(app.pid), "/T", "/F"],
        { windowsHide: true, timeout: 5000, stdio: "ignore" });
    }
    throw new Error("The test instance did not close cleanly");
  }
  assert.equal(app.exitCode, 0, "Desktop did not exit normally");
}

async function nativeCheck(profile, phase) {
  const app=spawn(exe, [], {cwd:profile.dir,windowsHide:true,stdio:["ignore","ignore","pipe"],
    env:{...profile.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--force-renderer-accessibility --disable-background-networking --disable-component-update --disable-sync"}});
  let attempted=false;
  app.stderr.on("data", chunk => {if(chunk.includes("Unexpected execution attempt"))attempted=true;});
  const exited=new Promise(resolve=>app.once("exit",()=>resolve(true)));
  try {
    await new Promise((resolve,reject)=>{app.once("spawn",resolve);app.once("error",reject);});
    const check=spawnSync("pwsh.exe",["-NoProfile","-NonInteractive","-File",path.join(source,"scripts/founder-window.ps1"),String(app.pid),phase,String(total)],{env:{...process.env,PAIGE_EXE:exe},windowsHide:true,timeout:47000,encoding:"utf8"});
    console.log(phase,check.status,check.stdout?.trim().slice(0,400),check.stderr?.slice(0,750));
    assert.equal(check.status,0);
    const facts=JSON.parse(check.stdout);
    assert(facts.title && facts.focus && facts.workbench);
    if(profile.populated) assert(facts.rows===total && facts.active && facts.paused && facts.first>=0 && facts.scroll>25 && facts.scroll<75);
    else assert(!facts.rows && !facts.active && !facts.paused && facts.view>0);
    return {...facts,pid:app.pid};
  } finally {
    await close(app,exited);
    assert(!attempted && fs.readdirSync(profile.webview).length);
    assert.equal(digest(fs.readFileSync(profile.chats)),profile.original);
    assert.equal(digest(fs.readFileSync(profile.config)),profile.configDigest);
    assert.deepEqual(fs.readdirSync(path.dirname(profile.config)).filter(name=>!["chats.json","gateways.json","chats.lock"].includes(name)),[]);
  }
}
{
  const sample=profile("history",true);
  const before=await nativeCheck(sample,"before");
  const after=await nativeCheck(sample,"after");
  assert(after.maxObservedShift<=3 && before.pid!==after.pid && before.first===after.first && Math.abs(before.offset-after.offset)<=3);
  const fresh=await nativeCheck(profile("fresh",false),"fresh");
  console.log(JSON.stringify({result:"PASS",binarySha256,before,after,fresh,unchangedChatAndWork:true,unchangedSettings:true}));
  process.exit(0);
}
