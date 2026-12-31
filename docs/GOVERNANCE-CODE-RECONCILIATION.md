# Governance Reconciliation 1 — Application-Code Reconciliation Tracker

Owner directive 2026-12-30 §3/§5 (governing baseline `docs/governance/AGENTS-2026-12-30-r1.md`).
Records the runtime/app-code items identified against the baseline. Each line = file:reference +
conflict + status. NOT complete until the installed application demonstrates the corrected behavior.

## Identified conflicting runtime guidance / code (inspected at RC24 line 0ec1087; none shipped held)

| # | Site | Conflict with baseline | Status |
|---|---|---|---|
| G-1 | ask.rs `TaskEnvironment` missing list: "This is the repository's primary checkout. Offer to provision an isolated linked worktree so the assignment cannot disturb the owner's working copy." | Treats a primary checkout as a blocking environment fact; baseline: worktrees are resources, not a universal prerequisite or capability ceiling | OPEN — RC25 code change + installed check |
| G-2 | ask.rs/workflows.rs: Sovereign Build unlock attaches `EngineeringV1` only when the pinned root IS a linked worktree; `engineering_scope` demands `w.worktree.is_some()` (workflows.rs:88-97, ask.rs:7694-7706, 746-750) | Mandatory-worktree ceiling — baseline §36 rejects mandatory-worktree ceilings explicitly | OPEN — requires Engineering lane design that works from a primary checkout with explicit per-operation target (coordinate with Codex Receiving 90 workspace correction) |
| G-3 | ask.rs `BUILD_EXAMPLE`: "In Build, pin a linked worktree and name one source file and its test" | Example phrased as prerequisite | OPEN — reword |
| G-4 | ask.rs `capabilities_snapshot.meaning`: `"write=false": "writes blocked until the owner grants or provisions a linked worktree"` | Conflates Plan mode / grant / worktree causes; part of F-01 label accuracy | OPEN — split grant vs session offers vs mode + remedy |
| G-5 | ask.rs error: "Select and authorize the linked worktree before starting this edit." | Same mandatory-worktree framing (only where the workflow genuinely needs a worktree keep, but reword to the actual gate) | OPEN — audit with G-2 |
| G-6 | No runtime instruction-reconciliation verification harness yet (capture actual prompts/tool defs/workflow templates per context; mandate regression cases; deliberate-reintroduction detection) | Baseline §5 requires it in mandatory pre-install qualification | OPEN — implement in RC25 test pack; gate fields already enforced by promote.ps1 (B8BD65ED…) / INSTALLATION-GUARD.md |
| G-7 | Concurrency: single shared turn lock + single pending approval owner + shared active workspace (F-1 lineage; Codex finding 89) | Blocks independent concurrent Work; baseline requires persistent/concurrent Work capability | OPEN — runtime isolation work item (broker isolation, scoped attempt identity, per-attempt review/cancel, capacity admission) |
| G-8 | Prior mandate-sweep fixes already in line: build-lane ladder (RC22b/22c), push groundwork, web search wiring + sovereign/native web pathway (RC24 line), sovereign-read proposal tools (RC22), F-06 single-instance, F-1 turn-lock reentrancy (RC23) | Aligned with baseline | DONE (see DELIVERY-RECONCILIATION) |

## Deliverable state
- Docs/instructions reconciliation: DONE this cycle (see `docs/governance/README.md`).
- Gate + guard enforcement: DONE (ops/INSTALLATION-GUARD.md schema; ops/promote.ps1 B8BD65ED…).
- Application-code items G-1..G-7: OPEN on RC25 line; none shipped in the held RC24 artifact.
- Not delivered/claimed: installed application demonstration + PAIGE-authored results (blocked by
  RC24 installation hold pending Codex Receiving 90 workspace composition + continuity gate).


## Follow-ups from the 06:39Z receiving review (Codex/Coordinator) - next governance pass
- On current RC25+ line: ordinary non-Git file writes still denied at ask.rs:12026-28; lacks multi-folder project_connections binding. Preserve the binding; keep Git-specific requirements only for Git effects; ordinary business (non-Git) folder write support is a next-pass convergence item.
- G-6 harness: include manual API model contexts (openrouter-direct / opencode-go / omniroute) in governance_snapshot contexts next extension.
- After Codex completes its remediation + handback: compose codex/ant195-native-title-95 (title sync + native Work migration correction + governance fbb20e5 import) onto RC25+ line by rebase; AskPaige.tsx title synchronization and native Work migration regression surfaces remain Codex's reserved narrow correction until handback.
