# RC29 / RC30 Handback Reconciliation — Model Operations, WDI, Codex

Recorded 2026-12-31 (post-RC28 install, Governance Revision 7, agent OpenCode PAIGE-AP-LEAD-BCFAD6AE-1D99-41F7-8419-0328762068B7, EXEC-20261231T164454Z-b210c6a2).

Six stages: 1 implemented → 2 independently qualified → 3 received → 4 integrated → 5 installed → 6 PAIGE exercised.

## Vehicle A — RC29 (frozen staged candidate: RC28 + Codex Receiving 99)
- Release: `8D093BB088D3B410984849104D138DAA4A1DEB71BAEBE2450C247A9CD1C67BDD` (10,853,888 B; test lane `AACA5DF1…`); source `03c2f0f05e867e53c0a5bc4b1206c54a4b3c1735`; staged Z2 2026-12-31T23:12:20Z; fidelity OK 524 files.
- **Codex Receiving 99 (PAIGE Response Presentation Standard):** 1 implemented (Codex 7 paths, patch `008b08ee…`); 2 independently qualified (Codex non-author reviewer `PAIGE-AP-CUSTODYREVIEW-3953b09b…`, review `7f6b6ce2…`, Coordinator confirmed 54/54 package checksums); 3 received (OpenCode verified 54/54 sums, 7/7 preimages/postimages, custody/RECEIVING-99, ANT-195 ack `3fe65f9c…`); 4 integrated (`03c2f0f`; tsc 0, activity-projection 13/13, renderer receiving99 exit 0); **5 installed: PENDING (RC29 native qualification in progress: 30 core PASS + 3 retrying; remaining lead 19 core + 5 cap + 2 route proofs, independent review, gate, install)**; 6 PAIGE exercised: pending.
- RC29 scope is frozen: Receiving 99 only; no new patches added.

## Vehicle B — RC30 line (RC29 + Model Ops fabric/go-session + WDI JSON admission; next after RC29)
- **Model Operations r6 fabric tail (3 patches) + go-session-contract (1 patch):**
  - Patches applied cleanly in required order on `03c2f0f` (Receiving 99 applied): `go-saved-work-resume.patch` sha `69ed695c…` → `go-grounded-reopen.patch` sha `be52bb0d…` → `saved-work-transition-commit.patch` sha `84937a42…` → `go-session-contract.patch` sha `7c13631205683dbec1e104ae753141ce1bd9126bf020c2131a3ef341dc698510` (matches ANT-197 checkpoint; base RC28 failure reproduced offline).
  - 1 implemented: Model Operations. 2 independently qualified: Model Ops non-author specialist `PAIGE-AP-SPECIALIST-6AF4ABC5-6DB7-41A4-B2F7-1E426C2C54C1` execution `7fafabb5-1821-41e1-ad51-206623f07be6` confirmed no blocker 23:14:25Z; fabric patches independently qualified under r6 handback. 3 received: OpenCode custody receipt pending ACK (this record; patches verified/applied). 4 integrated: RC30 line (Rust lib suite pending result). 5 installed: NOT INSTALLED — next vehicle RC30. 6 PAIGE exercised: pending (includes explicit OpenCode Go live verification after install).
- **WDI rc29-json-admission (isolated receipt-selection/fitted-body change):**
  - Change: `scripts/ant196-research/research-outcome.mjs` baseline `44728` bytes → `46047` bytes sha `2953723275de107c…` (complete `application/json` / `+json` evidence admission, structuredEvidence payload). Baseline matched branch exactly before integration.
  - 1 implemented: WDI. 2 independently reviewed: WDI specialist reviewer `PAIGE-AP-SPECIALIST-ab165ab7…` execution `bbb38ec7…` 23:17:38–23:18:02Z (Node 3/3; ANT-183 comment `acf8b525…`). 3 received: OpenCode baseline ownership/base acknowledged, change received. 4 integrated: RC30 line (node `scripts/ant196-research/*.test.mjs` 81 passed / 0 failed). 5 installed: NOT INSTALLED — next vehicle RC30. 6 PAIGE exercised: pending.
  - WDI remaining declared wiring dependencies unchanged: final-request research-evidence admission; typed PowerPoint authoring + Work/Outputs companion navigation; authoritative Work scheduler delivery/suppression.

## Existing installed state
- RC28 `1f4a6097…` remains LIVE on mainline; PAIGE running; RC23 rollback preserved. Receiving 97/98 are installed in RC28 and PAIGE-exercised.
- Sovereign-only Auto, authorization boundaries, financial controls, permanent regression protection (485 Rust tests, build fidelity 524 files, native 59-journey gate) preserved. Sovereign operating window ends 22:00 ET — RC29 qualification completes before cutoff; post-cutoff continuity uses explicit OpenRouter free (verified PASS, $0) until RC30 Go contract fix is installed.
