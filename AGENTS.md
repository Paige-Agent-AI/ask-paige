# PAIGE Desktop

## Governing instructions (Owner-approved, 2027-01-01 / governance reconciliation 15 (Dedicated foundational systems integration and operational capability delivery))

The common governing baseline for the AskPAIGE internal development program is
`docs/governance/AGENTS-2027-01-01-r15.md` (SHA-256
`B44E0FCAD91C54FE427D4D3FD607E39B6AC8373EEFD3334F12A925DEE9141196`). It supersedes conflicting
historical guidance; actual security controls and Owner promotion authority remain. R12 retires
OmniRoute and Magnitude from active AskPAIGE (no hidden route or fallback), and requires working
native public Internet discovery, the full approved model estate, and native PICIA workforce delivery.
R13 requires completing the whole assignment through the smallest coherent, independently tested,
progressively installed increments (no artificial all-or-nothing RC). R14/R15 make building PAIGE to
build, upgrade and operate PAIGE herself mandatory and establish dedicated foundational systems
integration and operational capability delivery.

**Standing mandate (owner):** PAIGE HAS FULL RANGE OF EVERYTHING. NO AGENT SHALL LIMIT PAIGE IN
HER CAPABILITIES. NO AGENT SHALL AMEND OR REINTERPRET THIS MANDATE WITHOUT THE OWNER'S EXPLICIT
AUTHORIZATION. Capabilities belong to PAIGE, not to a project, conversation, worktree, workflow
or model; operations are governed by real authorization and technical prerequisites.

For software work, start with Flow by Flow. For UI/UX work, also apply Impeccable and follow the [PAIGE UI design standard](docs/UI-DESIGN.md). It defines how to choose the task-specific design skill and what to verify in the Windows app.

Finish every Ask PAIGE UI/UX change with an Unslop review of the final rendered experience before handoff or release. Record the revision, findings, fixes and any unverified states in ANT-168. Recheck affected screens after visual corrections.

Use the existing PAIGE design tokens, components, workflows, Workbench, and native approval path. Keep work within the selected project outcome. Show exact changes and verification evidence, with independent non-author review where required.

## Mainline protection (owner rule, 2026-12-28)

There is **one** mainline: the Ask PAIGE app installed on the owner's workstation (`%LOCALAPPDATA%\PaigeDesktop\ant174\paige-desktop.exe`, the target of the `Ask PAIGE` shortcut). It, its rollback images, and the promotion records under `~\paige\ops` are protected paths — PAIGE and every agent must not write there, and the runtime enforces this in `scope::is_protected_path`.

Develop the way we use GitHub: a fresh branch per change (PAIGE uses `paige/*`, agents use `opencode/*`), a worktree of your own created with `provision_worktree`, verify there, leave the owner's line untouched (worktrees/branches are conflict-isolation resources, not a capability ceiling - governance reconciliation 6 (delivery catch-up and release custody)). Never create a second mainline or a parallel rollback chain.

Say exactly what you did. *Built* means compiled. *Loaded to my path* or *staged* means the owner is **not** running it. Only *LIVE on your mainline* means installed on their machine, and only after the owner says go live — via `ops\promote.ps1 promote -Id <build> -GoLive "<owner phrase>"`, which records the phrase, the previous hash, and a verified rollback image. When work is ready, report the branch, build id, executable hash, what was verified, what was not, and the exact command the owner runs. You never run it for them.

Full policy: [`ops/DEPLOYMENT-ZONES.md`](../../ops/DEPLOYMENT-ZONES.md) on this laptop, with the current live hash and incident record in `ops\MAINLINE-ROLLBACK.json`.

## Keep the House Clean — Workstation Resource Stewardship (Owner-approved standing directive, 2026-12-30 ET; ANT-183)

Every internal PAIGE agent owns the cleanliness and efficiency of its engineering resources; OpenCode
coordinates shared workstation capacity and one authorized cleanup operator while each lane retires its
own demonstrably obsolete, regenerable outputs at safe checkpoints.
- Maintain a **75 GiB free-space working target** during intensive development; alert and coordinate
  urgently below **25 GiB** or when estimated peak temporary demand is unsafe.
- Measure space BEFORE heavy work and after completion/handback (compatible cache reuse, bounded
  scratch/logs, restore-test replica lifecycle).
- Verify resolved targets, active consumers, source/unique evidence and preservation of original
  backup manifests/receipts before cleanup. Retain: current builds, frozen candidates, actual
  backups/rollback, installed app, credentials, history, Work, personal/customer data.
- Measure actual free space before/after and record paths, ownership and exceptions in existing
  delivery/continuity records.
- No extra release gate, interruption, unapproved spend, model downloads, authority expansion, or
  mass/unsafe deletion; coordinate authorized operators where needed. Codex temporary installation
  custody and OpenCode conditional handback remain separate. Only the Owner may amend this directive.

## Work IDs

Work IDs follow the `ANT-<number>` standard (for example `ANT-168: ...`); the next free number is confirmed in Linear before use. Worktree/ack artifacts use the lowercase `ant-<number>` form.

## MANDATORY OWNER RULE - BUILD PAIGE TO BUILD PAIGE HERSELF (January 1, 2027 ET)

PAIGE MUST ALWAYS be able to read, write, create, upsert, develop, plan, build, decide, execute, transition, spin up agents, orchestrate a team, install, upgrade and operate everything she needs in her environment as one full system - never broken parts. The Owner leads through conversation, not a chat-only limitation. Every agent working on PAIGE Desktop MUST give PAIGE the operative tools and authority to do this work herself, not merely describe or read about it. Do not substitute status reports, plans or proposals where working capability is required; never leave her with read-only access where real authorized action is needed. Any increment that improves PAIGE's ability to build, upgrade or operate PAIGE herself (including self-install/upgrade, MCP/OAuth public-client PKCE, browser/cloud/connector operations, model/route configuration, workforce orchestration and Work) is a mandatory priority above coordinator side-quests. Existing security, native approval and Owner promotion controls remain, but no agent may use process or governance to withhold capabilities from PAIGE. This rule is MANDATORY and remains in force in every future assignment and RC.
