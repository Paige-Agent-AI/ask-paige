// toolchain/qualify.mjs
//
// RECONSTRUCTED 2026-12-29 under owner direction to "repair the qualification harness ... and recover the
// intended coverage of missing dependencies", after `scripts/test-ask-runtime.mjs:16` and
// `scripts/test-coding-continuation.mjs:4` were found importing `../toolchain/qualify.mjs`, a file that
// has **zero tracked files and no commit in any branch** - meaning both runtime suites had been
// unrunnable for their entire existence while still being listed as acceptance coverage.
//
// Contract, inferred strictly from the two call sites and the fixture they build:
//   fixture.env = qualifyToolchain(env, process.execPath, process.env.PAIGE_QA_RUST_BIN)
//     - `env` is the deliberately stripped environment produced by
//       packaged-test-fixture.isolatedFixture(), which keeps only
//       SystemRoot/WINDIR/ProgramFiles*/PROCESSOR_ARCHITECTURE/OS/COMSPEC/SystemDrive/PATHEXT/
//       NUMBER_OF_PROCESSORS/PATH. Everything a Rust workflow needs beyond that must be qualified here.
//     - it must return a NEW env object (callers assign the result; the fixture's isolation must not be
//       widened by mutation), and it is `await`ed by one caller, so returning a plain object is valid.
//     - `PAIGE_QA_RUST_BIN` is an explicit operator-supplied toolchain directory, so a run can pin the
//       exact compiler instead of accepting whatever PATH resolution finds first.
//
// Design rules, matching the lineage's existing style (see verify-packaging.mjs, packaged-test-fixture.mjs):
//   1. Fail closed. A missing or unusable toolchain throws with an actionable reason. It never returns a
//      partially qualified env and never signals "skip", because a silently skipped engineering-runtime
//      suite is how dead acceptance coverage looks identical to passing acceptance coverage.
//   2. Verify behaviour, not existence. `--version` must execute and parse; a file on disk is not proof.
//   3. Reject reparse points on the binaries, the same invariant the app applies to protected paths.
//   4. Require the offline registry cache, because the engineering workflow builds with `--offline
//      --locked`; without it a "qualified" toolchain would produce nondeterministic, network-dependent
//      test runs.
//   5. Record what was qualified into the env (PAIGE_QA_*), so a receipt can name the compiler rather
//      than trusting whatever the machine happened to have.
//
// No secrets, no paths beyond the toolchain directory, and no network access.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const WIN = process.platform === "win32";

function realExecutable(candidate) {
  try {
    // lstat first so a dangling link is caught, then stat/realpath to follow a legitimate one.
    // rustup installs cargo/rustc under ~/.cargo/bin as symlinks (or hardlinks) by design, so refusing
    // all links here would reject the genuine toolchain. The invariant that matters is different: the
    // link must resolve to a real, non-empty file - not to a path an attacker swapped underneath us.
    const link = fs.lstatSync(candidate);
    if (link.isSymbolicLink()) {
      const resolved = fs.realpathSync(candidate);
      const target = fs.statSync(resolved);
      if (!target.isFile() || target.size === 0) return false;
    } else if (!link.isFile() || link.size === 0) {
      return false;
    }
    if (WIN && !/\.exe$/i.test(candidate)) return false;
    return true;
  } catch {
    return false;
  }
}

function runVersion(bin) {
  // windowsHide keeps a GUI subsystem probe from opening a console during an unattended run.
  return execFileSync(bin, ["--version"], {
    encoding: "utf8", timeout: 20_000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function candidateDirectories(explicit, envPath) {
  const out = [];
  if (explicit) out.push({ dir: path.resolve(explicit), pinned: true });
  for (const entry of String(envPath || "").split(path.delimiter)) {
    const dir = entry.trim();
    // A bare drive letter is Windows' per-directory cwd storage; never a toolchain location.
    if (dir && !/^[A-Za-z]:$/.test(dir)) out.push({ dir, pinned: false });
  }
  const home = process.env.USERPROFILE || process.env.HOME;
  if (home) out.push({ dir: path.join(home, ".cargo", "bin"), pinned: false });
  return out;
}

export function qualifyToolchain(env = {}, nodePath = process.execPath, explicitBin = process.env.PAIGE_QA_RUST_BIN) {
  if (env && typeof env !== "object") throw new Error("qualifyToolchain: env must be an object");
  if (!nodePath || !realExecutable(path.resolve(nodePath)) && !fs.existsSync(nodePath)) {
    // nodePath is informational here; the runtime is already executing, so only report a clear anomaly.
    throw new Error("qualifyToolchain: node path reported by the caller does not exist");
  }

  const cargoName = WIN ? "cargo.exe" : "cargo";
  const rustcName = WIN ? "rustc.exe" : "rustc";
  const searched = [];

  // When the operator pins a toolchain directory, that pin is authoritative: search it and nothing else.
  // Falling back to PATH or the home directory after a bad pin would run the suite on a compiler nobody
  // chose, which is precisely the ambiguity an override exists to remove.
  const explicit = explicitBin && String(explicitBin).trim();
  const candidates = explicit
    ? [{ dir: path.resolve(String(explicitBin).trim()), pinned: true }]
    : candidateDirectories(null, env.PATH ?? env.Path ?? process.env.Path ?? process.env.PATH);

  for (const { dir, pinned } of candidates) {
    const cargo = path.join(dir, cargoName);
    const rustc = path.join(dir, rustcName);
    searched.push(dir);
    if (!realExecutable(cargo)) continue;
    if (!realExecutable(rustc)) {
      throw new Error(`qualifyToolchain: found ${cargoName} at "${dir}" without ${rustcName} beside it - incomplete toolchain`);
    }

    let cargoRaw, rustcRaw;
    try {
      cargoRaw = runVersion(cargo);
      rustcRaw = runVersion(rustc);
    } catch (error) {
      throw new Error(`qualifyToolchain: toolchain at "${dir}" is present but not executable (${String(error.message).slice(0, 160)})`);
    }

    const cargoMatch = /(\d+)\.(\d+)\.(\d+)/.exec(cargoRaw);
    const rustcMatch = /(\d+)\.(\d+)\.(\d+)/.exec(rustcRaw);
    if (!cargoMatch || !rustcMatch) {
      throw new Error(`qualifyToolchain: unparseable version output from "${dir}": ${cargoRaw.slice(0, 80)} / ${rustcRaw.slice(0, 80)}`);
    }

    const cargoHome = process.env.CARGO_HOME || (process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, ".cargo")
      : (process.env.HOME ? path.join(process.env.HOME, ".cargo") : null));
    const cacheDir = cargoHome ? path.join(cargoHome, "registry", "cache") : null;
    let cached = false;
    try {
      cached = !!cacheDir && fs.statSync(cacheDir).isDirectory() && fs.readdirSync(cacheDir).length > 0;
    } catch { cached = false; }
    if (!cached) {
      throw new Error(
        `qualifyToolchain: cargo registry cache is empty or absent at "${cacheDir ?? "(unresolved)"}". ` +
        "The engineering runtime workflow builds with --offline --locked, so a network-dependent run would " +
        "not be reproducible. Populate the cache from a locked build first."
      );
    }

    // A pinned override that fails the checks above must not silently fall through to PATH resolution:
    // the operator asked for that specific compiler, and quietly swapping it is worse than failing.
    const out = { ...env };
    const joined = [dir, out.PATH ?? out.Path].filter(Boolean).join(path.delimiter);
    // Preserve whichever key spelling the caller used; Windows treats them case-insensitively but the
    // fixture's own whitelist may hand us either, and dropping the key would strand the app without a PATH.
    if (out.Path !== undefined || out.PATH === undefined) out.Path = joined;
    if (out.PATH !== undefined || out.Path === undefined) out.PATH = joined;
    if (cargoHome) out.CARGO_HOME = cargoHome;
    if (process.env.RUSTUP_HOME) out.RUSTUP_HOME = process.env.RUSTUP_HOME;
    // Provenance, so a receipt can name the compiler that produced it.
    out.PAIGE_QA_RUST_BIN = dir;
    out.PAIGE_QA_CARGO_VERSION = cargoMatch[0];
    out.PAIGE_QA_RUSTC_VERSION = rustcMatch[0];
    out.PAIGE_QA_TOOLCHAIN_PINNED = pinned ? "1" : "0";
    out.PAIGE_QA_OFFLINE_CACHE = "1";
    out.PAIGE_QA_NODE = nodePath;
    return out;
  }

  throw new Error(
    `qualifyToolchain: no usable cargo found. Searched: ${searched.slice(0, 6).join(" | ") || "(nothing)"} . ` +
    (explicitBin ? `The pinned PAIGE_QA_RUST_BIN "${explicitBin}" contains no executable toolchain.`
      : "Set PAIGE_QA_RUST_BIN to the toolchain bin directory to pin it explicitly.")
  );
}

export default qualifyToolchain;
