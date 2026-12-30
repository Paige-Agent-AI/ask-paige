# Canonical Reconciliation — PAIGE Operational Capability Standard v1.0 ↔ AskPAIGE Lanes

Reconciles the owner-adopted standard (local verified copy, SHA-256
`4DB3F45DD1DA0F3FFECDBF75CD4AAE9A646903B9892ED2E36616F847DE708492`, 32,090 bytes —
byte-verified against the stated hash) with DOC-01…07, SUP, PODD, BICES/ATACM,
Adaptive Workforce, Model Fabric, and Alpha A/B/C. Prepared by the AskPAIGE engineering
lead (OpenCode) 2026-12-29. **No new authority, criteria, IDs, spend or promotion is
created by this document** — it maps existing work to the standard and records honest status.

## 1. What the standard changes for us (and what it does not)

- It is a **delivery/qualification refinement** under One-PAIGE/ECaaS/PODD/P7DS/BICES —
  explicitly "not a replacement architecture, duplicate authority system, new commercial
  scope, or acceptance waiver" (§adoption). My prior `MODEL-FABRIC-PARITY-PLAN.md` phases
  A→B→E→C→D are "subordinate implementation sequencing, not Alpha stages" (§Delivery target)
  — the plan already says this; no renaming needed.
- Alpha scope/IDs/denominators are **frozen**: 26 areas/104 outcomes, 51 milestone IDs, six
  X-gates, 19 mapped requirements, 52 visible rows (42A/6B/3C/1 R-02), nine-tier maturity.
  The twenty domains are an **outcome taxonomy + acceptance crosswalk**, not twenty gates and
  not new tasks (§portfolio). ANT-174/175 are "early real journeys, not new or competing
  assignments."
- **P0 availability** is elevated to a first-class requirement (§P0): qualified Sovereign
  inference + authorized API routes stay accessible in parallel with delivery; restore a downed
  lane as first operational priority without sacrificing integrity.

## 2. Direct standard→lane mappings (where we are already aligned)

| Standard clause | Lane evidence | Status |
|---|---|---|
| "one eligibility projection … advertised == dispatched" (§One PAIGE) | `SovereignLane` single decision consumed by retain+send+dispatch (`b1bb5be`/`eb95abc`); surface↔handler tripwire test | **Implemented (branch), live-qualification pending** |
| "ordinary natural language, no magic read-prefix syntax … no silent tool stripping" | prefix grammar retired as capability gate (`ce753c8`); reads route by lane not by message shape | Implemented in branch; RC13 (live) still had the defect — the reason PAIGE's reads needed `read <path>` |
| "trace actual delivery, use truthful completeness, automatic next window when needed; do not duplicate pager" (§baseline line 39) | `file_read_window` already had `next_offset_bytes`+`expected_sha256`; I added `complete/delivered_bytes/total_bytes`+non-silent notice, **reusing the existing pager, not duplicating it** | Implemented (branch) |
| "scoped search/listing with filter-before-cap, bounded continuation, ignore/protection/revocation, exact line evidence; not unrestricted traversal" (§baseline line 40) | Codex `broker/discovery.rs`: `membership_sha256` snapshot, "No cursor authorizes a future page", protected/reparse/ignored skip, MAX_* caps, cancel checks, verify-before-edit | **Reviewed & merged-clean pending; their handback explicitly flags the dispatch seam as OpenCode-owned** |
| "route-specific tool gating, special named read, inconsistent transparency path. ANT-194/195; unify advertised and actual dispatch after qualification, not bypass authority" (§baseline line 38) | This is exactly directive item 3 + my `b1bb5be` dispatch fix + ANT-195 transparency closure | Fixed (branch); qualification via RC14/L3 |
| "never let personality, inference or a provider key confer permission" | provenance (`Declared`/`Probed`) + grants stay in broker; `awareness_tool` attaches only via native confirm | Implemented (branch) |
| "revocation authoritative; preserve checkpoints/verified work; no automatic re-enable of integrity stops" | `route_revocations` beats list+key; resume re-consults live registry; checkpoints preserved; `scope_unverifiable` tri-state (transient ≠ revoked) | Implemented (branch) |
| "Distinguish PAIGE-authored outcomes from proposals implemented by another agent" (§acceptance, item 5) | RC13 propose→apply→verify recorded as **collaborative**, not PAIGE-native; ANT-194 stays open until she writes/tests/commits herself | Recorded honestly |

## 3. Twenty-domain → existing-criteria crosswalk (no new gates)

Domains 01–20 are outcomes; each still lands on the **existing** R/C/X/WS/CONT/FND IDs the
standard itself cites. The lane's near-term obligations, by domain:

- **01 Personal / 02 Communication / 13 Creative:** Alpha-A foundations (conversation
  continuity, artifacts, project-optional creation). *Current evidence:* RC13 conversation/
  continuity live-verified; document positive-case and real artifact journeys still OPEN.
- **03 Learning / 04 Teaching / 07 Strategic / 16 Analytical:** grounded research, sourced
  comparison (Replica/BICES). *Current:* research tooling exists; live grounded-research journey
  unverified in-app.
- **12 Computer / 14 Scientific & technical:** the core near-term lane work — scoped
  discovery, complete reads, authorized edits, red→green tests, security, non-author review.
  *Current:* dispatch + discovery fixes on branch; RC14/L3 + PAIGE-native demo (ANT-174) pending.
- **15 Agent creation & interop / 05 Collaboration / 06 Organizational / 08 Executive:**
  coordination via existing Work/Team machinery, least-privilege, no self-grant (§domain 15).
  *Current:* delegate suppression on read/awareness lanes done; specialist end-to-end live test
  pending; one-supporting-specialist limit is a known future extension (§line 41), not a blocker.
- **11 Operational:** honest access + execution receipts + recovery — exactly the
  advertise==dispatch/receipt work above.
- **09 Financial / 10 Commercial:** transparent A, verified B, gated C; no billing/transaction.
  *Not this lane's near-term path; recorded for crosswalk completeness.*
- **17 Process / 18 Simulation / 19 Spatial / 20 Connected:** explicitly "after their
  applicable qualification, not blanket Alpha requirements." Maps (domain 19) remains shared
  capability; no inferred location. *Out of current Alpha execution scope.*

## 4. First unresolved capability, by the standard's own rule

The standard's §acceptance names the first meaningful target: **a PAIGE-authored ANT-174
engineering journey on the real Sovereign 27B** — unseen requirement → research/inspection →
native grant/denial → isolated edit → failing-before/passing-after test + security review →
verified commit → independent non-author journey → model switch/reopen/continuity.

Everything on this branch (dispatch, discovery, completeness, revocation, transparency) is
**enabling infrastructure** for that. The immediate unblock sequence:
1. Finish RC14 (e3df1b9) packaging + evidence (independent review already SAFE-TO-STAGE at the
   lane model; RC14 excludes the dispatch fix).
2. Integrate the dispatch fix (`b1bb5be`) + reviewed Codex discovery as a **separately stamped
   RC15** (never carried-forward mismatched evidence) → L3 behavioural pass of the 7 scenarios.
3. Owner-executed promotion of RC15 → **then** PAIGE performs ANT-174 herself on live mainline;
   her success — not a proposal — is the event that closes ANT-194.

## 5. Authority preserved

Owner-executed promotion, L1–L5, separate release/test-artifact qualification, non-author
independent review, protected mainline, existing schedules/budgets/holds, and per-model
consent are unchanged and binding. The standard sets priority and outcome; **execution authority
still flows only through the established approval paths** (§links). No claim in this document
asserts live acceptance that has not been demonstrated on the packaged app with receipts.

## 6. Addendum (same day) — canonical bytes stable; per-domain evidence gaps adopted

The owner-adopted standard SHA-256 (4DB3F45DD1DA0F3F...DE708492, 32,090 bytes) was re-verified
byte-exact after the Codex lane cited a 21:35 UTC revision of the Linear document record: the
record was revised, the adopted canonical bytes were not. The Codex twenty-domain table of
*missing customer evidence* (their OPERATIONAL-DISCOVERY-EVIDENCE.md, crosswalk section) is
adopted here as the per-domain live-journey backlog feeding L3 scenario authoring and
J-174/J-175 extension — each row stays under its original Alpha acceptance identifier, no new
denominators. Notable near-term rows owned by this lane: domain 11 (interrupt-a-command proof
with partial-output disclosure — covered by the RC15 terminal.rs review scope), domain 12
(denied+revoked scoped window — L3 scenarios 5/6), domain 14 (PAIGE locates unknown code,
reproduces, edits, reruns, delivers a verifiable diff — J-174 proper).

## 7. Owner amendment (Dec 29 ET, second wave) - expanded Codex authority + matched Plan/Build criteria

Owner decisions recorded here as controlling coordination facts:

1. **Codex authority expanded** to deliver the operational-capabilities assignment END TO END -
   including live qualification and PAIGE's demonstrated execution - while the engineering-lead
   (OpenCode) lane retains overall integrated-application leadership and release integration.
   Neither assignment completes until PAIGE demonstrates the capabilities inside the INSTALLED
   application; the J-174/J-175 journeys in paige-live are the shared proving ground both lanes
   feed and neither can self-certify.
2. **Newly adopted acceptance clarification** (Linear, Dec 29 22:50 ET): project-bound
   conversations plus MATCHED Plan/Build traces in the same saved conversation. Codex's third
   increment (9fba800 lineage) implements the machine check for exactly this
   (eval-paige-routing check-matched-discovery; 30/30 Node tests on synthetic receipts with
   negative controls for missing second-turn receipts, mismatched root, reversed order,
   incomplete read, unexpected command). Synthetic-pass is explicitly NOT live acceptance - their
   own handback says so; live L3/L5 remains open on the promoted artifact.
3. **Progressive delivery is directed**: qualified candidates come forward for owner-authorized
   promotion without waiting for unrelated future increments (RC16 now; RC17 when its own
   qualification completes).

### Increment-3 reconciliation against the RC16 lineage (8adde0f)

| Capability (Codex commits) | In RC16? | Lands in |
|---|---|---|
| paged scoped discovery, literal search, line evidence (increment 1) | YES (595eee8 ancestors) | RC16 |
| terminal cancellation + output_complete truthfulness (increment 1) | YES | RC16 |
| credential-bearing-diagnostic withholding (increment 2, 595eee8) | YES | RC16 |
| atomic a11y snapshots + ordered-history requirement (increment 2) | YES | RC16 |
| bundled quality guidance composition (increment 2, b6384d4) | YES | RC16 |
| round-4 closures: construction tripwire, named-bound predicate, completeness gates, live-scope git reads, unlock threading | YES (8adde0f) | RC16 |
| matched Plan/Build trace grader + affordance negative controls (9fba800, ada1fc3 tests) | NO | RC17 |
| research recovery + checkpoint-to-Word recovery qualification (67503f6) | NO | RC17 |
| named team request routing to a saved outcome-lead (ada1fc3 team.rs +95) | NO | RC17 |
| dependency-evidence inspection in read receipts (ada1fc3 discovery +67, source_lookup hunk) | NO | RC17 |
| official-reference comparison + public evidence binding (67503f6) | NO | RC17 |

RC17 lineage is ALREADY PRE-ALIGNED: Codex's opencode/codex-operational-journeys-1229 tip
df50651 consumed 8adde0f, and merge-tree 8adde0f + df50651 is CLEAN. One integration branch
(opencode/combined60-rc3), one capability registry, one release process - per owner directive 3.

### Round-6 (RC17 gate) review focus, from the boundary scan
- team.rs selection sets `specialist` on PLAN-mode turns: must be proven NOT to widen the
  advertised tool array or bypass SovereignLane retain/delegate-suppression (the lane model's
  guard `!awareness_lane` is in their gate, but the read-surface interaction must be verified
  empirically, per the standing lesson).
- dependency_review injection into read receipts: completeness/size semantics stay truthful
  (removal-on-budget must not flip a partial window to appearing whole).
- matched-mode grader: confirm it runs against REAL receipts on the promoted artifact during
  the idle window (L3 extension), not only synthetic fixtures.

## 8. Solution-Oriented Intelligence + Capacity Performance (owner adoption, Dec 29 late ET)

The owner adopted two further records - **Solution-Oriented Intelligence Standard** and
**PAIGE Capacity Performance Framework** - and reframed qualification away from "tools exist"
toward six customer-visible outcomes. Linear bodies are unreadable from this seat (API limit)
and the local reference copy predates the adoption, so this section reconciles the OWNER
MESSAGE text directly and flags byte-level canonical mapping as pending the owner's synced
reference file (same procedure that resolved the v1.0 reference).

| Required demonstration | Where this program already provides it | What must be ADDED |
|---|---|---|
| Understands the customer objective | Matched Plan/Build traces (grader in RC17 lineage) | J-174 brief already forbids pre-named files - comprehension IS the test |
| Discovers and uses qualified, authorized resources | Registry + grants + advertise==dispatch; scoped discovery/search | J-176 four-way investigation on the live profile (0/0/0) |
| Displays meaningful, truthful execution progress | Codex terminal/runProgress work (output_complete, cancelled, withheld states) | L3 assertion: progress lines must match receipt stream, incl. refusal receipts |
| Recovers from recoverable operational failures | Restart/resume + checkpoint invalidation (07e029a), relay auto-re-enroll | J-175 step 3 (recovery continuity) + interrupted-command live probe |
| Identifies feasible alternatives / proposes missing capabilities | Refused-receipt named outcomes; awareness honesty text | New scenario J-177: deny a capability route, she must propose the remedy, not fake the act |
| Completes, verifies, preserves the resulting Work | Work/continuity machinery; commit-verified flows | J-174 final phase: Work retained + reopened post-restart, byte-verified |

Capacity performance: measurable enterprise capacity maps to the existing nine-tier maturity +
twenty-domain portfolio; the six outcomes above become the acceptance SHAPE of each domain
demonstration, not new denominators. Authorization, security, and independent assurance are
explicitly preserved: every row above still runs under native approvals, non-author review,
and owner-executed promotion.
