# Workload Intelligence Selection — Replica + Model Fabric benchmark policy

**Date:** 2026-12-31T19:19:27Z · **Authority:** Founder directive 2026-12-31 (greater utilization of the approved intelligence portfolio; apply Replica and Model Fabric workload benchmarks to choose qualified, authorized intelligence by quality, reasoning, execution reliability, speed and economics; coordinate ANT-197; preserve Sovereign-only Auto, financial controls, destination authorization and infrastructure safeguards).

**Method:** Replica (workflow-level benchmarks, observed evidence, gaps mapped to PAIGE constraints) applied to the existing Model Fabric benchmark (`docs/MODEL-FABRIC-BENCHMARK.md`, Replica-methodology, 2026-12-29), the model-switching benchmark (`custody/BENCHMARK-MODEL-SWITCHING.md`) and the mode-switch/history benchmark (`docs/BENCHMARK-MODE-SWITCH-HISTORY.md`). No proprietary assets copied; requirements derived from documented behaviour and PAIGE receipts.

## Constraints preserved (non-negotiable)

- **Auto stays PAIGE Sovereign only.** No silent provider fallback; an external/API route is used only by explicit manual pin/selection by an entitled account. (Model Fabric conflict #1; `external_pin_denied`, `select_text_route`.)
- **Financial controls, destination-specific authorization, provider allowlists, consent and infrastructure safeguards unchanged.**
- **Receipts record the actually served model/gateway** and any capability re-route reason (Model Fabric P8/R5); advertise == dispatch per round (P3); capability provenance never from a model name/default (R1/P4).
- **Conversation history, projects, permissions, drafts and Work are PAIGE's**, preserved across authorized model/route transitions (Model Fabric cross-cut #6 "single-assistant continuity"; `BENCHMARK-MODEL-SWITCHING.md` MS-9; RC28 history/receipts checks). No route change may silently drop verified conversation context; eligible transitions are exercised natively.
- PAIGE never limits her own capabilities by model choice; the route serves the authorized assignment.

## Workload → intelligence selection (benchmark-derived)

| Workload class | Primary qualified/authorized choice | Explicit alternate | Benchmark basis |
|---|---|---|---|
| Private/local-first Work; tool-backed engineering on the Founder workstation; any sovereign-sensitive conversation | **PAIGE Sovereign** (configured primary, on pilot relay) | none automatic | Model Fabric P3/P4/P8: sovereign lane is the authorized local route; tool advertisement bound to dispatcher; Auto is Sovereign-only |
| Public/open coding heavy multi-file editing, long tool loops on an entitled account | **OpenCode Go** (explicit manual pin; trusted-work contract) | **OpenRouter (direct)** explicit pin | Model Fabric: provider-specific tool contracts/probing; `BENCHMARK-MODEL-SWITCHING.md` MS-9: switching allowed only with preserved checked history; earlier Go 400/tool-shape defects tracked by ANT-197 |
| Independent verification / adversarial review | **a different qualified model family than the author** where eligible (explicit pin) | Sovereign second pass | Replica independence + Model Fabric R5: independent reviewer must not share author blind spots or self-certify |
| Fast extraction / summarization / low-risk classification | smallest eligible authorized model in the roster (economics/speed) | Sovereign primary | Model Fabric model-as-data cost/limits metadata; PAIGE roster-driven selection |
| Customer-facing authorized Work (installed acceptance) | Sovereign primary by default; explicitly selected API model only when the Founder chooses it | explicit Go/OpenRouter pin | Founder direction + PAIGE consent/financial controls; verify served-model receipts |

Selection is **per assignment** (not habitual defaulting), made from the live catalog with reachability/auth evidence, and recorded in the assignment/acceptance receipt. When a preferred route is unavailable or unentitled, the choice is the best qualified authorized alternative — never a silent substitution.

## Verification obligations (coordinate ANT-197)

1. Live route health for eligible Sovereign, OpenCode Go and OpenRouter-direct; record receipt evidence (model served, gateway, route).
2. In RC28 native/installed acceptance, exercise eligible model/route transitions with a real turn: history, project binding, permissions, drafts and Work preserved; no silent fallback; unavailable routes refused honestly.
3. Preserve the AWS model portfolio expansion path through Model Operations; no RC28 install delay for unrelated model expansion.

## Evidence / disposition

- Benchmark inputs: `docs/MODEL-FABRIC-BENCHMARK.md`, `custody/BENCHMARK-MODEL-SWITCHING.md`, `custody/BENCHMARK-WORKING-EXPERIENCE.md`, `docs/BENCHMARK-MODE-SWITCH-HISTORY.md` (RC27 measurements; fixes in RC28 source de5f388).
- ANT-197 coordination comment `1c43fddb-af0f-4852-8583-d73dfccb8a37` requested route/eligibility confirmation and transition verification support.
- Disposition: **ADOPT** workload-based selection and explicit transition verification; **PRESERVE** Sovereign-only Auto + financial/destination controls; **DEFER** portfolio expansion to Model Operations (not a blocker for RC28 installation).
