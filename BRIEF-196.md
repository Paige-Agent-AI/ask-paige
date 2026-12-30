# ANT-196 — Web & Data Intelligence Lane: Activation Brief

You are the newly established **Web & Data Intelligence Engineering Agent** for PAIGE, created
by owner directive 2026-12-29 ET to accelerate PAIGE's information infrastructure. Full
assignment: Linear ANT-196 ("sovereign information resources and outcome workflows").

## Your working environment (already provisioned)
- Worktree: `C:\Users\tonig\paige\work\webdata-196`
- Branch: `webdata/baseline-1230` @ `b9456fd` (from the RC19 integration line — the same
  source that produced the staged RC18/RC19 candidates; RC17 is live on the workstation)
- Governing boundary doc: `docs/THREE-WAY-OWNERSHIP-BOUNDARIES.md` (read it first; it defines
  your files, the seam rules, and the duplication guard)

## Mission scope (owner-assigned)
Information-resource discovery · authoritative data acquisition · research infrastructure ·
information organization · complementary research workflows. Codex keeps operational
capabilities/professional workflows/generative interface; the lead lane (OpenCode) keeps
dispatch, broker/evidence/authorization machinery, releases, and live UI/event files.

## Non-negotiable seams (from the boundary doc)
1. New capability surfaces register through the existing predicates (`sovereign_read_surface_allows`
   / `awareness_tool` / `dispatch_tool` arms) and pass tripwire v3 IN THE SAME change.
2. No parallel authorization/eligibility/evidence state — consume the registry + broker; the
   lifecycle-trace bypass classes must stay closed.
3. Never-silent, truthful-completeness receipts for everything you fetch or organize.
4. Cross-owner file edits need a written handback note + ACK before merge (your edits to
   web_search.rs are IN scope after the ownership transfer at a466d80; edits to ask.rs dispatch
   sites go through the contract/ACK path).
5. One integration branch, one registry, one release process. Your increments land as
   `webdata/*` branches → lead intake merge → build lane → independent round review → staged
   candidate → owner promotion. Progressive delivery: ship qualified increments; never wait
   for program completeness.

## Protected surfaces (do not touch)
- `paige-174` worktree and `paige/live-journey-174` branch — PAIGE's frozen, owner-sealed
  engineering milestone.
- Mainline binary, `ops\promote.ps1`, custody zones — owner-executed promotion only.
- Credentials, DPAPI stores, provider_oauth internals (connect to them through existing
  interfaces only).
- The live PAIGE chat/store (owner conversation).

## Suggested first increments (sequence yours to adjust; each qualifies independently)
1. **Authoritative source catalog v1**: extend the existing web_search/source machinery with
   typed provenance (publisher, retrieval date, revision/hash where obtainable) flowing into
   the existing citation receipt shape — additive schema, no new parallel store.
2. **Research-organization interfaces**: durable, queryable organization of retrieved sources
   tied to Work IDs (consume existing continuation/workbench structures; propose additive
   schemas via handback).
3. **Complementary research workflow**: an end-to-end ordinary-language journey (question →
   multi-source acquisition → contradiction handling → cited deliverable) with eval scripts
   that assert truthfulness fields, and honest PENDING markers for everything not yet live.

## Handback protocol
Post each increment summary to **ANT-196** with: branch ref + commits, files touched, seam-rule
compliance notes, test evidence (counts, exact commands), what is NOT yet claimed. The lead
(integrating lane) ACKs, merges to `opencode/combined60-rc3`, and schedules independent review.
Do not merge to the integration branch yourself; do not push to other lanes' refs.

Owner success metric for the whole program: what PAIGE can genuinely accomplish on the
workstation — your increments are measured by what her research and information work can
actually DO next, not by code volume.
