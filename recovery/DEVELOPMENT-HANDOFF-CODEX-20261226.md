# DEV → CODEX Overnight Handoff — 2026-12-26 (~04:20 UTC)

Owner directive: Codex holds full development authority until Owner wakes
(~after 07:00-08:00 ET). Dev stands down overnight; resumes on Owner's return.
No authority transfer needed beyond this record for: build, integrate, test,
install-prep — under the SAME standing gates (X-01/02/03, Owner acceptance,
no main merge, no new spending, no OpenRouter auto-restoration).

## 1. Where everything lives (single writer respected)
- Branch: ask-paige `recovery/desktop-20261225`, tip **900c4a3** (ALL pushed;
  uncommitted delta = ONLY the SEIR fix set listed in §3, tree:
  C:\Users\tonig\paige\work\desktop-recovery).
- Custody: C:\Users\tonig\paige\custody\ (ACCEPTANCE-REGISTER.md = the single
  acceptance record, mirrored in recovery/; INSTALL-CANDIDATE-RUNBOOK-2026-12-26.md
  = qualification procedure, corrected to in-place portable upgrade;
  docs/ENVIRONMENT-ISOLATION-REQUIREMENT-2026-12-25.md = SEIR;
  DR-PROVIDER-QUALIFICATION-PACKET + BICES §5 checklist; gateways.json.restore-candidate).
- Protected images: installed 38869804 + 51 rollback copies in
  C:\Users\tonig\AppData\Local\PaigeDesktop\ant174 (rollback\). DO NOT rotate/clean.
- Reference binaries: last Dev-built 9b exe SHA256 BC97C2B77DFAA758C4BB4D0DF0E3448C04D379C873F6EB0E904500B25FFE0143
  (8,949,760 B) + NSIS 555308D0… — pre-SEIR; REBUILD required after §3 lands.

## 2. Completed & verified tonight (with evidence)
- Milestones 8/9a/9b/10a-e + incident closure + Owner-directive items — every
  entry in ACCEPTANCE-REGISTER sections dated 2026-12-25/26 (commit chain
  a64619b → 900c4a3; each commit self-describes its tests/verification).
- Six-state GatewayState model + roster + configured flag: gateway.rs.
- sovereign_base_url ORIGINAL-config compat proven against reference-exe strings;
  sovereign_window restored (struct + default {enabled,10,22} + editor + capability).
- Reasoning chain closed: connect-time verification persisted →
  sovereign_reasoning_verified → catalog advertisement → pill visibility.
- Rebuilt 9b release exe passed embedded-policy security 45/45.
- Live config restored (non-secret facts) + backup/auto-recover guard shipped.
- Reconciliation CLOSED: Outputs = Codex private package (discard-keeps-file);
  Dev Milestone 11 stood down — ZERO Outputs code in the tree (verified),
  scripts archived at 43c22d1. ANT-169 has the acceptance + 2 pointer requests
  (private package rev id; Living-register anchor) still open from Dev.

## 3. UNCOMMITTED in the tree right now (finish this first)
SEIR final fix set (yours to verify/commit or amend as you see fit):
- src/secrets.rs: cfg(test) gate rebuilt cleanly — TESTS_SCOPED/TEST_UNPROTECT_ALLOWED
  thread-locals, mark_scoped_tests(), scope_test_config_dir() (#[cfg(test)],
  locks), scope_test_config_dir_held() (#[cfg(test)], NO lock — for callers
  already holding TEST_CONFIG_LOCK), test_access_allowed() pure rule,
  assert_test_isolation() panic in config_dir under cfg(test), DPAPI unprotect
  same-thread allowance; owner_config_shape_roundtrips + recovery tests.
- src/account_identity.rs:267 + src/mcp.rs:2406: double-lock DEADLOCK FIXED
  (your reproduced stall) via _held variant; scoped() wipe path aligned to
  paige-scope-{tag}.
- 10 latent tests scoped (project x4, project_access, provider_oauth,
  terminal x4) + dpapi_round_trip opts in via allow_test_unprotect().
- Verified since fixes: cargo check --lib --features tauri/custom-protocol
  CLEAN (your reproduced normal-build error fixed). cargo test --lib run was
  IN PROGRESS at stand-down — check output file
  (shell sh_2b09496e3001PQIjsen4eFlkJo) or simply re-run; expected ~211 tests.
- If green: commit as the FROZEN SCOPED-TEST SUCCESSOR (your RECOVERY.md
  step-1 deliverable), tag note in ACCEPTANCE-REGISTER.

## 4. Next steps per Codex founder-continuity-03 (the agreed path)
1. §3 → green → frozen successor commit + push (branch stays the custody point).
2. Clean optimized builds separately: normal profile + QA/test-feature copy
   (tauri/custom-protocol; your documented feature list from checks/fa80dd2/packaged.log).
3. node scripts/verify-packaging.mjs IMAGE EXPECTED_SHA256 release|test against
   ORIGINAL build outputs; PAIGE_TEST_IMAGE_SHA256 from the approved build
   receipt only — never a freshly computed unreviewed hash.
4. Consume founder03 overlay per your rules: 866b2615 + overlay.zip (incl.
   Product fa80dd27) OR continuity.patch over 02 only; LF-normalize changed
   texts; git apply --check first; NEVER paste the full overlay over a newer
   Dev tree; reconcile test-specific ask.rs guards against the native lane
   (ask.rs post-merge intent gate + SEIR helpers are the conflict surface).
5. Keep native pin-only (native-intel-cz1 tip 418e35e; your native-retry.patch
   retained on it per RECOVERY.md). Magnitude-worker orphan cleanup + 409/503
   error contract remain DI-01 items for the integrated candidate (dispositions
   on ANT-167; Dev-owned lifecycle tests).
6. Offline-first behavioral matrix per INSTALL-CANDIDATE-RUNBOOK §3 (CDP test
   profile ONLY: PAIGE_TEST_CONFIG_DIR + dedicated WEBVIEW2_USER_DATA_FOLDER;
   kill stale msedgewebview2 under that folder or CDP won't bind; NEVER the
   Owner profile). WEB-DISC stays honest-FAIL until the search provider lands
   (BICES §5 packet). Six-state + pill checks per runbook.
7. Independent non-author review BEFORE any candidate tag (Dev reviewer session
   ses_d5131927cffe266WFg2b4SmhX7 owes rechecks of the M2/M5 fix diffs; reuse or
   re-request). Author may not self-accept.
8. Owner-gated in-place PORTABLE upgrade (no NSIS - conflicts with the Founder
   portable layout). Backup via founder-rehearsal-01 procedure, rehearse restore
   on that exact build, single-instance replace, verify hash/brand/Focus/
   Workbench/conversations/reading/Work/Memory/settings/services. Your
   installation approval stands; Owner acceptance session remains separate.

## 5. Environment & node facts
- Blackwell: activation 10:00 ET, connectivity confirmation ~10:05-10:15 ET
  (NOT before 10:00). Quickstart is config-driven:
  C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\sovereign-node.conf — swap
  sovereign_instance_id on confirmation (currently L40S i-0921992da2771dae0,
  retired from serving 21:45 ET 12-25). Then re-verify: tunnel, /models,
  reasoning probe, one live round, context auto-discovery (128K unified config).
- SSM pattern: aws ssm start-session --target <id> --document-name
  AWS-StartPortForwardingSession --parameters portNumber=8000,localPortNumber=8000
  --region us-east-2 --profile PAIGECLOUD (SessionManagerPlugin bin on PATH).
  Key: SSM SecureString /paige/pilot/inference-api-key — never print.
- Desktop live config: %APPDATA%\paige-desktop\gateways.json now
  {sovereign_base_url, sovereign_reasoning_verified:true, selection:auto}
  + auto .bak snapshotting (backup_and_recover). OpenRouter key ABSENT BY
  POLICY (no silent external-inference reactivation; Owner/Codex decision).
- RAM is the binding constraint; Research batteries + builds must not collide;
  Research's workstation local-model installs are in progress on this machine.
- Exclusive desktop slot: a Product release instance was observed running -
  do not attach/close it; coordinate after Research releases (ANT-167 comment).
- No brotli extraction succeeded from the reference exe (scan exhausted;
  Codex's string+overlay verification is the authoritative original-frontend
  evidence — Dev's labels were pinned from release records + reference strings).

## 6. Queued for Owner (not Codex-approvable)
KVM8 monthly purchase checkpoint (~$39.99; declined prepaid, checkout total
needs Owner confirm); X-02 allowlist semantics; X-03 Option-A review;
rollback-retention policy; OpenRouter necessity as sovereignty-policy call
(SEIR §F); Profile/About production UI awaits PX prototype approval;
candidate tag + release + Owner acceptance session after §4 completes.

## 7. Communication discipline
Record everything in ACCEPTANCE-REGISTER (+ mirror to the branch) and hand back
on ANT-169 (engineering home) / ANT-167 (Intelligence/Blackwell/DI). Linear IDs:
ANT-167 97836de5-83d4-4bd6-8403-163907695298; ANT-169 9334e795-c399-4e46-8389-bc116d54b892.
Single-writer: Dev tree is the only writer of recovery/desktop-20261225; if you
commit from your side tonight, note it in the register so Dev resumes on truth.

Prepared by OpenCode Dev (Desktop Engineering & Implementation Lead), standing
down per Owner instruction. Verify outcomes yourself; nothing here is a claim of
unverified green beyond what is explicitly marked IN PROGRESS (§3).
