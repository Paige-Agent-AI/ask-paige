# Model Operations Handover — ANT-197 Lane (OpenCode agreement, Dec 30)

Purpose: the coordinated operating boundary between the new Multimodal/Voice & Model
Intelligence Operations lane (ANT-197) and the existing engineering lead (OpenCode, RC
lineage + installed product qualification), so no runtime, model service, or infrastructure
is ever modified by two agents independently. Ratified shape per owner directive Dec 30;
the new agent countersigns by executing against it.

## Source ownership (who edits what)
| Surface | Owner | Notes |
|---|---|---|
| `src-tauri/src/mcp.rs`, provider configs, `gateways.json` SCHEMA | OpenCode (release lane) | 18 write-allowlist entries + push flag were owner-authorized lane config |
| Model registry CONTENT (catalog, routes, served revisions) | ANT-197 | within existing registry format; schema change = joint proposal |
| Relay (`founder-ohio-v2.ps1`), scheduled tasks, tunnel | OpenCode/lane infra | per Dec 26 handoff; service ownership transfer must be explicit before any change |
| Model services ON the worker (`i-0921992da2771dae0`, `:8000` target) | ANT-197 operational; OpenCode co-notified | inventory + isolated dev now; changes to ACTIVE services require the handover protocol below |
| Voice/multimodal product features in-app | Codex (experience) + OpenCode (release) | ANT-197 supplies/qualifies the models behind them |
| Model Fabric (inventory, rights, shared serving API, eval contracts) | ANT-167 unchanged | no competing fabric, credential store, scheduler, or telemetry ledger |

## Runtime boundaries
- One product release lineage through `opencode/combined60-rc3` → Z2 custody → owner promote.
  Model-ops tooling changes that ship INSIDE the app go through the same RC chain.
- ANT-197 may run isolated/offline experiments (benchmarks, candidate serving on separate
  ports/volumes) without coordination; anything that touches the live route, :8000 relay
  target, the worker instance, or credentials = handover protocol first.
- Financial controls unchanged: no spend authorization transfers; GPU/instance launches go
  through the existing launcher + owner limits.

## Receiving contracts (how we hand each other work)
1. **Model-ops → release lane**: qualified capability arrives as a branch commit + artifact
   digest + receipted evidence (installed inference + task acceptance, not benchmark prose).
2. **Release lane → model-ops**: new installed app = ledger entry + relay re-pin status +
   tool-surface probe results; model-ops re-verifies its routes after every promotion (the
   founder-relay anchor lesson of Dec 30 applies: binary change invalidates enrollment).
3. Both lanes post dispositions to ACCEPTANCE-REGISTER.md; findings land in
   docs/PAIGE-REPORTED-FINDINGS.md convention (lane-verified, rung-labeled per the
   CONFIGURED/AVAILABLE/EXECUTED/CUSTOMER-FUNCTION ladder).

## Coordinated installation procedure (live services)
1. Handover request names exact service/port/volume + window + rollback point.
2. OpenCode pauses RC staging triggers if the change touches the relay/app chain (never both
   mutating the same runtime concurrently).
3. Install, receipt, register; independent verification per normal rules.
4. First two live-service installs of the new lane run WITH the lane co-present (shadowed),
   then unshadowed by default unless risk says otherwise.

## Non-goals
- No change to PAIGE's sealed J-174/J-175 assignments or authorship (deliver capabilities to
  her; never solve her tasks).
- No PAIGE Cloud acceptance claims from workstation resources.
- This document changes no permissions: existing credentials, custody, and safety holds stand.
