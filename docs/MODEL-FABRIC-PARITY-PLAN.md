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
**First-party confirmation (2026-12-29, PAIGE's own words after reading the investigation):**
*"I did not offer the enabling path: I never once said 'bind this project to this chat in Build
mode and I can do it' — because I cannot verify this chat's mode or chip state from inside it."*
The transparency gap is not theoretical; the model reported it as her own behavioral limitation.
Evidence: `custody\ZONES\RC13\` chat store (three scoped reads 19:52–20:12Z, all disk-verified:
INSTRUCTIONS.md 1681B, DIRECTIVE 5577B + hash head, INVESTIGATION 8643B + full hash head/tail).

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

## Phase E — identity & authority parity (from the §3 lifecycle trace, `MODEL-FABRIC-LIFECYCLE.md`)

**E1. Route-invariant identity.** Three work lanes bypass the canonical
`identity_foundational()` seam: sovereign ENGINEERING uses an ad-hoc string (ask.rs:735),
private-Build round-1 sends **no identity** (:7604-7606), untrusted Go chat gets two sentences
(:5360-5368). One PAIGE across routes (§2) requires every turn — any route, any lane — to carry
the canonical persona block; native-only `persona_full` stays (privacy-consistent).

**E2. External payload locality.** `identity_extended()` embeds local absolute paths
(e.g. the custody register, identity.rs:240) and reaches **trusted Go work lanes** via the
:8918 fall-through. External routes must receive the condensed, path-free identity; add a
per-route payload budget/provenance test (the current `<4608` test covers only the condensed
block). Owner decision embedded here: is any local path acceptable in third-party payloads at
all? Proposed: none.

**E3. One eligibility authority.** 13 sites compute qualified/trusted/allowed (trace §B);
config roster (#2/#3/#4) claims runtime authority while four const-based gates (#1/#5/#8/#9)
actually decide — producing today's exact divergence (roster-qualified, const-blocked → silent
chat-only). Converge on one registry read by every gate; consts become seed defaults only.

**E4. Revocation must show.** `broker_status` caches grant read/write without rechecking
`scope::effective_access` (broker.rs:481-498 vs :356-375) — a revoked root keeps advertising
**Active** in the UI until a dispatch fails. Derive status from the same authority the
dispatcher enforces.

**E5. Go "Project work" revocability conflict — needs owner decision.** `route_trusted`
returns true from sealed-key presence alone (ask.rs:5234) even when the config list is cleared,
contradicting the native confirm's "Revoke this any time" promise (:2192) and visibly
disagreeing across two panels (§B#7/#13). Options: (a) config list authoritative (revoke
truly revokes) — recommended; (b) keep key-presence trust and correct the copy. Either is a
semantic change to Go work authorization; not unilateral.

**E6. UI honesty pass.** Gate Resume on live hours/link state; one trust source for both
panels; disable Build affordance for routes that can't serve it; filter slash-commands/workflow
cards by runtime-gate equivalence (trace §C 1-7). Each is display-only, derived from
enforcement data — never a second authority.

## Source-boundary contract with the Codex capabilities assignment (Owner adoption 2026-12-29)

Codex develops PAIGE's operational capabilities/tools (engineering tools, terminal/process,
git/worktrees, research, debugging, security, QA/visual/browser, knowledge/memory/skills,
specialists, persistent Work). Division as observed and agreed in ANT-194:

| Surface | Owner | Notes |
|---|---|---|
| Model Fabric eligibility registry, retain cascade, send/round/dispatch gates, read-completeness receipts, promotion tooling | **OpenCode** (this branch) | Codex: "leave those changes with OpenCode" - confirmed |
| `list_files` pagination, literal content search, discovery correctness | **Codex** | Their fix MUST register its read-only tools via rule 1 |
| Live app, model services, deployment controls | untouched by both | Owner-authorized promotion unchanged |

Integration rules (both sides):
1. **New read-only tools are added to `sovereign_read_surface_allows` (ask.rs) in the SAME
   change that introduces them** - otherwise the bound-lane retain silently strips them and the
   advertise==dispatch layer refuses their own calls. Single registration point; no second
   capability list.
2. New write-shaped tools belong ONLY to the engineering-session lane (`engineering_tool`);
   every execution keeps the native per-edit confirmation + receipt invariant.
3. Merges into `opencode/combined60-rc3` land in dependency order, full suite green; any edit
   to the eligibility/cascade layers must update the parity truth-table tests in the same commit.
4. No simultaneous writes to the same surfaces: ask.rs cascade regions (:7490-7600, :1600-1660),
   gateway.rs registry, broker.rs grant/status are OpenCode-owned until explicit handback;
   Codex tool implementations live in their modules plus tool-schema additions.

## Independent verification record (parity implementation)

| Round | Verdict | Key finding | Resolution |
|---|---|---|---|
| 1 (`f43a1da..ce753c8`) | NEEDS-CHANGES | B1: new lane unsendable (send/round/dispatch still one-read_file+const); B2: clear-then-retain = dead; H1 delegate leak; H2 stale resume flag; H3 transient-as-revoked; H4 prompt lies | all closed `e4eac9d` |
| 2 (`e4eac9d`) | STILL NEEDS-CHANGES | **the fix repeated the class**: awareness array retained but unsendable → ordinary sovereign text hard-fails (N1); provenance branch broke private-Build empty-array invariant (N2); non-project turns advertise undispatchable reads (N3) | single `SovereignLane` model, all three layers consume one decision `eb95abc` |
| 3 (`eb95abc`) | **SAFE TO STAGE** (independent cargo re-run 349/349 ×2) | N1/N2/N3/B2 CLOSED; caller-audit refuted smuggling; only LOW-1 (retry prompt coherence) + LOW-2 (send predicate duplicates name-sets, benign-unreachable) + L3 seam (units can't run run_turn) | LOW-1 fixed `e3df1b9`; LOW-2 accepted as design debt with rationale |

**Standing lesson recorded**: a fix at one layer of a multi-layer gate system is not a fix. The lane model (one decision, three consumers, cross-layer tests) is the structural remedy, and the L3 pass must keep testing the assembled turn end-to-end, never the predicate alone.

## L3 behavioural qualification scenarios (run on the RC14 test-lane + live mainline after promotion)

These are the reviewer's item-7 integration cases — the unit tier cannot reach them:
1. **Plain sovereign text turn** (non-conversation-class, unqualified/no pin): answers normally AND can execute `capabilities_status` with a receipt (N1 regression guard).
2. **Mid-conversation bound read**: `what did we change? show me the diff` (project=true, history present) → ReadSurface lane → `git_diff`/`read_file` execute; a `Read src/x.ts` prose-without-prefix still reads.
3. **Private Build card completes rounds 0–3** (read→propose→write+native approval→test) with the empty-array invariant intact (N2 guard).
4. **Resumed non-engineering checkpoint** answers text-only, no over-advertised tools (N3 guard).
5. **Advertise==dispatch**: on every lane, a model call for a non-advertised tool yields a named `refused` receipt, never silent execution or silent drop.
6. **Awareness honesty**: on an awareness turn, the model can name its four tools and its limits, and `attach_project` yields a native confirmation, not a silent grant.
7. **PAIGE's own demonstration (owner item 3/4, closes ANT-194 only when done by HER)**: bound `desktop-recovery`, plain-language request → she reads, then writes `paige-live/` file → native per-edit approval → applied with readback receipt + commit, all through her sovereign intelligence.

## L3 window scenarios added from the expanded standard + round-6 (2026-12-29 late)

8. Ordinary-language project-bound discovery on the PROMOTED artifact (owner-recorded RC13
   regression: Full-access label, bound project, "no tools executed" on 27B): plain request ->
   native list/search/complete-read turns with receipts; UI label must match effective grant,
   exact mode, per-turn advertised set; original session state preserved, isolated test profile.
9. Card-less automatic Build: legitimate authorized Build request WITHOUT workflow card or
   grammar; activation from structural facts only; native approvals unchanged; Plan capabilities
   inherited, not reset.
10. Matched Plan/Build on ONE saved real chat (grader run against REAL receipts, not fixtures);
    same-chat switch/reopen keeps mode, scope, history order-complete.
11. Specialist-bearing chat Build send (round-6 M-1 invariant change): selected outcome-lead
    path starts Build; verify handoff refusal of private_build, per-call settle, coverage-bound
    certification, no self-delegation, child history truthful; multi-actor completed-child
    remains UNQUALIFIED until this passes.
12. Customer-visible progress two-layer check (owner observation): first confirm dispatch
    actually runs (layer 1); then event propagation/render/persistence incl. reopen preservation
    and model/mode changes (layer 2); state vocabulary from receipt statuses; no synthetic
    activity; neutral preparing-status for conversation-only turns.
13. J-176 five-dimension 0/0/0 investigation and J-177 recovery sequence

14. Strict saved-journey mode (savedProjectEvidence) run against ONE REAL reopened multi-message chat in the window (round-7 LOW: exact per-turn 2-message shape may legitimately reject real chats - availability check before the checker is trusted as a gate).
15. Independent answer_sha256 replay verification (field inert until a consumer checks it) + confirmation of no duplicate activity indicators after the ask-tool-result publish-move.

RC16 credit rules (independent disposition, binding on ALL scenarios above while RC16 is the
live mainline): (C2) 'complete read'/'inspected' may be credited ONLY from a contiguous
offset-0-to-total_bytes receipt union under one consistent sha256; a single offset>0 window,
any gap, or flag-only evidence records that journey element PARTIAL (tail-registered), never
PASS - this governs scenarios 3, 7, 8, 10 and any ANT-194-closure attempt on RC16. (C3) plan
receipts and PAIGE's customer-visible narrative must not assert full-file inspection where a
non-zero-offset window satisfied registration; the native approval dialog's live-before diff
remains the owner's decision authority. (C5) after RC17 go-live, re-exercise one live 70KB
from-zero chain end-to-end; only then retire C2. No RC16-era demonstration may be recorded as
'continuous coverage' - the capability is not in that artifact. (see
    paige-live/LIVE-JOURNEYS-174-175.md - owner dispositions quoted there verbatim).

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
