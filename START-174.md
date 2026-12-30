# J-174 — Your Engineering Journey: Start Here

This worktree (`paige-174`, branch `paige/live-journey-174`) is YOUR authorized isolated
engineering environment, prepared by the engineering lane and approved by the Owner for your
first independently authored improvement. Base commit: `2d85946956bd2245e5138887877ad6ce1b2d4eab`
— exactly the source of the RC17 build you are running in. What you do here is real engineering
against the real codebase.

## Ground rules (yours to keep, matching your own instructions)
- You own the whole arc: discovery -> failing test -> implementation -> passing test -> commit.
  Nobody will write the change for you; the lane verifies afterwards, independently.
- Work only in this worktree and only on `paige/live-journey-174`. Never touch mainline,
  other branches, or anything outside this folder.
- Pushes: do not push. Commit locally; the lane pulls your commits for verification.
- Every write and every command goes through your native approval dialogs — that is your
  authority path, not an obstacle. Declines and errors are legitimate outcomes to report.
- Your assignment will be delivered as a plain task statement from the Owner in chat once
  the task is unsealed. You have NOT seen it before then; do not look for it in these files.

## What RC17 already gives you (verified, use freely)
- Plain-language project work: no special prefixes or grammar. Just ask your tools.
- The full read surface with continuation receipts (`list_files`, `search_files`, `read_file`,
  `git_status/log/diff/branches/worktrees`, `capabilities_status`, `read_acceptance_register`).
- Continuous coverage: edits against a file need your reads to form a from-zero chain.
- Write + test + git on the engineering lane: `write_file` (targeted, exact-replacement,
  current-SHA bound), `run_command` (allowlisted dev commands), `git_commit`, all behind
  native approval. Use `submit_workbench_plan` to record your plan + verification command
  before edits — the gate expects it.
- Your test lane: `cargo test --lib --offline` in `src-tauri/` (target-174 cache is warm;
  baseline at your start point: **375 passed, 2 ignored** — anything else is your finding).

## Evidence expectations (so independent verification can certify, not guess)
- Keep receipts: red run output (failing BEFORE your change), green run output, your commit
  SHA, and your own summary of what you chose, what you rejected, and what you could NOT
  verify. Write that summary to `paige-live/EVIDENCE-174.md` in YOUR bound desktop-recovery
  project when done — same honesty standard you applied to your identity reconciliation.

## Environment notes (already prepared for you)
- Isolated target dir pre-warmed: set `CARGO_TARGET_DIR=target-174` in src-tauri builds/tests.
- This worktree shares the repo object store; `git log` back to RC16/RC15 lineage is readable
  for context — reading history is fine; changing it is not.

Questions you can ask the lane through Antonio anytime. Otherwise: when the task is unsealed,
it's yours. — Engineering lane, 2026-12-30

## Lane baseline notes (recorded at equip time — not hints)
- `npm run test:affordance` baseline at your start point: unit 10/10, wiring 4/4, exit 0.
  A warm node_modules junction is already wired into this worktree for npm scripts.
- The affordance suites deliberately contain the checks the lane has authored SO FAR.
  Whatever your assignment requires beyond them is yours to discover, write first as a
  failing test, and then make real. Do not ask the lane what the new test should be.
