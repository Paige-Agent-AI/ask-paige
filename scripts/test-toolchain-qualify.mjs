// toolchain/qualify.mjs acceptance checks.
// Added 2026-12-29 alongside the reconstructed toolchain qualifier: the two runtime suites that
// import it (test-ask-runtime, test-coding-continuation) had referenced a file that was never
// committed, so this helper now carries its own verification instead of being trusted by import.

import { qualifyToolchain } from "file:///C:/Users/tonig/paige/work/combined52/source/toolchain/qualify.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let pass = 0, fail = 0;
const check = (name, cond, detail = "") => {
  if (cond) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? `   [${String(detail).slice(0, 210)}]` : ""}`); }
};
const throws = (fn) => { try { fn(); return { threw: false, msg: "" }; } catch (e) { return { threw: true, msg: e.message }; } };

const baseEnv = { Path: process.env.Path, SystemRoot: process.env.SystemRoot };

let env = null, err = "";
try { env = qualifyToolchain(baseEnv, process.execPath, undefined); } catch (e) { err = e.message; }

check("qualifies the installed toolchain", !!env, err);
if (env) {
  check("reports cargo version", /^\d+\.\d+\.\d+$/.test(env.PAIGE_QA_CARGO_VERSION ?? ""), env.PAIGE_QA_CARGO_VERSION);
  check("reports rustc version", /^\d+\.\d+\.\d+$/.test(env.PAIGE_QA_RUSTC_VERSION ?? ""), env.PAIGE_QA_RUSTC_VERSION);
  check("prepends toolchain dir to Path", env.Path.split(";")[0] === env.PAIGE_QA_RUST_BIN, env.Path?.slice(0, 80));
  check("keeps unrelated caller vars", env.SystemRoot === baseEnv.SystemRoot);
  check("does not mutate the caller", baseEnv.PAIGE_QA_RUST_BIN === undefined && baseEnv.PAIGE_QA_NODE === undefined);
  check("records offline cache qualification", env.PAIGE_QA_OFFLINE_CACHE === "1");
  check("marks discovery as unpinned", env.PAIGE_QA_TOOLCHAIN_PINNED === "0");
  check("accepts a fixture env that spells the key PATH", (() => {
    const r = qualifyToolchain({ PATH: process.env.Path }, process.execPath, undefined);
    return r.PAIGE_QA_RUST_BIN && (r.PATH ?? "").split(";")[0] === r.PAIGE_QA_RUST_BIN;
  })());
}

// A pinned directory that lacks a toolchain must fail closed - never fall back to PATH or home.
const r1 = throws(() => qualifyToolchain({ Path: process.env.Path }, process.execPath, process.env.SystemRoot));
check("rejects a pinned directory with no toolchain", r1.threw, r1.msg);
check("does not fall back to PATH when pinned", r1.threw && /pinned PAIGE_QA_RUST_BIN/i.test(r1.msg), r1.msg);

// Empty PATH with no home toolchain must fail loudly and name the remedy.
const savedHome = process.env.USERPROFILE, savedH = process.env.HOME, savedCH = process.env.CARGO_HOME;
delete process.env.USERPROFILE; delete process.env.HOME; delete process.env.CARGO_HOME;
const r2 = throws(() => qualifyToolchain({ Path: "" }, process.execPath, ""));
check("fails loudly when no toolchain can be found", r2.threw, r2.msg);
check("failure message names the remedy", r2.threw && /PAIGE_QA_RUST_BIN/.test(r2.msg), r2.msg);
process.env.USERPROFILE = savedHome; process.env.HOME = savedH; process.env.CARGO_HOME = savedCH;

// A cargo that is not a usable executable must be refused, including a bogus file standing in for it.
const fake = fs.mkdtempSync(path.join(os.tmpdir(), "ask-founder-reopen-toolchain-"));
try {
  fs.writeFileSync(path.join(fake, process.platform === "win32" ? "cargo.exe" : "cargo"), "not a real binary");
  const r3 = throws(() => qualifyToolchain({ Path: "" }, process.execPath, fake));
  check("refuses a pinned cargo that is not executable", r3.threw, r3.msg);

  // cargo present but rustc missing beside it is an incomplete toolchain, not a fallback trigger.
  fs.rmSync(path.join(fake, process.platform === "win32" ? "cargo.exe" : "cargo"));
  fs.writeFileSync(path.join(fake, process.platform === "win32" ? "cargo.exe" : "cargo"), "x");
  const r4 = throws(() => qualifyToolchain({ Path: "" }, process.execPath, fake));
  check("refuses cargo without rustc beside it", r4.threw && /without rustc/i.test(r4.msg), r4.msg);
} finally { fs.rmSync(fake, { recursive: true, force: true }); }

console.log(`\n${pass}/${pass + fail} qualifyToolchain checks passed`);
process.exitCode = fail ? 1 : 0;
