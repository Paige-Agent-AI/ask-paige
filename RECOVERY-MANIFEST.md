# Desktop Source Recovery Manifest Ã¢â‚¬â€ branch recovery/desktop-20261225 (2026-12-25)

Custody incident: the working repository `ask-paige-connected-candidate` (chain `12f62bb..1bd7ce8`, 2026-12-22 -> 12-25) and its evidence folder were destroyed when C: reached 0 bytes (pagefile growth + Windows temp purge). Owner decision authorized this isolated recovery branch: no history overwrite, no merge to main before independent verification, no source-to-binary reproducibility claim until independently established.

## Evidence tiers (Owner-required distinction)
### Tier O Ã¢â‚¬â€ ORIGINAL (survived, byte-verified)
- Installed release `paige-desktop.exe` SHA256 38869804488F55DBCD7BEDAA4B241BDBFC08C3EB4EEBA45BB87D7480928627FB (11,270,656 B) at C:\Users\tonig\AppData\Local\PaigeDesktop\ant174\ Ã¢â‚¬â€ hash-matched to build output before the purge; corresponds to tag release-dec25-38869804 / commit 1bd7ce8 (commit itself LOST Ã¢â‚¬â€ see Tier R).
- 51 rollback executables (PaigeDesktop\ant174\rollback\), including all release-era binaries D1E1000E, DB5F8E72, E40A49F3, BE918EDF, 14689A79, 1B0EAC91, 4018BE02 (rejected candidate), 6B2A0931.
- This repository's base: branch codex/ask-a02-recovered-source-20261221 (2026-12-21 reviewed source snapshot Ã¢â‚¬â€ itself a prior reviewed recovery), ask.rs 247,518 B (blob e851f1b3 - corrected per remote scout; 252,180 was the local stale stat), 32 Rust files.
- Linear handbacks (ANT-167/ANT-169 comments): qualification matrix, incident records, KVM8/Hibernation/Blackwell decisions, governance posts.
- Rebuilt authoritative register: C:\Users\tonig\paige\custody\ACCEPTANCE-REGISTER.md (permanent, outside %TEMP%).

### Tier S Ã¢â‚¬â€ SURVIVING SESSION-ORIGINAL FILES
- Commit message records copied into recovery/commit-history/ (authored pre-purge in this session): artifacts, identity-intent, review-fixes.

### Tier R Ã¢â‚¬â€ RECONSTRUCTED VERBATIM (exact text preserved in agent session context; to be re-applied to any recovered tree)
- 42fcbcf context-fit guard (ask.rs measurement + honest overflow error + test)
- b57c684 + 6c9b025 docs/ARCHITECTURE-NATIVE-INTELLIGENCE-FABRIC.md (full text in-session)
- d3c3593 artifact tool loop: prepare functions, dispatch generalization, gates, finish_artifact, chats.rs artifact_tool, pdf_report build facade, spreadsheet SheetSummary, Workflows.tsx artifactPreview, WorkbenchReview labels, AskPaige hasReport, CSS block (all exact)
- dab7516 + 1bd7ce8 identity/intent: identity.rs canonical rewrite + tiering + frozen-fact purge, conversational_class + intent_gated_tools post-merge gate + state exemption, system_prompt source-selection + conversation-is-not-agency, classifier integration tests (all exact)
- Harnesses: harbor-fixture-runner.mjs, cdp-live-128k.mjs, cdp-status-read.mjs, context-qualification.mjs, live-identity-check.mjs (full text in-session)
- Documents: PROFILE-IDENTITY-BLUEPRINT, REPLICA-BENCHMARK-PROFILE-IDENTITY, BEHAVIORAL-EVALS-IDENTITY, WEB-DISCOVERY-INVESTIGATION, SEARCH-BACKEND-CONTRACT, HOSTINGER-KVM8-RECOMMENDATION, ACCEPTANCE-RUNBOOK (full text in-session)

### Tier D Ã¢â‚¬â€ DESCRIPTIONS ONLY (lost, evidence remains indirect)
- 2026-12-22 -> 12-24 desktop development between a02 base and 12f62bb (canonical grounding a5fa505 era, R-01 reconstruction, WS-01, voice, composer, CJ-01, X-01 wiring, sovereign gateway MVP, identity Phase 0, releases 12f62bb..3367dde): described in the register and Linear handbacks; SOURCE NOT RECOVERED between a02 (12-21) and the first Tier-O binary checkpoint era builds. Binary diffs and Linear/UX evidence exist; verbatim source does not.
- 2026-12-25 early-session files fully lost with the tree and never opened this session (mcp.rs internals unchanged? unverifiable Ã¢â‚¬â€ mcp.rs last touched before session start: state UNKNOWN vs a02).

## Rules binding this branch
1. NEVER merge to main. Independent verification (non-author) must review any reconstruction before promotion, per Owner decision.
2. Reproducibility: release binaries prove BEHAVIOR, not source identity. No claim that Tier R text equals compiled bytes until a rebuilt exe hashes are compared by an independent verifier.
3. All future checkpoints: commit + PUSH per checkpoint (standing remote-preservation rule), permanent directories only (C:\Users\tonig\paige\; never %TEMP%).
4. Next integration steps (Owner-approved sequence): restore Tier R files onto the best recoverable tree, rebuild, hash-compare against 38869804 behavior suite; register entries FND-05 -> FND-04 -> FND-03 -> FND-01/02; Deep Research REUSE per Owner acceptance; provider decision (SearXNG/Trafilatura inside canonical paige-web-search/fetch-url-content) coordinated with canonical technology owner.

---
Correction: commit 2da94d1 message contains a date typo (2026-12-26); the custody incident and all records here are 2026-12-25. History not rewritten per Owner no-force-push rule; this note is the correction of record.


## Remote base exhaustion (Base Scout verdict 2026-12-25)
All 35 ask-paige branches + PRs 1-25 + forks scanned: every post-12-21 branch carries the IDENTICAL ask.rs blob e851f1b3 (247,518 B); identity.rs/spreadsheet.rs/pdf_report.rs/account_identity.rs absent on every remote ref; zero 12-25 functional markers anywhere. CONCLUSION: the destroyed chain 12f62bb..1bd7ce8 was never pushed; reconstruction gap = ~91.4 KB of ask.rs + 4 whole modules + inter-chain files, ALL via Tier-R re-application onto the a02 base. The intact base's word_report/attachments/continuation modules are remote analogues to mine during reconstruction. Recovery coordination: this branch IS the custody record; all team members work through it, never around it.
