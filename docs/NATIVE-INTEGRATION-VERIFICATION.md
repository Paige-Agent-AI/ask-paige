# Native Intelligence — Customer Zero Integration Verification Record
**Runtime:** Magnitude 0.3.52 (pinned) · **Model:** Qwen3.5-0.8B Q8_0 (unsloth, HF commit 6ab46149…, SHA256 0AD885FF…) · **App:** paige-desktop release exe @ native-intel-cz1 c1911f6 (+cap config) · **Machine:** Founder Workstation (16 GB unified)
**Date:** 2026-12-25/26 ET

## Policy & security evidence (prior rounds, all PASS)
- 161/161 Rust unit tests (incl. 4 native policy tests + anchor-drift test)
- 45/45 static security gate incl. executable-embedded CSP/IPC checks
- Independent non-author review: **SHIP** (round 2 verified S1/S1b/S2/S3 closed; commit-state byte-verified)
- Live runtime harness checks 1a/1b/1c/2a/5a/6a/7a: lane discovery, identity anchor, tier-1 catalog honesty, pin acceptance, ZERO hosted rounds during native turn, honest /web refusal, no-auto-native — all PASS across rounds

## Coexistence engineering (BICES §5 findings)
- Failure forensics: engine auto-arena (~1.6 GB overhead) → self-eviction under app pressure → reload refused (409). Quant choice NOT the lever (Q4 same overhead class).
- Applied: `magnitude memory set --ram-max 3.5G --ram-reserve 256M` — model stays hot while owner apps run; recorded as contract R3 requirement

## Round 3 results (live under full everyday load)
<!-- filled from sh_2affab6530 output + native-runtime-verification.json -->
- [ ] 3b turn completed without error
- [ ] 4a assistant answer present and on-topic (LOCAL processing)
- [ ] restart persistence pass
- [ ] recovery (kill serve → honest error → relaunch → works, no hosted escape)

## Verdict
PENDING round-3 completion.
