# PAIGE Desktop

For software work, start with Flow by Flow. For UI/UX work, also apply Impeccable and follow the [PAIGE UI design standard](docs/UI-DESIGN.md). It defines how to choose the task-specific design skill and what to verify in the Windows app.

Finish every Ask PAIGE UI/UX change with an Unslop review of the final rendered experience before handoff or release. Record the revision, findings, fixes and any unverified states in ANT-168. Recheck affected screens after visual corrections.

Use the existing PAIGE design tokens, components, workflows, Workbench, and native approval path. Keep work within the selected project outcome. Show exact changes and verification evidence, with independent non-author review where required.

## Mainline protection (owner rule, 2026-12-28)

There is **one** mainline: the Ask PAIGE app installed on the owner's workstation (`%LOCALAPPDATA%\PaigeDesktop\ant174\paige-desktop.exe`, the target of the `Ask PAIGE` shortcut). It, its rollback images, and the promotion records under `~\paige\ops` are protected paths — PAIGE and every agent must not write there, and the runtime enforces this in `scope::is_protected_path`.

Develop the way we use GitHub: a fresh branch per change (PAIGE uses `paige/*`, agents use `opencode/*`), a worktree of your own created with `provision_worktree`, verify there, leave the owner's line untouched. Never create a second mainline or a parallel rollback chain.

Say exactly what you did. *Built* means compiled. *Loaded to my path* or *staged* means the owner is **not** running it. Only *LIVE on your mainline* means installed on their machine, and only after the owner says go live — via `ops\promote.ps1 promote -Id <build> -GoLive "<owner phrase>"`, which records the phrase, the previous hash, and a verified rollback image. When work is ready, report the branch, build id, executable hash, what was verified, what was not, and the exact command the owner runs. You never run it for them.

Full policy: [`ops/DEPLOYMENT-ZONES.md`](../../ops/DEPLOYMENT-ZONES.md) on this laptop, with the current live hash and incident record in `ops\MAINLINE-ROLLBACK.json`.
