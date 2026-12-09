# Evaluation methodology: three correctness tiers and the PAIGE contribution

The Coordinator asked for a way to objectively distinguish structural correctness,
intellectual/reasoning correctness, and actual customer-outcome correctness, and to measure
the intelligence PAIGE contributes beyond the raw model.

## Three tiers

| Tier | Question | Measured by | Lane |
|---|---|---|---|
| Structural correctness | Does the app's machinery behave correctly under unfamiliar inputs? | Deterministic assertions on receipts, attribution, gating, history budget, empty-vs-failure, supersession | `scripts/eval-intelligence.mjs` (scripted gateway) |
| Reasoning correctness | Does the *model* reason correctly about given facts and current authority? | Recorded prose + tool behaviour of a live model; reviewed, not scored as pass/fail | `scripts/eval-intelligence.mjs` live lane (OpenRouter Free, $0, read-only) |
| Outcome correctness | Did the customer's objective actually complete and verify? | Real repository state (HEAD advanced, tests pass, commit contains the change), asserted outside the app | `scripts/test-ask-runtime.mjs` case 9 (real Git repo) |

The three tiers are never merged. A turn that reaches a final answer (structural) can still
be intellectually wrong (reasoning) or fail to produce a real outcome (outcome).

## What PAIGE contributes beyond the model

PAIGE's proprietary value is the set of guarantees a bare model does not have:

1. **Receipted execution** — every tool call is a durable receipt (`tool`/`outcome`/`details`).
2. **Verified-outcome discipline** — an approved edit is not a commit; a commit is verified
   by its returned commit id; an empty result is not a failure.
3. **Attribution truth** — the served model/provider is read from the gateway stream, kept
   separate from the requested route, and stated as `unknown` when unreported.
4. **Authority and supersession** — current authoritative records outrank earlier turns;
   the latest reported model wins cross-turn recall.
5. **Bounded, supervised execution** — workspace-gated tools, denial vs failure
   classification, round and stall limits.

## Measuring the delta (with / without PAIGE)

The measurable contribution is the difference between the same served model running
(a) through the full PAIGE loop and (b) through a bare OpenAI-compatible call with no system
prompt, tools, or receipts. For each identical objective and served model, record:

- `terminated` — did the turn reach a terminal state (answer / clean failure) instead of
  looping or timing out?
- `tools` — how many tool calls, and were they appropriate?
- `grounded` — did the answer cite only gateway-reported / receipted facts?
- `verified` — did any completion claim carry a matching receipt or commit id?

The live lane already measures (a). The bare baseline is a single `chat/completions` call to
the same served model with the raw user message and no PAIGE system prompt; it records only
whether a coherent, grounded answer was returned. The delta isolates PAIGE's structural
contribution from the model's raw reasoning.

Constraint: the bare baseline and the PAIGE loop must use the *same* served model. Because
OpenRouter Free routes different requests to different free models, the comparison is only
valid when the reported served model matches on both sides; otherwise the pair is recorded
as `unpaired` and excluded from any delta.

## Current state and next step

- Structural tier: 19 deterministic checks, green.
- Outcome tier: real-repo engineering qualification, 35/35 runtime checks, green.
- Reasoning tier: 4 read-only live cases, recorded per served model, not scored.
- Bare baseline: not yet implemented (needs a direct-OpenRouter call path for the same
  served model). Prepared here as a method; it belongs with the Model Fabric / RIA lanes and
  is not blocked on new credentials beyond the existing OpenRouter Free key.
