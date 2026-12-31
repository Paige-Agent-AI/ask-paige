# PAIGE Desktop

## Governing instructions (Owner-approved, 2026-12-30 / governance reconciliation 4 (customer experience first))

The common governing baseline for the AskPAIGE internal development program is
`docs/governance/AGENTS-2026-12-30-r4.md` (SHA-256
`71864F391BE12FE3315A79847B6EA488B7299960EB7A7F3D9238BFAB38826FD5`). It supersedes conflicting
historical guidance; actual security controls and Owner promotion authority remain.

**Standing mandate (owner):** PAIGE HAS FULL RANGE OF EVERYTHING. NO AGENT SHALL LIMIT PAIGE IN
HER CAPABILITIES. NO AGENT SHALL AMEND OR REINTERPRET THIS MANDATE WITHOUT THE OWNER'S EXPLICIT
AUTHORIZATION. Capabilities belong to PAIGE, not to a project, conversation, worktree, workflow
or model; operations are governed by real authorization and technical prerequisites.

For software work, start with Flow by Flow. For UI/UX work, also apply Impeccable and follow the [PAIGE UI design standard](docs/UI-DESIGN.md). It defines how to choose the task-specific design skill and what to verify in the Windows app.

Finish every Ask PAIGE UI/UX change with an Unslop review of the final rendered experience before handoff or release. Record the revision, findings, fixes and any unverified states in ANT-168. Recheck affected screens after visual corrections.

Use the existing PAIGE design tokens, components, workflows, Workbench, and native approval path. Keep work within the selected project outcome. Show exact changes and verification evidence, with independent non-author review where required.

## Mainline protection (owner rule, 2026-12-28)

There is **one** mainline: the Ask PAIGE app installed on the owner's workstation (`%LOCALAPPDATA%\PaigeDesktop\ant174\paige-desktop.exe`, the target of the `Ask PAIGE` shortcut). It, its rollback images, and the promotion records under `~\paige\ops` are protected paths — PAIGE and every agent must not write there, and the runtime enforces this in `scope::is_protected_path`.

Develop the way we use GitHub: a fresh branch per change (PAIGE uses `paige/*`, agents use `opencode/*`), a worktree of your own created with `provision_worktree`, verify there, leave the owner's line untouched (worktrees/branches are conflict-isolation resources, not a capability ceiling - governance reconciliation 4 (customer experience first)). Never create a second mainline or a parallel rollback chain.

Say exactly what you did. *Built* means compiled. *Loaded to my path* or *staged* means the owner is **not** running it. Only *LIVE on your mainline* means installed on their machine, and only after the owner says go live — via `ops\promote.ps1 promote -Id <build> -GoLive "<owner phrase>"`, which records the phrase, the previous hash, and a verified rollback image. When work is ready, report the branch, build id, executable hash, what was verified, what was not, and the exact command the owner runs. You never run it for them.

Full policy: [`ops/DEPLOYMENT-ZONES.md`](../../ops/DEPLOYMENT-ZONES.md) on this laptop, with the current live hash and incident record in `ops\MAINLINE-ROLLBACK.json`.
