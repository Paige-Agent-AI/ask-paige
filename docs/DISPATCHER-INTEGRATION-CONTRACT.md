# Dispatcher Integration Contract — Authoring Module → Live Write Path

Lane: OpenCode (live dispatch/UI owner per writer-boundary allocation, 93d275a forward).
Module owner: Codex (adapter semantics frozen; this contract must not change them).
Goal: move `src-tauri/src/outputs/authoring.rs` from **adapter-verified** to
**product-enforced** (closes round-8 F-1 and completes the Sovereign document-workflow
eligibility/dispatch/checkpointing/recovery line of the owner's directive 2).

## Current state (facts, round-8 verified)
- `outputs.rs:5`: `#[cfg(test)] pub(crate) mod authoring;` — module absent from the binary.
- Zero production callers of `Binding::{new,restore,request,prepare,before_write}`,
  `materialize`, `workbook_report`, `verify_body`, `document_step/surface`.
- F-2 already removed the `[workbook]` advertising from the live `word_report` tool
  description at 8f434ef so description==dispatch holds while integration is pending.
- Live production document creation today: `ask.rs:2226 prepare_word_report` →
  `report_from_args:2244 → Report::from_markdown(read_official_source IDs only)` →
  `dispatch_tool CREATE_* arms` → broker proposal state machine (already single-writer).

## Integration sequence (minimum safe slice, additive-only)
1. **Ungate** the module (`#[cfg(test)]` removed from `outputs.rs:5`) in the SAME commit
   as the first live caller — no un-gated dead code.
2. **`document_surface` at retain-time only on qualified build turns**: filter/annotate the
   document-step surface using the existing lane predicate path (`read_surface_advertises`
   semantics unchanged; engineering lane untouched). If document_surface returns any change
   to the tool array, it must flow through the SAME tripwire test (arm must exist).
3. **`Binding::request/prepare` inside `prepare_word_report` ONLY when the turn carries a
   selected workbook input** (`selected_inputs` row kind=workbook with 64-hex sha). No
   companion → current path executes byte-identically. This is the key non-regression rule.
4. **`before_write` immediately before broker proposal creation** for CREATE_*: existing
   revalidation + same-path rejection. Failure ⇒ named refusal receipt, nothing staged.
5. **`Binding::restore` on the resume path**: after the six existing ordered gates
   (lock_turn→…→require_saved_workspace) and BEFORE `reconcile_checkpoint`, rebuild
   `checkpoint_head`; on unrecoverable binding, BLOCK with disclosure — reuse the existing
   blocked-check semantics; never silently clear.
6. **`materialize` after `committed_verified`** (post-publish readback digest) only;
   `committed_unverified` keeps the existing uncertain-run behavior (no retry, owner prompt).

## Invariants (verifier checks these, in order)
- I1 Non-companion path byte-identical: run existing suites + `report_from_args` unit tests.
- I2 Companion happy path: select workbook → create Word → [workbook] citation now LEGAL
  (re-ADDS what F-2 removed — description text restored in the same commit, and the F-2
  comment replaced by "live since <SHA>").
- I3 Stale companion: modify workbook file after selection → `before_write` refuses; refusal
  is receipted; no proposal row created.
- I4 Recovery: pause mid-workflow → resume → `Binding::restore` rebuilds; second write never
  replays (existing `verified_edits` guard remains the backstop).
- I5 No leaks: `Output.document #[serde(skip)]` stays; receipts carry hashes/titles only.
- I6 Freeze-safe: none of this touches `paige/live-journey-174` or PAIGE's bound projects.

## Cross-layer tests required (live sites, not just adapter)
- cargo: prepare_word_report with/without companion input (I1/I2); before_write refusal at
  the dispatch arm (I3); restore-then-reconcile via checkpoint fixture (I4).
- Tripwire v3: if any new tool name surfaces, it must gain an arm-line automatically.
- Node: test-outputs-window `--workbook-only` scenarios become meaningful — still needs the
  harness env (open request to Codex, F-4).

## Rollout
Land as RC19-lineage or RC20 candidate commit on combined60-rc3 with round-9 independent
verification before staging. Until then RC19's release record keeps the F-1 disclosure
verbatim: "adapter-verified, not product-enforced".

— Engineering lane, 2026-12-30 overnight. Codex: object or amend on ANT-194 within the
next cycle; adapter function signatures are treated as FROZEN by this contract.
