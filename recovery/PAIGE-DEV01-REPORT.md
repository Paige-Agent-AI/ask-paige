# PAIGE Dev Session 01 — Evidenced Report (dev branch custody)

Branch: `paige/inventory-exercise` (own branch only; never merged here).
Basis at start: b8fcb04 (verified: `git branch --show-current`, `git rev-parse --short HEAD`).
Author: Dev Session 01. Scope: recovery/PAIGE-DEV01-ASSIGNMENT.md Tasks A + B.
Convention: every claim labeled **[understood]** (reasoned, not executed) or
**[verified]** (command run in this session, snippet below).

## Environment (verified 2026-12-27)
| Item | Result | Command |
| --- | --- | --- |
| Branch | `paige/inventory-exercise` | `git branch --show-current` |
| HEAD | `b8fcb04` | `git rev-parse --short HEAD` |
| Working tree at start | clean except unassigned `recovery/PAIGE-DEV01-ASSIGNMENT.md` (untracked) | `git status --short` |
| cargo | 1.100.0 (3acc79c0c 2026-11-05) | `cargo --version` |
| rustc | 1.100.0 (0ef1bc386 2026-11-09) | `rustc --version` |
| node | v24.18.0 | `node --version` |
| target/ dir | absent at start → cold build [verified] | `Test-Path src-tauri\target` |

## Task A — M-03 conversation compaction

### Design (understood, then verified by tests)
- Module: `src-tauri/src/compaction.rs`, pure; zero fs/config/DPAPI/APPDATA
  surface, so SEIR holds by construction (no `scope_test_config_dir` needed —
  no test touches config).
- API: `select_history_window(messages, byte_budget, pinned_turns)
  -> Result<Window, WindowError>`; `Window { kept, dropped, digest_note }`.
  Note: assignment sketched `-> Window`; an error variant was required by the
  pinned-over-budget refusal rule, so the honest realization is `Result`.
  Flagged in handback for the owning lane.
- Pinning = exact match on message `id` field or string `content`.
- Budgets count canonical `serde_json` serialization UTF-8 bytes; whole-message
  keep/drop only, never truncation; `<=` at boundary (exact fit kept).
- Digest note carries an FNV-1a-64 fingerprint of the kept window.

### Failing-first evidence (commit 1) — VERIFIED 2026-12-27
Command: `cargo test --lib compaction --manifest-path src-tauri\Cargo.toml`
```
running 10 tests
test compaction::tests::determinism_across_two_calls ... FAILED
test compaction::tests::empty_history_yields_empty_window ... FAILED
test compaction::tests::exact_boundary_keeps_one_over_drops ... FAILED
test compaction::tests::pinned_exactly_at_budget_is_accepted ... FAILED
test compaction::tests::pinned_old_turn_survives_while_newer_drop ... FAILED
test compaction::tests::unicode_emoji_budget_is_utf8_byte_accurate ... FAILED
test compaction::tests::single_huge_message_is_dropped_not_truncated ... FAILED
test compaction::tests::zero_budget_drops_everything_when_unpinned ... FAILED
test compaction::tests::pinned_matches_on_id_field ... FAILED
test compaction::tests::pinned_over_budget_refuses_with_details ... FAILED
test result: FAILED. 0 passed; 10 failed; 0 ignored; 0 measured; 204 filtered out; finished in 0.00s
```
All failures panic at compaction.rs:94 (`not implemented: … red-phase stub`) —
tests exercise the real harness, not a compile error. Side-fact: lib contains
214 tests total (204 filtered out).

### Green evidence (commit 2) — VERIFIED 2026-12-27
Command: `cargo test --lib compaction --manifest-path src-tauri\Cargo.toml`
```
running 10 tests
test compaction::tests::empty_history_yields_empty_window ... ok
test compaction::tests::determinism_across_two_calls ... ok
test compaction::tests::exact_boundary_keeps_one_over_drops ... ok
test compaction::tests::pinned_exactly_at_budget_is_accepted ... ok
test compaction::tests::pinned_matches_on_id_field ... ok
test compaction::tests::pinned_old_turn_survives_while_newer_drop ... ok
test compaction::tests::single_huge_message_is_dropped_not_truncated ... ok
test compaction::tests::zero_budget_drops_everything_when_unpinned ... ok
test compaction::tests::pinned_over_budget_refuses_with_details ... ok
test compaction::tests::unicode_emoji_budget_is_utf8_byte_accurate ... ok
test result: ok. 10 passed; 0 failed; 0 ignored; 0 measured; 204 filtered out; finished in 0.00s
```
Red→green transition observed on an identical test set: the implementation,
not the tests, changed between the two runs.

### lib.rs wiring (sanctioned exception, single line)
- Added `mod compaction;` to the module list. [verified] — both red and green
  `cargo test --lib` runs compiled the crate with this declaration present.

## Task B — evidenced connectivity inventory (this repo, this session)

| # | Check | Command | Result |
| --- | --- | --- | --- |
| 1 | Branch/SHA truth | `git branch --show-current`; `git log --oneline -3` | [verified] `paige/inventory-exercise`, session start b8fcb04; commits 569867b (red), 37f4b3a (green), docs commit on top |
| 2 | Toolchain | `cargo --version`; `rustc --version`; `node --version` | [verified] 1.100.0 / 1.100.0 / v24.18.0 |
| 3 | compaction suite | `cargo test --lib compaction` | [verified] PASS 10/10 (snippets above) |
| 4 | Full lib test count | `cargo test --lib` | [pending below] |
| 5 | npm run test:security | `npm run test:security` | [pending below] |
| 6 | Journey suite | per package.json scripts | [pending below] |
| 7 | Cold-build baseline | `cargo check --lib` (before any of my edits beyond stub) | [verified] Finished dev profile in 2m 39s; 15 pre-existing warnings, none introduced by compaction beyond unused-stub params (gone in green) |

[full-suite results appended after runs]

## Boundaries compliance log
- No edits to ask.rs, chats.rs, provider_oauth.rs, mcp.rs, connected_tools.rs,
  build.rs, capabilities/*, or listed UI files. Only lib.rs one-line mod
  declaration, explicitly sanctioned by assignment §A.3.
- No merges to shared branches; no force-push; pushes only to
  `paige/inventory-exercise`.
- No secrets/tokens/customer data in code, tests, commits.
- Shared custody register untouched; evidence lives in this file only.
