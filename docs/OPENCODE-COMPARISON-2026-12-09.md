# Competitive architecture research: Ask PAIGE vs OpenCode (2026-12-09)

Purpose: locate genuinely overlooked capabilities, partial implementations, and shared
dependencies, reconciled against Ask PAIGE DOC-01-07 and the original shared PAIGE
architecture. This is research, not a reproduction target. Ask PAIGE's goal is proprietary
intelligence that reduces dependence on external engineering environments, not parity with
OpenCode.

## OpenCode public architecture (from opencode.ai and github.com/anomalyco/opencode, Dec 2026)

- Open source (MIT), from Anomaly. Surfaces: terminal (native cli-rs TUI), desktop, mobile,
  IDE extension, and a type-safe SDK (`@opencode/sdk`).
- Model-agnostic: 200+ providers via Models.dev; a harness that stays constant while models
  change.
- Multi-session: several agents in parallel on the same project; session forking
  (`opencode run --session ses_xxx --fork`); worktrees via SDK.
- Extension: plugins (npm / Git packages, event hooks, add tools/commands/agents/custom
  agents); MCP servers (local + remote); skills.
- Headless / programmatic: `opencode run`, `opencode serve` (headless server), `opencode
  attach`, and the SDK (`sessions.create`, `sessions.prompt`, `worktree.create`).
- LSP diagnostics in the tool loop (a "full agent harness", not a chat wrapper).

## Ask PAIGE current architecture (from this tree)

Tauri desktop (Windows) with a Rust backend and a React/TS frontend. Distinctive, owned
machinery:

- Ask loop: system prompt (authority order, attribution honesty, verified-outcome
  discipline, duty-to-continue), tool loop, durable per-tool receipts, cross-turn
  continuation/checkpoints, team/specialists, workflows (Engineering / Visual QA / Word),
  Workbench plans.
- Broker: authorized-root file reads/writes with native approval and readback verification.
- Terminal engine: allowlisted commands with risk classification and scoped cwd.
- Git: status/log/diff/branch/worktree/commit, with a verified commit receipt (this tree).
- Model Fabric (`gateway.rs`): OmniRoute (preferred) + OpenRouter direct alternate, a Free
  Models Router, selection policy, per-round `RoundEvidence` attribution.
- MCP: provider tools (Linear, Notion, GitHub MCP, Supabase).
- Deterministic + live evaluation lanes, a test-only harness gateway, and a real-binary
  runtime suite.

## Candidate-opportunity triage

| Opportunity | Ask PAIGE today | Verdict |
|---|---|---|
| Semantic code intelligence / relationship understanding | none dedicated; file reads + git only | Genuinely absent |
| Intelligent context compaction / long-running continuity | bounded history + checkpoints + continuation + project memory | Partial |
| Persistent, version-aware project intelligence | project memory is historical reference only; no code graph | Partial / absent |
| Headless CLI / SDK / programmatic execution | desktop only | Absent (OpenCode's strongest surface) |
| Conversation-linked snapshots / rollback / recovery | checkpoint + verified edits + restart verification | Partial |
| Session forking / parallel experimentation | team/specialists (one chat) + git worktrees; no fork | Partial / absent |
| Instruction queuing / steering / background execution | continuation; no queue or background agents | Absent |
| Engineering diagnostics / automated quality feedback | run_command tests + Visual QA; no LSP diagnostics | Partial |
| Governed runtime extension / plugins | MCP providers + skills; no event-hook plugin system | Partial |
| External session / skill / project-context migration | none | Absent |
| Independent outcome verification / autonomous completion | receipts + verified commit + stall guard | Partial (prose claim-to-receipt is Work/Trust) |

## Reconciliation and constraints

- Overlaps with OpenCode (MCP, skills, git, multi-surface, SDK) are where OpenCode's public
  engineering is more mature, but several are not on Ask PAIGE's critical path. The
  strategic ask is capability, not surface parity.
- The highest-value gaps for the Customer Zero objective are: (a) a headless/SDK surface so
  Ask PAIGE can be driven programmatically by other PAIGE systems, (b) stronger supervision
  of the engineering loop (see the root-cause note), and (c) persistent version-aware
  project intelligence — each gated by an original custodian (Spine/Orchestration, Work,
  Knowledge respectively) and none to be built here as a competing engine.
- Anything that touches the router, evaluator, memory, or execution engine is original
  shared capability and stays with its custodian; Ask PAIGE prepares receiving contracts
  and evidence, not competing implementations.

## Recommended next research (not implementation)

1. Confirm the LSP-diagnostics model against Ask PAIGE's terminal engine and Workbench, to
   decide whether diagnostics belong in the Ask loop or a Work-owned verification step.
2. Evaluate an SDK/headless contract for Ask PAIGE as a *consumer* of PAIGE Cloud, aligned
   with the future model-API readiness objective.
3. Prototype persistent project intelligence as a read-only, version-keyed index owned by
   Knowledge, with Ask PAIGE as a query consumer.
