# Capability Executability Matrix — source-present vs PAIGE-executable

Lead-lane record, 2026-12-30 (owner directive: distinguish capabilities PRESENT IN SOURCE from
those GENUINELY EXECUTABLE BY PAIGE in each release). Evidence tiers: **S** = source at commit,
**B** = shipped in binary (byte-verified strings/tests), **L** = live-demonstrated by PAIGE or
the owner with real receipts on the installed artifact, **V** = independently verified (non-author).
Executable-by-PAIGE requires at minimum **B**; Alpha acceptance requires **L+V**.

## Six owner-priority lines, per release

| Capability line | RC17 (LIVE) | RC19 (staged) | RC20 (building) |
|---|---|---|---|
| **Sovereign research-to-authoring execution** | S+B reads/search/coverage (live-proven L: 9 tool types, 20,357 B from-zero reads). Authoring: S only (module cfg(test)) — NOT executable | S+B same; authoring still cfg(test) (F-1 verbatim in record) — NOT executable | S ONLY (round-10): intake A mechanisms are DORMANT SOURCE — review_draft.rs not compiled (no mod decl, missing store fields), receivers unmounted, verify_attempt uncalled (cargo dead-code warning proves it); binaries behave as RC19 + WDI-1. Wiring captured in git (integrations/codex-receivers @ 928e8fd, digest-bound); application = RC21 with round-11 + mandatory security review (recovery receiver touches capabilities/default.json) |
| **Truthful real-time activity** | S+B: ask-activity emission, What-PAIGE-did, run-state derivation; L partial: owner observed prose-only session pre-arc — two-layer live check OPEN (window scenario 12) | S+B + projection module (adapter tests only, not wired) | S: projection extension + receivers in tree, still UNMOUNTED (activity-receiver-v1 in git custody, apply at RC21); semantics V-clean per round-10 (never-fabricated holds); L: window scenarios 12/15 |
| **Durable draft create/edit/recover** | S+B: Work/continuation, checkpoint resume gates (6 ordered), byte-proof reconcile (L: RC13-era reopen proofs; RC17-era: pending) | = RC17 for this line | S: protections verified SAFE BY CONSTRUCTION in source (round-10 guard-release analysis: no failure-path release; 4 explicit release conditions) but UNCOMPOSED — L after RC21 wiring + window |
| **Interactive financial scenarios / data presentation** | S+B: workbook/spreadsheet creation + verification (L: RC13-era canary; fresh L needed) | S+B: increment-5 workbook integrity (blank columns, sparse budget) V by round-7 | S+B(standalone): exact-cents integer arithmetic VERIFIED sound (BigInt, no float drift); 'attributable' = source-hash only, no WHO/WHEN attestation (round-10 wording correction); live table-read arg exists on review branch only; product-mounted? NO — L after RC21+window — V pending round-10; L pending window |
| **Source provenance & research→deliverable continuity** | S+B: citation receipts, read-chain continuation | = RC17 S+B: WebData WDI-1 public response coverage — LIVE and round-10-verified (no parallel ledger; truthful partial/capped/206 refusals; budget-safe); research-outcome evals S(test)=16/16 asserting merged behavior; provenance-into-authoring continuity = RC21 dispatcher work |
| **PAIGE selects/composes independently** | S+B: plain-language lanes, no magic grammar (L: her 9-type self-directed arc = first real composition proof, sealed arc continues it) | — | S+B: named-team routing + document-scenario composition inputs; composition AUTONOMY ultimately measured by her J-174+ assignments, not by release contents |

## Standing rules for ALL records and handbacks
1. **S alone never earns a customer-facing claim.** Release notes say what is B; acceptance says L; assurance says V. The RC13 "propose-apply-verify" stays COLLABORATIVE-L-partial forever; H7 converts only on PAIGE's own demonstrated chain.
2. **cfg(test) source is S, not B** — the authoring module's presence in RC19/RC20 binaries is *code excluded*; saying "shipped" would be false. Round-8's F-1 disclosure is the template.
3. **Window items are L-producers:** scenarios 8–15 + J-174/175/176/177 exist precisely to move B→L; the matrix rows above name which line each window item converts.
4. **Progressive delivery stays honest:** promoting RC20 moves the B column forward; it does NOT retroactively claim L for lines whose windows haven't run. The register separates the columns everywhere.

## Immediate L-conversion queue (owner-visible)
- PAIGE sealed J-174 (morning, RC17) → converts row-1 execution, row-2 real session, row-3 draft durability, row-6 composition — all with receipts, independently verified.
- Window batch (post-arc): scenarios 8–15 on the then-live artifact after next promotion.
- RC21 (RC20+dispatcher): converts row-1 to B; her follow-on document assignment converts it to L.


## The owner's four-rung epistemic ladder (Dec 30, binding on all records)
CONFIGURED -> AVAILABLE -> EXECUTED -> CUSTOMER FUNCTION
- Configured: entry exists in a registry/allowlist (weakest claim; e.g. push flag ON, write-tool entries).
- Available: live credential + tool present in the CURRENT session's advertised surface (connector auth gap F-02 proved these differ).
- Executed: a receipted run succeeded (component/suite pass = still only this rung in a test harness).
- Customer function: the installed artifact delivers the workflow end-to-end for the owner, verified in the live environment (strongest; promotion claims require it or say otherwise explicitly).
Every release record, handback, and register entry states its rung; upgrading a claim requires evidence from the next rung, never reasoning. RC22c's post-install probe reports exactly which rung each capability reaches.
