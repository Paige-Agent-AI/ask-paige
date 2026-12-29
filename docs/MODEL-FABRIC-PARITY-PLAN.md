# Model Fabric Parity — Proposed Corrections (for owner approval)
Baseline: directive (`paige-live/MODEL-FABRIC-PARITY-DIRECTIVE.md`), benchmark
(`docs/MODEL-FABRIC-BENCHMARK.md`), live evidence (`custody\ZONES\RC13\`), tickets
ANT-193/194/195. **Nothing here is implemented or authorized yet.** Sequenced so each step is
independently testable and reversible; all preserve: sovereign-only Auto, per-edit native
approval, locality, receipts, owner-executed promotion, PAIGE's assignments.

## Phase A — capability truth (fixes ANT-194's root cause)

**A1. Tri-state capability with provenance on `ModelCandidate.tools`** (gateway.rs)
`bool` → enum `{ Assumed, Declared{source}, Probed{at, fixture, verified} }`, mirroring the
existing `sovereign_reasoning_verified` doctrine. Invariant, enforced in code + tests: the
advertise path may present a capability only at Probed/Declared strength appropriate to the
work class (BUILD needs Probed). *Pattern: LiteLLM tri-state flags; OpenCode fail-closed catalog.*

**A2. Sovereign tool-call probe at connect** (ask.rs `ask_connect_sovereign`, already probes
`reasoning_content`)
Extend the existing qualification fixture with OpenClaw's two-step chained file task executed
through PAIGE's own broker tools; store `sovereign_tools_verified` + date per model id. No roster
entry serves Build/needs_tools without it. *This replaces the current chain where an implicit
boolean + a hidden message grammar decide PAIGE's own engineering capability.*

**A3. Kill implicit `tools: true` in every catalog** (ask.rs `build_catalog`, :314/:356)
Reuse the machinery already proven in `verified_free_router_context` (`supported_parameters ⊇
{tools, tool_choice}`) for Go and OpenRouter catalogs too. Unknown model ⇒ usable for
conversation, **not selectable** for tool-required work until probed — never silently trusted,
never silently stripped. *Pattern: Continue's 11-issue allowlist pile-up is the cautionary tale.*

## Phase B — advertise == dispatch (kills the bug class)

**B1. One per-round tool snapshot** (ask.rs turn loop + broker dispatch)
The array placed in the request body and the dispatcher's acceptance set become the same
snapshot object (OpenCode `Tool.snapshot(policy)` pattern). Non-advertised call ⇒ named error
receipt ("tool X was not available on this turn"), never a silent drop. `tool_choice` set only
when the model's tool_choice support is Probed.

**B2. Separate the two gates that are currently fused** (the actual defect)
- User-authorization gate (`needs_tools`/intent class): legitimate — a plain conversation
  shouldn't get ambient write tools. Keep, but it may only *select a route or stop with a named
  message* — it must never be the mechanism that silently converts an engineering turn into
  chat-only.
- Model-capability gate (A1/A2): decides *which qualified route* can serve the turn. Mismatch ⇒
  re-select among qualified+healthy routes, or refuse honestly with the reason in the rationale
  (Cursor's `tools_unsupported` hard-stop, adapted: announced, receipted, never transparent).

**B3. Make the existing transparency tools live** (fixes ANT-195 §1)
`chat_only_retained` gates on a flag every chat-only path clears — gate it on the **route**
instead, so `capabilities_status` / `discover_projects` / `attach_project` exist exactly when
PAIGE is chat-only and she can say so *with a tool receipt* and offer the real remedy (bind
project / re-route). *This is the directive's §5 "limitation + remedy" standard, enforced by the
harness, not by prompt manners.*

## Phase C — customer experience (directive §5)

**C1. Pre-send capability glance** — model chip popover composed from enforcement data only:
route, tools Probed/Declared/none, bound root + grant state, reasoning/vision flags, last-turn
receipt summary. *Never model self-report.*

**C2. Binding-state coherence** (fixes ANT-195 §2/§3)
Chip and Projects screen derive from one status source; "granted globally, not bound to this
chat" becomes visible; the palette's disconnect control is renamed distinct from the unbound
label; binding changes require intent, not a stray click.

**C3. Mid-conversation model switch** — switching keeps conversation, receipts, unfinished Work
binding; re-probes tool compatibility per switch and shows the honest notice (OpenClaw's
`↪️ Model Fallback` pattern; ChatGPT's orthogonality: persona above model — PAIGE's persona seam
already routes `identity_foundational()` on every path, extend, don't rebuild).

## Phase D — regression net (never regress silently)

- Gateway tests: no roster entry reaches any tool-required path without Probed/Declared
  provenance; negative dispatch test (`gamma-mini tools:false` on the harness gateway must
  produce the named error receipt, not a silent chat-only).
- Every retain in the cascade gains a truth-table unit test mirroring
  `MODEL-FABRIC-PARITY-BASELINE.md` rows.
- Cross-provider qualification suite (§6): run the matrix journeys on SOV/GO/OR against the
  packaged app, receipts as evidence, non-author review per standard. Wire into existing
  `test:journey:uia` + live scripts — no new test technology.

## Deliberately NOT proposed (conflicts with fixed constraints)

- Silent fallback chains across providers (only opt-in, receipted, announced).
- Auto-grant / session-wide write approval (owner security property; at most a read-only TTL
  grant, only if the owner ever elects it).
- Prompt pseudo-tools as a default path (parse-false "calls" would undercut approval confidence;
  refuse/re-route instead).
- Remote catalogs as capability authority (local registry rules; fetched data informs, never
  mutates endpoints, unknowns fail closed).

## Cost & risk

All phases reuse existing structures (fingerprint provenance already exists for reasoning;
`verified_free_router_context` already implements the param-gating pattern; the transparency
tools are already written — just unreachable). Rust-only changes in gateway/ask/broker + a
React chip popover; no new subsystem, no spend, no infrastructure. Highest-risk item is B2
(touches the security-adjacent retain cascade) — mitigated by D's truth-table tests + independent
review before any promotion, and it ships first in the test lane, behind the existing
zone protections.
