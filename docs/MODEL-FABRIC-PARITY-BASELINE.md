# Model Fabric Capability Parity — Benchmark Baseline

Owner directive recorded 2026-12-29 (`paige-live/MODEL-FABRIC-PARITY-DIRECTIVE.md`).
This file is the §2/§6 living baseline: every capability × every supported route, classified
**verified / partial / failed / blocked / unimplemented / unsupported-by-model / untested**.

Rules honored here: a registered tool, documented capability, or passing unit test is NOT a
verification — only demonstrated execution inside the installed application counts, with the
evidence file named. Cells not yet demonstrated remain `untested`, never optimistic.

Legend: **SOV** = PAIGE Sovereign (27B, `127.0.0.1:8000` via Founder relay) · **GO** = OpenCode
Go · **OR** = OpenRouter · **NAT** = local native route (Magnitude). Artifact for all SOV rows
today: RC13 `349B9A1BE6AB3287`, the owner's mainline.

| Capability | SOV | GO | OR | NAT | Evidence / notes |
|---|---|---|---|---|---|
| Identity & personality consistent across model switch | untested | untested | untested | untested | Persona seam exists (`identity_foundational()`), but cross-switch consistency has never been demonstrated in the installed app. Blocked testwise by ANT-193 (picker). |
| Conversation (multi-turn, continuity, restart) | **verified** | untested | untested | untested | LIVE-CONVERSATION.json (needle `kelp2545`), LIVE-CONTINUITY.json (in-thread recall), restart persistence 123 chats/967 msgs. |
| Computer Access — read | **partial** | untested | untested | untested | LIVE-GRAMMAR-PROOF.json — real scoped read (1681-byte exact, file-only content quoted) BUT only through the hidden `read\|review\|inspect <file>` prefix grammar → ANT-194. |
| Computer Access — write | **blocked** | untested | untested | untested | PAIGE in-app: "I still have no write or git tools in this session" even with bound owner-approved project → ANT-194. |
| Computer Access — execution | untested | untested | untested | untested | Terminal surface exists (`terminal.rs`); never demonstrated end-to-end by any route. |
| Engineering (repo, change, test, Git, verified outcome) | **blocked** | untested | untested | untested | First unresolved capability per directive. Chat path dead (ANT-194); Projects-card worktree + EngineeringV1 workflow route exists in code (`BUILD_EXAMPLE` grammar, bound_test, receipts) — untested live. |
| Research (search, sources, citations) | untested | untested | untested | untested | Connector tools exist; no installed-app demonstration yet. |
| Visual Intelligence | **partial** | untested | untested | untested | Model-level vision qualified on the endpoint (red/blue discrimination, text-only control answered nothing) — but not demonstrated through the app's screenshot→conversation journey. Endpoint qualification ≠ installed behavior (§6 rule). |
| Documents (create/modify/present/export) | untested | untested | untested | untested | Document-affordance logic unit-tested (9/9+4/4) — L1/L2 only. Positive in-app case still open for RC13 acceptance. |
| Connections (GitHub, Linear, Supabase…) | untested | untested | untested | untested | `provider_write_allowlist` configured; no installed-app demonstration of a governed connector call. |
| Memory | untested | untested | untested | untested | — |
| Knowledge | untested | untested | untested | untested | — |
| Work (checkpoint, recovery, resumption) | untested | untested | untested | untested | RC13 UIA showed 0 checkpoints in store; recovery paths never exercised on the release artifact. |
| Skills & workflows | untested | untested | untested | untested | — |
| Agent coordination (delegate, specialists, review) | untested | untested | untested | untested | `delegate_specialist` chat rows exist in history; no governed demonstration now. |
| Continuous Intelligence (background, proactive) | untested | untested | untested | untested | — |
| Security (scope, locality, consent, revocation) | **verified** | untested | untested | untested | Six owner-approved native dialogs + one enforced denial ("authorization was declined", stores byte-identical); fail-closed relay re-enrollment; test-image/release-evidence gate refuses tampered candidates. Revocation UI untested. |

## Route-level observation that frames the program

Today's only demonstrated tool execution anywhere is a **sovereign** scoped read. The known
defect (ANT-194) strips tools specifically from the **sovereign** branch (`named_sources`
grammar + retain cascade + dead transparency tools), while external routes receive the full
`tool_definitions()` surface on a bound project. The directive's strategic outcome — one PAIGE,
consistent across qualified models — therefore starts from the inverse of the intuitive problem:
PAIGE's own intelligence currently has the *least* capable turn surface, despite the owner's
Auto policy selecting it exclusively.

## Immediate sequencing (from the directive, no scope creep)

1. §3 lifecycle trace + §1 architecture benchmark → in progress (two non-author investigators).
2. First unresolved capability: **sovereign Engineering**. Corrections limited to what §3/§1
   evidence supports; per-edit native approval, sovereign-only Auto, locality, receipts unchanged.
3. §6 harness: extend the UIA journey + live scripts into the repeatable cross-provider
   qualification suite; every matrix cell needs an evidence file.
4. §7: reconcile against DOC-01…07, SUP, PODD, BICES, Alpha A/B/C — no duplicate authorities.
