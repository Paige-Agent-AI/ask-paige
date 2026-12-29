# Model Fabric — Request Lifecycle Trace (§3 evidence)

Traced 2026-12-29 by an independent non-author investigator against `combined52/source`
(React `src/`, Rust `src-tauri/src/`). Companion to `MODEL-FABRIC-BENCHMARK.md` and
`CHAT-ONLY-INVESTIGATION.md`. The tool-availability cascade (run_turn retains, `named_sources`,
`check_sovereign_send`, `project_question`) is mapped in the investigation doc and not repeated.

## Stage map (customer intent → continuity)

1. **INTENT / MODE / WORKSPACE** — `AskPaige.tsx:1373-1449` (`resolveChatIntent` :1379,
   `engineeringRequest` heuristic :1386-1389, workflow pre-gate :1426-1431); desktop send carries
   NO history (`useAsk.ts:320-331`), history rebuilt server-side; `ask_send` re-derives workspace
   from the chat record, not the client (`ask.rs:3712-3713`); explicit-edit bind :3667-3682.
2. **CAPABILITY DISCOVERY** — `production_probes` :1016-1025; `probe_gateways` :1039-1161
   (sovereign catalog `ids.retain(qualified_sovereign)` :1090-1095); `build_catalog` :335-390
   with tools from `cfg.sovereign_tool_models()` (:359); `ask_status` surface :2799-2897
   (honest `SavedUnchecked` rows); intent classifier :5895-5939 + `private_discussion` :5943 +
   `intent_gated_tools` :5965.
3. **INSTRUCTION ASSEMBLY (identity seam)** — canonical: `identity.rs:458-485`
   `identity_foundational()` (`PERSONA_CONDENSED` :400; `<4608` budget asserted ONLY in test
   :640), `identity_extended()` :489-617, `persona_full()` :417-419 (`PAIGE-VOICE.md` +
   `PAIGE-ORIGINS.md` consumers). Per-route divergence:

   | Route / path | Identity actually sent | file:line |
   |---|---|---|
   | Normal tool turn (any gateway) | foundational **or** full `identity_section()` + mode policy + PODDD if work-context | ask.rs:5993-6019 (:6001-6009) |
   | Sovereign named-source review | foundational + narrow read/build policy | ask.rs:8873-8900 |
   | **Untrusted Go chat** | `persona_layers()` + ONE line "You are PAIGE…" — **no canonical block at all** | ask.rs:5360-5368 |
   | Trusted Go work | falls through to normal assembly → **extended identity incl. local absolute paths** to a third party (`identity.rs:240` custody path injected via :544) | ask.rs:8912-8923 |
   | **Sovereign ENGINEERING session** | ad-hoc "You are PAIGE, the engineering agent." — **not the canonical seam** | ask.rs:735, :7319-7321 |
   | **Private Build round-1** | inference prompt carries **no identity** | ask.rs:7604-7606 |
   | Native chat-only | `persona_full()` + foundational — **only** route with named family facts (privacy-consistent, test-asserted :6083-6104) | ask.rs:7107-7114 |
   | Text-only (non-native) | foundational + "Text conversation only…" | ask.rs:8925-8926 |
   | Team handoff / specialist / greeting | no local persona (team.rs:504-510) / base + profile line (:7683-7691) / canned, no model (:5103-5115) | — |

4. **MODEL SELECTION** — `select_ask_model` :3404-3548 (`effective_pin` :415-422,
   `external_pin_denied` :407-413, Go scope refusal :3419-3440, sovereign-protected branch
   :3441-3535: hours :3442, loopback-only :3455, `catalog.retain(project_model)` :3467,
   history re-seal → `HISTORY_BLOCKED` :3402; `select_text_route` Auto-never-external :3550-3586;
   Visual QA free-route-only :3540-3546). Hours hard 10:00–21:45 America/New_York, local window
   may only narrow (:455-469). `gateway.rs` `select_model` :301-358, `auto_select` :432-547
   (sovereign-first :453, Go opt-in :448).
5. **CONTINUITY ACROSS SELECTION** — `scoped_history` replays only same-model uniquely-recorded
   turns (:3124-3305, :3282-3289) else `HISTORY_BLOCKED`; tool lanes replay
   `begin_checked_turn` history regardless of prior route (`chats.rs:760-858`, :833-844);
   Go history-as-cache (MS-9) :3423-3429 — `go_stored_text` returns cache only while every prior
   turn's `go_connection_tag` (:5316-5323) matches the current key; **silently empty** after
   re-seal (:3429 `unwrap_or_default`).
6. **INFERENCE** — `stream_chat` :1531-1660 (Go re-binds mid-flight; sovereign endpoint recheck
   EVERY round :1612-1624; context-fit guard :1600-1609; `plan_history` compaction :1588-1598);
   `build_chat_body` per-route deltas :1403-1457 (Go `max_tokens=4096`, owner-asserted reasoning
   only, local thinking disabled :1439-1440); **any Go round > 0 → `GO_INCOMPLETE`** (:7552,
   const :5310, also on cutoff retry :7838); cutoff recovery ≤ 2 retries re-validating
   grant/workspace/worktree each time (:7809-7877); printed tool-markup rejected :7781-7789.
7. **TOOL DISPATCH** — per-call arg/shape validation :8160-8237; `InFlight` recorded before any
   effect (:8314-8317) with duplicate-effect keys (:8300-8313); repeated tool-call IDs rejected
   (`continuation.rs:106-125`); `dispatch_tool` proposal → native confirm → **re-verify
   binding/preview/worktree AFTER approval** (:2518-2560) → `broker_apply`; provider-tool writes
   need Build + native confirm (:5143-5193), post-send failure = `outcome:"unverified"` receipt,
   never a silent error; `require_grant` re-checks scope + folder identity
   (`broker.rs:356-375`); `REVIEW_CHANGED` state guard (`chats.rs:100-115`).
8. **VERIFICATION** — write readback recomputes `after_sha` after atomic replace →
   `committed_verified` / `committed_unverified` (`broker.rs:1418-1463`); uncertain outcomes
   **never settle the checkpoint** (:8494-8496, :8516) and end with the honest summary
   (:8585-8587); everything tool-related is receipted (:8561); `observed_cargo_passes` strict
   libtest parsing (:657-689) used for private-Build final (:8599-8627, `outcome_accepted:false`
   :8623); external `run_command` "verification" is exit-code-only — exit code grants success of
   the CALL, never acceptance (comment :656); doc-artifact rebuild+hash reconcile in
   `reconcile_checkpoint` (:4570-4606); visual/research hash rechecks; `answer_copy`
   sovereign-only + const-qualified + sha-bound (`workflows.rs:313-334`).
9. **WORK CONTINUITY** — checkpoint shape `continuation.rs:57-104`, persisted with the store;
   restart-surviving proof `RestartTest.boot != process_boot()` (:33-54) consumed by
   `ask_resume` (:4183-4192, :4260-4278) + `verify_restart_edit` (:4522-4528);
   `ask_resume` :4168-4374 — sovereign-engineering resume requires ENGINEERING-shaped checkpoint,
   hours open, link up (:4194-4208); Native only on its baseline model (:4210-4218);
   OpenRouter-Free retry only for the exact failed first-round OmniRoute case
   (`chats.rs:118-138`); owner-consented route transition `validate_resume_transition`
   (:4148-4165: never Go, tools required, zero-cost only) + native confirm + human-actor
   `route_transition` receipt preserving turn/messages/receipts (:4303-4327); a paused
   checkpoint BLOCKS ordinary sends (:3451-3453, side-turns only :800-811);
   **Go work stall**: a trusted-Go Build that used a tools round cannot resume on Go
   (:7552 + :4155-4157) — it must transition to another qualified route.

## (A) Sovereign-vs-external divergences beyond the known tool-strip

1. **Identity tier differs per route**: untrusted Go = two sentences, no canonical block, no
   build stamp; sovereign ENGINEERING = hardcoded non-canonical identity; private Build round-1 =
   no identity; native = the only route with `persona_full`. The canonical seam exists and works
   on the main lanes (RC5/RC8 injections acknowledged at :730-734, :6084-6086) — but **three work
   lanes bypass it**, violating "identity belongs to PAIGE, not the route."
2. **Extended identity with local absolute paths** (custody path example `identity.rs:240`,
   injected via :544) reaches **trusted Go work lanes**; condensed-for-external is enforced only
   on the untrusted chat lane. The `<4608` budget test covers `identity_foundational` only.
3. **Three connector-write policies, one surface**: sovereign = allowlist+Build
   (:2153-2172); external non-Go = offered unconditionally (:2171), enforced per-call only
   (:5157-5176); trusted Go = read-only cap (:7230-7237).
4. **History continuity asymmetry**: text lanes refuse cross-model replay (strictest and
   honest — `HISTORY_BLOCKED`); external tool lanes replay across prior routes freely; Go cache
   silently empties on key re-seal (:3429).
5. **Privilege asymmetry**: rounds/retries (Go: neither); Visual QA bound to OpenRouter Free;
   answer-copy/Word rebuild sovereign-qualified only — structurally second-class external outputs.
6. **Three resume contracts for one paused task** (sovereign hours-bound; native baseline-model;
   Go impossible → must transition).

## (B) Duplicate eligibility computations — 13 sites

1. `gateway.rs:428` `is_sovereign_qualified` — **const** `SOVEREIGN_CHAT` (:415)
2. `gateway.rs:423` `qualified_sovereign` — **config roster** (comment :421-422 declares config
   the runtime authority) — conflicts with #1
3. `secrets.rs:634` `sovereign_roster` — bridge (config, falls back to const)
4. `secrets.rs:597` `sovereign_tool_models` → `build_catalog` tools (:359)
5. `ask.rs:643` `project_model` — const[0] again (3rd encoding; used :3467, :4439-4443)
6. `ask.rs:5306` `project_qualified` — composite (#5 ∨ #7) ∧ tools
7. `ask.rs:5231/5239` `route_trusted[_for_work]` — config list **OR sealed key present** (:5234)
   — conflicts with its own "Revoke this any time" confirm text (:2192)
8. `ask.rs:996` `check_sovereign_send` — const-based, guards EVERY sovereign send (:1623)
9. `ask.rs:793` `engineering_offer` — 4th "qualified for engineering" encoding (:1620)
10. `gateway.rs:371` `free_only_route` — cost eligibility, reused by resume (:4161)
11. `ask.rs:2164` `provider_tool_offered` — declared single-source (:2157) yet route-retains
    pre-filter again (:7230/:7244)
12. `broker.rs status_of` does **not** call `scope::effective_access` — a **revoked root keeps
    advertising read/write:true** in `broker_status` (consumed by UI + ask_send :3907, :7261)
    until `require_grant` (:364) fails at dispatch
13. UI re-derivations (`AskPaige.tsx:2384`, :2378-2381; `ModelsConnections.tsx:637-646`) —
    panels can **disagree** about the same Go trust flag (config list vs key-presence)

**Critical consequence**: a model can pass roster-based discovery (#2/#4) yet be blocked by
const-based capability sites (#1/#5/#8/#9) — precisely the divergence PAIGE lived today:
binding + grant present, capability absent. Single-source-ifying these is directive §4's core.

## (C) UI promises the runtime refuses (7)

1. Resume button live outside sovereign hours / with broken link (`ResumeStatus` has no window
   field, `chats.rs:426-437`; refusal at `ask.rs:4202-4205`).
2. Go "Project work" toggle displays config state while trust derives from key-presence —
   panel can read OFF while runtime trusts (confirms the #7 conflict is user-visible).
3. Files/Terminal tabs always advertised regardless of scope mode (Observe blocks content,
   not the affordance: `workspaceNavigation.tsx:7`, `AskPaige.tsx:3442-3444`, :3491-3517).
4. Build mode never disabled for tool-incapable pins; flipping modes auto-clears the sovereign
   preflight error (:2426) — control promises what only sovereign can do.
5. Slash commands listed for unconnected providers (actionable runtime errors :4692, :4746 —
   advertised before checkable).
6. Workflow start pre-gate ≠ runtime gate; sovereign unlock may demote to read-only review or
   refuse with BUILD_EXAMPLE **after** the UI accepted (:3803-3807, :3447-3448, :7269).
7. Reverse case (UI narrower than runtime): resume route filter excludes Magnitude although
   `validate_resume_transition` + `free_only_route` would allow it with no extra consent
   (:3074-3075 vs :4161, :4303).

## Could not confirm

- Hosted/cloud instruction assembly (PAIGE Cloud, `src/adapter/web.ts:111-157`) — not this repo.
- Whether `saved.pending` non-empty with `blocked:null` can dead-end the resume card (timing).
- Any budget test for Go work-lane payloads — none exists.
- The UI control behind `cfg.selection=="manual"` (`manual_pin`) — not located.

## Post-trace live discovery (20:38Z): silent 12,000-byte read truncation — source-anchored

Observed while PAIGE scoped-read this very document: the `read_file` grant delivered a slice that
ended mid-sentence while reporting the true size — she detected it from metadata/content
disagreement. Code confirms the mechanism: the tool schema caps `max_bytes` at
**12,000** (ask.rs:5660) so even an explicit larger request is impossible; read paths enforce
the same 12,000 ceiling (:923, :7599; `MAX_WINDOW_BYTES` :1892; `MAX_MESSAGE_CHARS=24_000` :58).
There is **no continuation/offset parameter** and no truncation marker in the delivered slice.
Consequences: (a) agents silently receive partial evidence on any file > 12 KB — summaries of
large docs are *unknowingly* incomplete (her 12,109-byte doc lost its final two bullets);
(b) Phase B requirement: delivered-content boundaries become explicit receipt fields
(`delivered_bytes/total_bytes/truncated_at`), and the tool result should carry a visible
`[truncated at N of M]` marker the model can see; (c) her read remains valid evidence for
99.1% of the document, and the missing tail was pasted and is committed.
Evidence: `custody\ZONES\RC13\LIVE-LIFECYCLE-READ.json`.
