// Packaged Windows qualification only. No changes to the application's allowed origins.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { packagingEvidence, checkPackaging } from "./verify-packaging.mjs";

export function packagedPage(pages) {
  if (!Array.isArray(pages)) return undefined;
  const matches = pages.filter(p => p?.type === "page" && p.webSocketDebuggerUrl &&
    typeof p.url === "string" && (p.url === "http://tauri.localhost/" ||
      p.url.startsWith("http://tauri.localhost/#workspace/")));
  if (matches.length === 1) return matches[0];
}

export function testImage(repo, override, kind = "test", expected = process.env.PAIGE_TEST_IMAGE_SHA256) {
  const exe = path.resolve(override || path.join(repo, "src-tauri/target-test/release/paige-desktop.exe"));
  const image = packagingEvidence(exe);
  checkPackaging(image, expected, kind);
  console.log("Image SHA256", image.digest);
  return exe;
}

export function isolatedFixture(projectRoot, continuation = false) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "ask-founder-reopen-"));
  const root = path.join(parent,"profile");
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root,".fixture"),"ask-founder-v1",{flag:"wx"});
  const project = path.join(projectRoot ?? root, "project");
  if (continuation && (!projectRoot || !path.basename(projectRoot).startsWith("continuation-")))
    throw Error("Expected a dedicated continuation fixture");
  const settings = path.join(continuation ? projectRoot : root, "settings");
  fs.mkdirSync(project);
  fs.mkdirSync(settings);
  if (continuation) fs.writeFileSync(path.join(projectRoot, ".fixture"), path.basename(parent), {flag:"wx"});
  fs.writeFileSync(path.join(project, "README.md"), "Winter survey fixture\n", {flag:"wx"});
  const sub = name => { const p=path.join(root,name); fs.mkdirSync(p); return p; };
  const home=sub("user");
  const temp=sub("temp");
  const system = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    /^(SystemRoot|WINDIR|ProgramFiles(?:\(x86\))?|ProgramW6432|PROCESSOR_ARCHITECTURE|OS|COMSPEC|SystemDrive|PATHEXT|NUMBER_OF_PROCESSORS|PATH)$/i.test(k)));
  return {root, project, env: {...system, PAIGE_TEST_CONFIG_DIR:settings, WEBVIEW2_USER_DATA_FOLDER:sub("webview"),
    APPDATA:sub("roaming"), LOCALAPPDATA:sub("local"), USERPROFILE:home, HOME:home, TEMP:temp, TMP:temp}};
}

// Make the first failure attributable. Never emit a provider's raw error or configuration.
const catalogIds = ["harness/alpha-coder","harness/beta-analyst","harness/gamma-mini"];
export function requireCatalog(ids) {
  if (!Array.isArray(ids) || ids.length!==catalogIds.length || !catalogIds.every(k=>ids.includes(k)))
    throw Error("Unexpected or incomplete test catalog");
}

export function requireFixture(status) {
  if (status?.__err || !Array.isArray(status?.gateways)) throw Error("No application status returned by ask_status");
  const local = status.gateways.find(g => g?.gateway === "test-harness");
  if (!local) throw Error("Test gateway missing from application status");
  if (local.reachable !== true || local.authenticated !== true) throw Error("Test gateway present but unavailable");
  if (status.gateways.length!==1 || !Array.isArray(status.catalog) ||
      status.catalog.some(m=>m?.gateway!=="test-harness")) throw Error("Unexpected non-fixture source");
  // The desktop may augment a short server response from its compiled model table.
  if (local.catalog_count!==catalogIds.length || local.state!=="connected") throw Error("Incomplete live test catalog");
  requireCatalog(status.catalog.map(row=>row.id));
}

export function requireGrant(g, root) {
  if (!g || g.root !== root || g.granted !== true || g.read !== true || g.write !== true)
    throw Error("Isolated project access was not confirmed");
}

export function runtimeProject(continuation = false) {
  // Use a new child of the existing approved Windows lab. Never create or
  // register a grant, or substitute the shared project for a test project.
  const lab = path.resolve(process.env.USERPROFILE, "paige-desktop-lab");
  if (fs.realpathSync.native(lab).toLowerCase() !== lab.toLowerCase() || !fs.lstatSync(lab).isDirectory())
    throw Error("Existing test lab unavailable");
  return fs.mkdtempSync(path.join(lab,continuation ? "continuation-" : "founder-check-"));
}

// Only for the disposable Ask suite's single, known add test, never model grading.
export function onePassingTest(data) {
  if (data?.command !== "node --test" || data.exit_code !== 0 || data.timed_out !== false ||
      data.stderr !== "" || typeof data.stdout !== "string") return false;
  // Two observed reports for the pinned Node 26 add fixture. Require the entire
  // output, including both timing rows. An extra line or omitted tail is unknown.
  if (data.stdout.length>1024) return false;
  const rows = data.stdout.replace(/\r\n/g,"\n").replace(/\n$/,"").split("\n");
  const tap = rows[0]==="TAP version 13";
  const counters=["tests 1","suites 0","pass 1","fail 0","cancelled 0","skipped 0","todo 0"];
  const prefix=tap?"# ":"ℹ ";
  const report=tap
    ? ["TAP version 13","# Subtest: add works","ok 1 - add works","  ---",
        /^  duration_ms: (\d+(?:\.\d+)?)$/,"  type: 'test'","  ...","1..1"]
    : [/^✔ add works \((\d+(?:\.\d+)?)ms\)$/];
  report.push(...counters.map(row=>prefix+row),tap?/^# duration_ms (\d+(?:\.\d+)?)$/:/^ℹ duration_ms (\d+(?:\.\d+)?)$/);
  return rows.length===report.length && report.every((item,i)=>{
    if(typeof item==="string") return item===rows[i];
    const match=item.exec(rows[i]);
    return Boolean(match && Number.isFinite(Number(match[1])));
  });
}

export function successfulTest(receipt,project) {
  try {
    const result = JSON.parse(receipt.details);
    return !!project && receipt.outcome === "ok" && result.cwd === project && onePassingTest(result);
  } catch { return false; }
}

export function verifiedAnswer(rows, turn, project) {
  if (!Array.isArray(rows) || !turn || rows.some(r=>r?.turn_id!==turn ||
      r.gateway!=="test-harness" || r.model!=="harness/alpha-coder")) return false;
  const key = rows.map(r=>[r.tool,r.outcome].join(":")).join("/");
  if(key!==["select_model:selected","model_round:tools_returned","list_files:started","list_files:ok",
    "model_round:tools_returned","run_command:started","run_command:ok","model_round:answered",
    "final_answer:complete"].join("/")) return false;
  try { if (JSON.parse(rows[0].details).manual_pin_honored !== true) return false; } catch { return false; }
  return successfulTest(rows[6],project) &&
    rows[8].summary==="All tests passed. Command: node --test. One passed, none failed.";
}


export function cancelledTurn(rows, turn) {
  return !!turn && Array.isArray(rows) &&
    rows.some(r=>r.turn_id===turn && r.tool==="turn_ended" && r.outcome==="cancelled") &&
    !rows.some(r=>r.turn_id===turn && r.tool==="final_answer");
}

// Use a fresh, process-specific WebView2 profile, never a shared fixed port.
// The WebView writes the selected port under its own newly created profile.
export function ownPagePort(child, profile) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) throw Error("Test process is unavailable");
  for (const parent of [profile,path.join(profile,"EBWebView")]) {
    const record=path.join(parent,"DevToolsActivePort");
    if (!fs.existsSync(record)) continue;
    const port=Number(fs.readFileSync(record,"utf8").split(/\r?\n/)[0]);
    if (Number.isInteger(port) && port>0 && port<65536) return port;
  }
  return null;
}
export function connectionsOpen() {
  const root = document.querySelector("#app-main .models-connections");
  const tabs = [...(root?.querySelectorAll(".connection-nav button") ?? [])];
  return location.hash === "#workspace/connections" &&
    document.querySelector("#app-main h1.app-header-title")?.innerText.trim() === "Connections" &&
    document.querySelector('.rail [aria-label="Models & Connections"]')?.getAttribute("aria-current") === "page" &&
    tabs.map(t => t.innerText.trim()).join("|") === "Connections|Models|Receipts" &&
    tabs[0].getAttribute("aria-pressed") === "true";
}

export async function startHarness(repo, env) {
  const child = spawn(process.execPath,[path.join(repo,"scripts","test-harness-gateway.mjs")],
    { env, stdio:["ignore","ignore","ignore","ipc"], windowsHide:true });
  try {
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error("Fixture startup timed out")),10000);
      const fail=()=>{ clearTimeout(timer); reject(Error("Fixture did not bind its local port")); };
      child.once("error",fail);
      child.once("exit",fail);
      child.once("message",m=>{ if(m?.state!=="fixture-listening" || m.port!==41011) return fail();
        try { requireCatalog(m.ids); } catch { return fail(); }
        clearTimeout(timer); resolve(); });
    });
    return child;
  } catch(e) { child.kill(); throw e; }
}


// This is the fixed engineering-fixture library, with one unit test and no doctests.
export function passedEngineeringTest(row, root, turn) {
  if (!turn || !root || row?.turn_id!==turn || row.kind!=="tool" || row.tool!=="run_command" || row.outcome!=="ok") return false;
  try {
    const data=JSON.parse(row.details);
    if (data.command!=="cargo test --offline --manifest-path Cargo.toml" ||
        data.cwd!==root || data.exit_code!==0 || data.timed_out!==false ||
        typeof data.stdout!=="string" || data.stdout.length>2048) return false;
    const lines=data.stdout.split(/\r?\n/).filter(s=>s.length);
    if (lines.length!==3 && lines.length!==5) return false;
    const complete=(line,n)=> {
      const start="test result: ok. "+n+" passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in ";
      if (!line.startsWith(start)) return false;
      const duration=/^(\d+(?:\.\d+)?)s$/.exec(line.slice(start.length));
      return !!duration && Number.isFinite(Number(duration[1]));
    };
    return lines[0]==="running 1 test" && lines[1]==="test expected_value ... ok" && complete(lines[2],1) &&
      (lines.length===3 || (lines[3]==="running 0 tests" && complete(lines[4],0)));
  } catch { return false; }
}

