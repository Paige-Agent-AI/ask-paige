# Three-Way Engineering Ownership Boundaries
## OpenCode (lead) · Codex (operational capabilities) · Web & Data Intelligence (ANT-196)

Adopted 2026-12-30 under owner directive establishing the Web & Data Intelligence lane.
ONE integration branch (`opencode/combined60-rc3`), ONE capability registry, ONE release
process (stage -> independent round-review -> owner promotion). Complementary function,
no duplication; every increment qualifies through the same fail-closed gates.

## Source baselines
| Lane | Baseline | Working ref |
|---|---|---|
| OpenCode lead | current RC19 line | combined58-branch @ a466d80+ (dispatch, broker, lane model, releases, live UI events, qualification) |
| Codex | RC18 intake tip | opencode/codex-operational-authoring-1230 (operational capabilities, professional workflows, generative interface/authoring adapter) |
| Web & Data Intelligence | **webdata/baseline-1230 @ a466d80** | worktree C:\Users\tonig\paige\work\webdata-196 (information-resource discovery, authoritative data acquisition, research infrastructure, information organization, complementary research workflows) |

## Module ownership (files, not vibes)
**OpenCode retains:** ask.rs dispatch/result-selection + lane model + eligibility predicates,
broker.rs + broker/ (grants, coverage, proposals), scope/secrets (revocation authority),
chats/continuation persistence semantics, promotion tooling + custody, live activity/UI/event
files (TurnActivity.tsx, useAsk, ask-activity emission), all release qualification.

**Codex owns (existing assignment):** operational capability modules they built
(broker/discovery.rs adapter evolution, outputs/authoring.rs adapter with the DISPATCHER
contract binding their adapter signatures), terminal/workbook/document tools, specialist
handoff tooling, capacity-observation, eval/journey scripts under their handback thread,
matched-mode graders. NOT live dispatch sites - those route through the dispatcher-integration
contract (docs/DISPATCHER-INTEGRATION-CONTRACT.md).

**Web & Data Intelligence owns (new lane):** web_search.rs evolution (authoritative-source
acquisition, citation provenance, source-catalog quality), knowledge/memory organization
interfaces, MCP/connector information capabilities (list/search/get semantics for research
sources - NOT credential handling), research-infrastructure scripts, information-organization
workflows, and their own eval/tooling under a NEW handback thread on ANT-196. Baseline
precedence: their web_search.rs work transfers from the CURRENT code state at a466d80; Codex's
increment-3 web_search hunks are already in this base, so no re-write-back collision.

## Seam rules (all lanes)
1. **Register/dispatch seam:** any new capability surface (tool, command, provider) registers
   through `sovereign_read_surface_allows`/`awareness_tool`/`dispatch_tool` arms and passes the
   tripwire v3 test in the SAME change. No advertised capability without an executed handler.
2. **Identity seam:** grants, revocations, eligibility, and receipts derive from the shared
   registry + broker - no lane may build parallel authorization state (documented bypass
   classes from the lifecycle trace stay closed).
3. **Evidence seam:** every claim carries receipts (hash, offset/delivered/total, outcome);
   never-silent; truthful completeness; independent non-author verification before credit.
4. **File collision rule:** cross-lane edits to another owner's modules require a written
   handback note + owner-lane ACK BEFORE merging; the RC15/R6/R8 semantic-seam pattern
   (clean merge, broken composition) is checked by the receiving lane's round review.
5. **Interface map for ANT-196 specifically:** research results flow INTO Work via existing
   workbench_plan.record_read semantics (OpenCode-owned); knowledge/memory persistence uses
   chats/continuation stores (OpenCode-owned semantics, WebData may extend content schemas
   additively); MCP connectors authenticate via provider_oauth (OpenCode-owned; WebData may
   add data-side tools only through the registry seam).

## Duplication guard (answered up front)
Codex's discovery/search work (broker/discovery.rs) is PROJECT-SCOPED operational discovery
(files inside bound roots). WebData's scope is EXTERNAL information (web, authoritative
sources, organization across sources). The boundary: inside-the-granted-root = Codex/OpenCode
machinery; outside-the-root networked acquisition = WebData, and it must not duplicate the
coverage chain - it consumes read receipts, never re-implements evidence bookkeeping.
Shared code (web_search.rs) transfers ownership cleanly at a466d80 - no fork.

## Qualification cadence
WebData increments land as branches -> single-branch merge by the lead -> build lane ->
round-N independent review (new reviewer sessions, standing lessons) -> staged RC/WD-numbered
artifacts -> owner promotion. **Progressive delivery: never hold a qualified increment for
program completeness** (same rule RC16/RC17/RC18 proved).
