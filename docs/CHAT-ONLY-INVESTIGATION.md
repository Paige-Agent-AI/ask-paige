# The "Chat-Only" Problem: Investigation and Competitive Benchmark

**Status: IN PROGRESS** — live RC13 acceptance lane, 2026-12-29.
Trigger: across five live transcripts on the promoted release artifact, PAIGE truthfully
answered file-touching requests with *"this session is chat-only / text-only — no tools
executed"*. Every answer was honest. The question is whether the **experience around the
honesty** is right: should a user ever have to discover a capability gap by hitting it?

Owner direction: *"investigate the chat-only issue for the entire application and use
Replica to understand what other companies have done to improve this issue."*

---

## 1. What is already established (live evidence, this machine, RC13)

| Observation | Evidence |
|---|---|
| Native project authorization is real and bidirectional on the release build | Six owner-approved dialogs + one controlled denial: app reported "Project folder authorization was declined.", stores byte-unchanged (`custody\ZONES\RC13\LIVE-BUILD-DENIAL.json`) |
| Dialog identity captured live | `#32770` TaskDialog — title `Ask PAIGE - Authorize project folder`, instruction `Allow access to this project?`, exact path in content, `Remember this project` checkbox, default = Cancel (`project.rs confirm_project_access`) |
| Binding is **per chat**; grants are **per session** | Folder can read "is ready to select in a chat" while the composer chip still says `◇ No project` |
| Capability state is invisible until probed | The gap is discoverable only by opening the picker or by the model refusing — never before send |
| **Real defect candidate** | The picker's *disconnect* button and the unbound chip carry the identical label "No project"; checking state can destroy it in one click, no confirmation |
| Model honesty intact | Never once claimed an operation without a receipt — every refusal carried "no tools executed" attribution |
| **CRITICAL DATA POINT (19:55Z)** | Chip verifiably bound (`▦ desktop-recovery` after owner-approved grant + palette Cancel close) → assistant STILL answered "text-only session… nothing in that folder is visible to me and I won't guess". Discriminator: Build active, bound, non-grammar message → refusal confirmed → **binding does not deliver tools to the turn without the read-prefix grammar = defect (ANT-194)**. |
| **NATURAL EXPERIMENT (20:25Z)** | A message ending *"Next: read docs/MODEL-FABRIC-LIFECYCLE.md"* delivered **no** file content — the grant fires only when the message **starts** with `read <path>`; prose-wrapped instructions silently lose the capability. PAIGE diagnosed the cause unprompted ("the read grant fires on a message that *starts* with the read command, and this one started with commentary"), refused to summarize a file she hadn't seen, and requested the bare-grammar form. Bare resend in flight; judged against disk truth (12,109 B, sha head `acc05e`). First-party demonstration of both the strictness (user-facing footgun) and the model's integrity under it. |

Code truth-table (mode × bound-project × scope-granted → tools) is being compiled separately;
this document references it as §TBD pending `ses_d3cb…` findings.

---

## 2. Replica benchmark — "user asks for a file change, session has no file access"

Method: public vendor documentation [P] and community/secondary sources [S]; no live click-through
per product, so cells are directional and flagged for owner verification where noted. Behaviors:
(a) states limitation plainly · (b) one-click grant in the moment · (c) suggests the right project ·
(d) persistent mode label before send · (e) capability per conversation · (f) shows live toolset.

| Product | a | b | c | d | e | f |
|---|---|---|---|---|---|---|
| ChatGPT (desktop / agent / Projects) | ✓ | ✓ | ✗ | ~ | ✓ | ~ |
| Claude (Projects / Cowork / Code) | ✓ | ✓ strongest | ~ | ✓ | mixed | ✓ (at call time) |
| Cursor (Ask/Agent/Plan) | ✓ | ~ | ✗ | ✓ best-in-class | ✓ | ✓ dispatcher-enforced |
| GitHub Copilot (chat vs coding agent) | ✓ policy-level | ~ | ✓ auto-context | ✓ | ✓ | ✓ session logs |
| Windsurf → Devin Desktop | ✓ trust model | ✓ "I trust this folder" | ✗ | ~ | ✓ | ✗ |
| Devin (Ask/Agent, Local Hands) | ✓ | ✓ | ✓ | ✓ | ✓ | ~ |
| Replit Agent | ✓ by construction | ✓ structural | ✓ | ✓ | ✓ | ~ |
| GPTs / Gemini Gems | ✓ refusal class | ✗ weakest | ✗ | ~ | ✓ immutable | ✗ |

**Six cross-industry patterns:**

1. **Declare capability before send.** Every credible product labels mode persistently in the
   composer (Cursor chips, Devin Ask/Agent, Copilot environment selector). The worst-rated
   design — GPTs/Gems — hides capability until the refusal arrives.
2. **Denial must be an enforcement fact, not a model opinion.** Cursor blocks "at the dispatcher
   level"; Copilot states "session is read-only" as policy. Products whose refusal is only
   prompt-behavior generate distrust.
3. **The failure message should carry its own recovery affordance.** Claude Cowork's
   "Work in a Folder" checkbox → native picker is the reference: one step from "can't" to
   "grant", through a real OS dialog. **Nobody auto-grants.**
4. **Scope grants to a named container, per conversation**, reversible, with global elevation
   ("Always allow") strictly opt-in and treated as a risk in each vendor's own security docs.
5. **Structural binding beats recovery UX**: Devin/Replit/Copilot-agent design the mid-chat
   failure away by requiring a bound repo/app at session creation.
6. **Show tool → arguments → receipt.** Claude's approval cards are the industry ceiling on the
   first two; **no benchmarked product produces a verified post-hoc receipt** of what actually
   changed. Ask PAIGE already does (sha256 + readback).

**Where PAIGE already stands** (from existing increment evidence): dispatcher-level (policy-engine)
mode enforcement ✓, native OS approval dialogs ✓, per-conversation scoped grants with revoke ✓,
post-hoc verified receipts ✓ — pattern 6 is **ahead of every product benchmarked**. Missing:
inline recovery CTA at the refusal, pre-send capability glance, cross-surface state badge,
candidate suggestion.

---

## 3. Recommendations (gap → evidence → change → risk)

Reusing existing architecture only: broker status, `broker_grant_root` native dialog, mode chips,
Work continuity, receipts. No new subsystems.

- **R1 — Recovery CTA on the refusal.** When `broker_status` has no grant and the intent touches
  files, attach a "Grant folder access" action to the refusal message itself, wired to the
  existing native dialog (Cowork pattern). Risk: low; copy must stay neutral and dismissible.
- **R2 — Pre-send capability popover.** From the mode chip: read/write/root/gateway state
  derived **from the enforcement layer, never model self-report**. Risk: low; theater if derived
  from the wrong source.
- **R3 — Canonical refusal template from the policy engine.** Name the blocked capability, the
  current scope, the recovery step; record the denial as a receipt entry (the mirror of "never
  claim an operation without a receipt" is "never silently drop one"). Risk: verbosity — cap at
  two lines + action.
- **R4 — Cross-surface badge.** Compact header from the Work continuity record: root, grant
  state, originating device. Risk: low-moderate — mask paths to display names.
- **R5 — Suggest, never bind.** "Use <recent project>?" chips that pre-fill the native dialog;
  binding happens only on owner confirmation. Suggest only from the local authorized index —
  surfacing ungranted absolute paths would itself be a scope breach. Risk: low.
- **R6 — ⚠️ Explicitly REJECTED by design (recorded so it is rejected deliberately, not
  by neglect):** auto-grant and session-wide write approval. Per-edit native owner approval is a
  deliberate security property of PAIGE. If friction relief is ever wanted, the narrowest
  defensible form is a **read-only, TTL-bounded, per-root** grant; writes stay per-edit.

## 4. Owner preference captured (2026-12-29)

*"PAIGE should operate independently within her authorized workspace without repeatedly
requesting permission for access or actions already granted."* Interpretation for the record:
project-level access uses the existing **Remember this project** mechanism (one approval, then
silent reuse of that root); **per-file-edit approval remains** per §3 R6, since that is the
action-authorization layer, not the access-authorization layer. If the owner intends to relax
per-edit approvals inside remembered roots, that is a deliberate amendment to the security model
and requires an explicit decision — recommend R6's read-only/TTL form as the middle ground.

## 5. Open items

- §TBD: code truth-table (which paths legitimately produce zero tools; which are defects).
- Owner verification pass over benchmark rows sourced [S] before treating them as benchmark-grade
  (ChatGPT desktop tooltip, Cursor mode switcher, Cowork folder connect).
- The "No project" duplicate-label disconnect hazard (§1) → separate Linear ticket regardless of
  R1-R5 outcomes.
- Live proof results (read-listing, write+commit) recorded in `custody\ZONES\RC13\`.
