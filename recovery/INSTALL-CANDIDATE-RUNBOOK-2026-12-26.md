# Install-Candidate + Behavioral Matrix Runbook — morning of 2026-12-26

Constraint: never install a regression; the candidate is only installable AFTER
suite green on SEIR + this tree passes pre-install gates below. Reference
installed binary 38869804 stays recoverable at all times.

## 0. Preconditions (all must be true before touching the Owner's app)
Owner directive 2026-12-25 (Independent Qualification): qualification continues
TONIGHT without Blackwell; node connectivity is a SEPARATE same-day window, not a
gate. Ordered accordingly:
- [ ] cargo --lib suite green on recovery/desktop-20261225 WITH SEIR gate active
      (unscoped tests fixed via scope_test_config_dir, not by weakening the gate).
- [ ] Fresh release rebuild of the SEIR-final tree; exe + NSIS SHA256 recorded in
      ACCEPTANCE-REGISTER.
- [ ] npm run test:security 45/45 against the NEW exe (embedded-policy check).
- [ ] OFFLINE-FIRST matrix pass (no sovereign node required): ID-01..04, HIST-01,
      CJ-01, CONT-01 (available routes), PERF-01 baseline, artifact pipeline,
      six-state honesty with node DOWN (sovereign=Offline, everything else works),
      pin-only native restriction check when native-intel-cz1 is consumed.
- [ ] WEB-DISC-01/02: honest-FAIL-or-PASS per provider state (no dependency on any node).
- [ ] Independent non-author verification of the above (pre-tag, mandatory).
- [ ] Install candidate proceeds on the OFFLINE-FIRST verdicts; a down sovereign
      node NEVER blocks unrelated-capability qualification (dependency blocks only
      the capability that requires it).

## 0b. Blackwell window (independent, same-day, after ~10:05-10:15 ET confirmation)
- [ ] sovereign-node.conf instance-id swap + tunnel verify + live sovereign rounds:
      ID-0x rerun on sovereign route, CONT-02, reasoning pill (verified-only),
      128K context-fit, sovereign Re-entry = re-verification only (no automatic
      OpenRouter restoration per sovereignty reconciliation).
- [ ] Six-state check (runs in EITHER window): sovereign Ready when tunnel up,
      Offline when down; chip + rows update within one status refresh; pill visible
      ONLY with verified reasoning.

## 1. Backup (rollback protection - mandatory)
- Copy installed exe -> rollback\paige-desktop.pre-9c-<UTCstamp>.exe (51-copy
  lineage in C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\rollback continues).
- Register the copy + its SHA256 BEFORE install.

## 2. Install candidate
- Run the new NSIS bundle (src-tauri\target\release\bundle\nsis\PAIGE Desktop_0.1.0_x64-setup.exe).
- Verify installed exe hash == build hash. Launch normally for the Owner session.

## 3. CDP behavioral matrix (test config, NEVER the owner profile)
- mkdir test config dir + recreate CDP env (temp purge lesson):
  $env:PAIGE_TEST_CONFIG_DIR = "C:\Users\tonig\paige\custody\BEHAVIORAL-EVALS-20261226\cfg"
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9237"
  $env:WEBVIEW2_USER_DATA_FOLDER = "C:\Users\tonig\paige\custody\BEHAVIORAL-EVALS-20261226\wv2"
- Kill stale msedgewebview2 under that wv2 folder BEFORE launch or CDP won't bind.
- Runner: recovery\harness\harbor-fixture-runner.mjs (bridge invoke, verdicts.json + PNGs).
- Cases: ID-01..04, HIST-01 (must stay PASS, zero-tool), WEB-DISC-01/02 (honest
  FAIL acceptable until provider lands - NO engineering-receipt fallback),
  CJ-01 revision live run (previous-version + legend injection), CONT-01/02
  (cross-model continuity on sovereign + omniroute), PERF-01 baseline vs 38869804.
- Extra on NEW binary (previously caveated): ID-02 clean capture (harness race fixed).
- Six-state check: sovereign = Ready (tunnel up) / Offline (tunnel closed) visible
  in chip + rows within one status refresh; pill visible ONLY with verified reasoning.

## 4. Verdicts + evidence
- verdicts.json + PNGs -> custody\BEHAVIORAL-EVALS-20261226\, mirrored to branch.
- Compare vs installed-38869804 baseline (4 PASS / 3 FAIL recorded 2026-12-25).
- Gate: no PASS->FAIL regression on any case; WEB-DISC stays honest.

## 5. Independent verification (pre-tag, mandatory - BICES §12)
- Non-author reviewer (reuse reviewer session for fix verification) over:
  (a) reconstruction diff chain M8-M10c+9b+SEIR, (b) matrix re-scoring vs captured
  evidence, (c) one adversarial pass on the gate placement + artifact pipeline.
- Reviewer findings recorded BEFORE any candidate tag; author may not self-accept.

## 6. Only after 1-5 green
- Tag candidate (candidate-<sha8>), RELEASE-NOTES, Owner acceptance session invite.
- main-merge remains EXCLUDED (Owner gate).

## Abort path at any step
- Restore rollback exe (hash-verified), keep candidate branch + evidence, post
  exact failure to ANT-167/169. Silence is not failure - unrecorded failure is.
