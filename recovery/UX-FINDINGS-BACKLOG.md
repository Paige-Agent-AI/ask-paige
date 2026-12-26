# UX Findings Backlog — for the UI/UX Agent (from the Dev/Reconstruction line)

Purpose: run-continuously log of experience issues observed during Customer Zero work, so the new UI/UX agent can own them without blocking source reconstruction. Each item: surface, observed, Owner-direction relevance, and whether it needs the flow-prototype approval gate (per Flow-by-Flow: major UI/UX changes need a prototype surface + explicit Owner approval before production implementation; no post-hoc approval).

Standing rules already in force (AGENTS.md / design standard): Pearl + Mulberry tokens only; no oversized banners/redundant headings; preserve semantic landmarks + accessible navigation; compact contextual headings; verify at desktop + 360px.

## Queued (observed, not yet built)
1. About PAIGE surface (new) — canonical identity, ownership, active model, environment, verified capabilities, release, context capacity, local+hosted status, permissions. Needs flow-prototype approval. Data all exists in runtime state (AskStatus/broker/update.rs/gateway ledger). Suggested owner: UI/UX agent once reconstruction wires the read commands.
2. Customer Profile experience (new) — 11 sections, provenance-labeled facts (declared/learned-consented/verified/inferred/situational), conversational update/correct/remove, no onboarding wall. Big surface; REQUIRES flow-prototype. Depends on identity/Intent work (done in reconstruction) + a per-account profile store (not yet built).
3. Intelligence UX parity check after intent gate — the 3-section model picker / reasoning pill / six-state vocabulary shipped 12-25 (14689A79) but the base tree predates it; when the ModelPicker/ModelsConnections/useAsk deltas are re-applied (milestone ~6), re-run the UX-EVIDENCE checks + NVDA + 360px that were Owner-pending.
4. Artifact preview cards for Excel/PDF in Workflows/WorkbenchOutputs — reconstructed source renders a compact sheet/page summary; needs a real design pass (dense-table + document-card patterns, Pearl/Mulberry) rather than the functional placeholder. flow-prototype recommended (new card types).
5. WEB-DISC honest-degradation wording — when search is unavailable the response must read naturally ("I can't search the live web yet; give me a link or /web and I'll ground it") not an error dump. Copy + affordance task.
6. Connection-recovery surfacing — the retry/heartbeat (shipped 1566a60) is invisible to the user; a subtle status affordance (six-state vocabulary) may help trust. Low priority.

## Notes for handoff
- Reconstructed source lives on branch recovery/desktop-20261225 (ask-paige). Frontend files under src/screens are still the 12-21 base; the 12-24/25 UX deltas are Tier-R/Tier-D and land during milestones 5-6. Coordinate BEFORE large UI edits to avoid clobbering.
- Behavioral fixtures (ID-01..04, WEB-DISC-01/02, SRC-SEL-01, PF-01, CJ-11..16) are the acceptance harness; UX agent should extend with rendered-screenshot assertions.
- Nothing here is built yet; this file is the queue, not a status of completion.
