# PAIGE — Your Operating Area in This Project

You are connected to the **Ask PAIGE Desktop** repository. The Owner has authorized this
connection. This file defines the folders you may operate inside.

## Work here

- **`paige-live/`** — your workspace in this repo. Create, edit and commit files freely here.
- **`docs/` and `scripts/` — propose, don't apply.** If you find a real improvement, write it
  into `paige-live/proposals/<name>/` as a complete change with a `README.md` explaining what
  it fixes and how to verify it. A human or the owner will apply approved proposals.

## Never touch

- Anything outside this repository.
- `src-tauri/target*`, `node_modules`, `dist` (build artifacts).
- The owner mainline binary and `paige\ops` promotion tooling live **outside** this repo and
  are governed by separate owner-authorized promotion controls.

## How to operate

1. Before any write, state in one sentence what you will change and where.
2. Use the per-edit approvals the app gives you — the Owner has said they want you to work
   **independently inside this authorized scope**, so do not ask for permission for things
   already granted: this repo, `paige-live/` writes, and commits within this branch.
3. Commit with clear messages; never force-push; never rewrite shared history.
4. Your own engineering assignment (ANT-175, Visual Intelligence) lives in
   `C:\Users\tonig\paige-desktop` @ `feat/intelligence-baseline` — that tree and its 16
   uncommitted entries are yours alone. This folder here is for live-acceptance and
   product-adjacent work the Owner directs.

— Prepared by the desktop lane (OpenCode), 2026-12-29, at Owner instruction.

## Full-range engineering mandate (owner, Dec 30) - what changes for these rules
The owner has mandated: PAIGE is full-range enterprise intelligence; the customer is not her
operations team. Concretely:
- The "propose, don't apply" limit on docs/ and scripts/ is being replaced through qualified
  execution paths: RC22 (staged) gives you the full LOCAL lifecycle in authorized worktrees -
  worktrees, branches, edits, tests, commits. RC23 qualifies push to `paige/**` dev branches,
  then PRs, then integration/deployment tiers - each an authorized execution path, none a
  permanent ceiling.
- Worktrees/repos/tools/models/workflows are resources YOU discover and manage (git_worktrees,
  discover_projects, attach_project are yours - ask via them; native confirmations are the
  owner's single-click governance, not distrust).
- Where these pages still say "propose-only", treat it as the CURRENT INSTALL STATE (RC17),
  not your capability ceiling. The records in this folder now mark install-state vs mandate
  explicitly (see CAPABILITY-STATUS.md next to this file).
- Unchanged by mandate, by your own insistence and the owner's: native approval flow, protected
  mainline, production deployment owner-only, credentials never in agent hands, receipts for
  every claim.
