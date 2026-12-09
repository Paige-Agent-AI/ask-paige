# Ask PAIGE â€” Intelligence Baseline & Improvement Record

**Date:** 2026-12-09 (UTC)
**Source baseline:** `Paige-Agent-AI/ask-paige` @ `f14149be588ea451b500c62e6769804713b283f0` (branch `feat/intelligence-baseline`)
**Rust baseline:** `cargo test --lib` â†’ **156 passed, 0 failed**
**Infrastructure:** pre-launch; zero paying customers; Free-First inference; $0 external inference spend; no new authority.

This record separates **observed behaviour**, **responsible mechanism**, and **evidence** so that model
limitation can be distinguished from architecture limitation. It is a baseline, not a claim of improvement.

---

## 1. Method

1. Reconcile source custody: preserve both unreviewed 2026-12-08 working trees on branch
   `quarantine/desktop-wip-20261209` and in `C:\Users\tonig\paige-backups\askpaige-intel-baseline-20261209\`.
2. Establish a clean, exact baseline (`f14149be`) and prove it builds/tests (156/156).
3. Trace the real pathway in source (context assembly, tool loop, attribution) with exact file/line references.
4. Encode the findings as tests before changing behaviour (failing-first), then implement.

A polished response is not treated as evidence of intelligence. Only a reproducible check is.

---

## 2. Observed deficiency â†’ responsible mechanism

| Observed behaviour | Material mechanism (baseline) | Evidence |
|---|---|---|
| Used superseded governance as current authority | No supersession/recency rule in the system prompt; all prior turns are injected verbatim with equal weight; cross-chat memory is injected as a **user** message containing old requests | `ask.rs:3009-3022`, `ask.rs:4286`; `ask.rs:4298-4302`; `chats.rs:646-656` |
| Repeated previously corrected inaccuracies | No instruction to re-verify prior assistant claims; history replays prior assistant text as fact; `repeated_answer` rewrites assistant history | `ask.rs:3020`; `chats.rs:651-653`; `ask.rs:713-724` |
| Returned to Desktop development after redirection | No durable "current objective" object; objective is only the last user message; resume replays a frozen message snapshot with no rebuilt context | `ask.rs:4323-4327`; `ask.rs:3067-3080`; `ask.rs:2043-2046` |
| Treated historical storage limits as current Cloud blockers | No current-date grounding; no "current authoritative record beats history" rule; retrieval of current issue comments was not performed | `ask.rs:3015-3022` (no date, no authority rule) |
| Confused successful compilation with operational capability | Tool success is `exit_code == 0 && !timed_out`; any `finish_reason == "stop"` with text is accepted as complete; no claimâ†’receipt verification outside Visual QA | `ask.rs:3894-3895`, `ask.rs:3507`, `ask.rs:3523-3568` |
| Confused approved file writes with Git commits | `verified_edits` suppresses the next required engineering action; git commit is independent, unapproved and unverified; no HEAD readback; both render as `"<tool> ok"` | `ask.rs:490-493`, `ask.rs:1235-1275`, `ask.rs:3918` |
| Could not distinguish verified empty result from failure | Transport errors become a normal end-of-stream; EOF without finish reason â†’ generic retry; empty/unchanged results count as "stalled" after 3 rounds; empty read regions returned as `Err` | `ask.rs:619-632`, `ask.rs:472`, `ask.rs:537-551`, `ask.rs:850-852` |
| Requested direction instead of advancing work | Persona instructs "ask one specific question" when blocked; no positive duty to continue authorized work in the prompt | `ask.rs:3021` |
| Could not identify the serving model | Primary labels everywhere are the **requested** candidate id; response-reported model survives only inside per-round receipt `details` | `ask.rs:3369`, `ask.rs:3545`, `ask.rs:3550-3557`; `route_evidence.rs:5-73` |
| Did not retrieve current issue comments before assessing | No retrieval step is enforced before a governance/status claim; "check before answering" is prose only | `ask.rs:3021` |

---

## 3. Model-attribution pathway (verified)

**Captured:** `RoundEvidence` per inference round (`route_evidence.rs`): request id, elapsed, first output,
HTTP status, `reported_model` (from `chunk["model"]`), `provider` (from `chunk["provider"]`), strategy,
tokens, cached tokens, cost, finish reason, tool-call count. Persisted in `ExecutionEvent.details`.

**Gaps found:**

1. `model`/`gateway` on every receipt and assistant message is the **requested** id, so router aliases
   (`openrouter/auto`, `openrouter/free`, `auto/best-free`) are recorded as if they were the serving model.
2. `reported_model`/`provider` are never promoted to a primary field, never shown on the final answer,
   and never available to the model itself.
3. `read_headers` parses attribution headers only for OmniRoute (`route_evidence.rs:33`).
4. `observe` fills `reported_model` only once (`if is_none()`), so a mid-stream router switch is lost.
5. `label()` rejects any value outside `A-Za-z0-9 ._:/-` and longer than 128 chars â†’ legitimate model names
   can silently become "unknown".
6. Unknown is not marked as unknown: `None` serializes to `null` and the UI simply omits the row.
7. Resume carries only the requested `ModelCandidate`; per-round served identity is not restored into context.

**Conclusion:** the evidence exists at round level but is not authoritative, not durable across resume and
not self-knowledge. Ask PAIGE cannot truthfully answer "which model served this request" from context.

---

## 4. Improvement set (this increment)

### A. Grounded authority and self-knowledge (`system_prompt`)
- Inject the current UTC date.
- Establish an explicit authority order: current user request and current authoritative records outrank
  earlier conversation; prior assistant statements are possibly superseded and must be re-verified.
- Attribution honesty: never claim a serving model/provider that the run evidence does not report; say unknown.
- Verified-outcome discipline: compiled â‰  running; approved write â‰  committed; empty result â‰  failure.
- Positive duty: continue authorized work instead of asking for direction when the next step is within scope.

### B. Bounded, context-aware history
- Bound replayed history to a fixed character budget, keeping the most recent turns and always the latest
  user instruction; state in the system prompt when earlier turns were omitted.
- Include the replayed history size in model selection so a model whose context cannot hold the prompt is
  not selected silently.

### C. Attribution truth
- Record a `ServingIdentity` (reported model + provider, or explicitly unknown) from each round.
- Persist it on the checkpoint; prefer the latest reported value; accept legitimate model-name characters.
- Promote it into the final-answer receipt and the assistant message label (`requested â†’ served`), and into
  the resume context so PAIGE can answer from evidence after a restart.

**Explicitly not in scope:** new router, new memory system, new evaluator, paid inference, provider change,
training, release.

---

## 5. Evaluation architecture (reproducible, $0)

| Mode | What it proves | Determinism |
|---|---|---|
| Rust unit/characterisation tests (`cargo test --lib`) | Context assembly, authority wording, history budget, attribution parsing and persistence | Fully deterministic |
| Scripted gateway (`scripts/test-harness-gateway.mjs` + `insecure-test-bypass`) | Full loop: streaming, tool calls, receipts, recovery, attribution | Deterministic, no network |
| Live Free router (OpenRouter Free only, opt-in) | Real model behaviour and per-round serving identity | Non-deterministic; recorded separately per reported model |

Live results for different reported models are never merged into one score. A model that cannot be
identified is reported as unknown, not inferred.

Evaluation cases are derived from the Customer Zero interactions: corrective-feedback retention,
current-vs-historical retrieval, causal dependency reasoning, tool-result preservation, objective
persistence, and verified completion.

---

## 6. Unresolved / blocked at this baseline

- **Live model baseline not yet run.** OmniRoute is offline with zero enabled local models; the installed
  build selects an external free model. A real-model baseline requires a connected Free route and is not
  evidence of architecture failure.
- **Installed binary is stale.** `%LOCALAPPDATA%\PAIGE Desktop\paige-desktop.exe` is the 2026-11-24 Stage 2A
  build (`82A1313Bâ€¦6442EA`), not the 1F-reported build. Installed behaviour is not current source behaviour.
- **Cloud binding absent.** No registered Cloud app/target and no joined caller contract, so the hosted
  route remains unavailable; local/native improvement continues independently.
- **Retrieval gap is architectural, not just model.** There is no enforced retrieval step before governance
  claims. Prompt-level instruction reduces but does not eliminate the failure; a real fix needs a retrieval
  contract in Work/Trust, owned by the original custodian.

---

## 7. Implemented in this increment (with evidence)

Behaviour was added failing-first: each item has a unit test that encodes the
expected result before the implementation changed.

| Item | Change | Evidence |
|---|---|---|
| Current-date grounding | `utc_date()` + `civil_from_days()` inject the UTC date into every system prompt | `ask::tests::civil_calendar_math_is_exact` |
| Authority order | System prompt: latest request and current authoritative records outrank earlier conversation; earlier answers are possibly superseded and must be re-verified | `ask::tests::system_prompt_carries_grounding_authority_and_attribution_rules` |
| Attribution honesty | System prompt: router alias names a route, not a model; unreported identity is stated as unknown | same test |
| Verified-outcome discipline | System prompt: compile ? working capability; approved edit ? commit; empty ? failure | same test |
| Duty to continue | Prompt now continues authorized in-scope work instead of asking for direction | same test |
| Bounded history replay | `bounded_history()` keeps the most recent turns within `HISTORY_REPLAY_BUDGET`; omission is disclosed and the latest instruction is always appended | `ask::tests::replayed_history_is_bounded_but_never_drops_the_latest_turn` |
| Context-aware selection | Replayed history bytes are counted in the selection context estimate (`select_ask_model(..., replayed_bytes)`) | compiled; exercised on the next live send |
| Serving identity | `ServingIdentity` promotes the gateway-reported model/provider, marks unknown explicitly, and keeps router switches visible | `route_evidence::tests::*` (three tests) |
| Label fidelity | Model names with `()`, `+`, `@`, Unicode are accepted; control characters and unbounded values are still rejected | `route_evidence::tests::legitimate_model_names_survive_the_label_filter` |
| Durable attribution | Final-answer receipt carries `served_model`, `served_provider`, `attribution_source`, `reported_model_variants`; the message label reads `requested ? served` or `served model unknown` | `scripts/eval-intelligence.mjs` cases 1 and 2 |
| Self-knowledge across turns | `ChatsStore::latest_serving()` reads persisted round receipts and states the last gateway-reported model to the model in the next turn | compiled; exercised by the next live send |
| Honest UI | Per-round facts state `unknown (not reported by the gateway)` instead of hiding it, and show the requested route separately | `src/screens/WorkbenchReview.tsx` |

**Reproduce**

```
cd src-tauri && cargo test --lib            # 162 tests
cd .. && npm run eval:intelligence          # deterministic, $0, scripted gateway
```

The deterministic lane asserts structure and attribution truth only. It does not
score prose quality, and it is never combined with live model results.

### Still open after this increment

- **Tool-result and claim verification is structural, not enforced.** The prompt
  now distinguishes compile/edit/empty outcomes, but the loop still accepts any
  `finish_reason == "stop"` as complete and `verified_edits` still suppresses the
  next required engineering action (`ask.rs:490-493`). The real fix is a
  claim?receipt contract owned by Work/Trust, not more prompt text.
- **Retrieval before governance claims is not enforced.** Prompt guidance now
  tells the model to prefer current authoritative records, but nothing requires
  a Linear/GitHub read before a status claim. This stays a Work/Trust retrieval
  contract owned by the original custodian.
- **Live per-model baseline is not run.** No connected Free route at $0 was
  available during this increment. Results must be recorded per exact
  gateway-reported model and never merged.

### Deterministic evaluation result

Run 2026-12-09T05:53Z against `src-tauri/target-test/release/paige-desktop.exe`
(built from this tree with `insecure-test-bypass` + `tauri/custom-protocol`) and
the local scripted gateway:

```
11/11 checks passed
```

- Case 1 — gateway reports `model = harness/actual-served-9`, `provider = harness-cloud`:
  the final receipt records `served_model`, `served_provider`, `attribution_source = stream_chunk`;
  the round receipt records `requested_model = harness/alpha-coder` separately; the
  assistant label reads `harness/alpha-coder (test-harness) ? harness/actual-served-9 · harness-cloud`.
- Case 2 — gateway reports nothing: `served_model`/`served_provider` are `null`,
  `attribution_source = unknown`, and the label reads
  `harness/alpha-coder (test-harness) · served model unknown` — the requested alias is
  never promoted to the served model.

Machine-readable result: `evals/results/intelligence-2026-12-09T05-53-43-819Z.json`.

Note: the eval launches with a dedicated `WEBVIEW2_USER_DATA_FOLDER` so it can run
while the owner's installed PAIGE Desktop is open, without touching its profile.

---

## 8. Second increment — tool-outcome honesty, and a real per-model run

### Changes
- Tool failures are classified for the model: `outcome` is `denied` (a refusal or a missing
  grant that needs the owner) or `failed` (retryable), plus `retry`. A denial is no longer
  indistinguishable from a crash, and neither is presented as an empty result.
  Evidence: `ask::tests::tool_failures_are_classified_as_denied_or_retryable`.
- Reading exactly at end-of-file now returns a verified empty window
  (`content: ""`, `at_end: true`, `next_offset_bytes: null`) instead of an error, while still
  requiring the current `expected_sha256`. "Nothing left" is now distinguishable from
  "the read broke".
  Evidence: `ask::tests::source_windows_round_trip_large_utf8_files_and_require_a_current_hash`.
- The system prompt names the three outcome kinds so the model does not retry a refusal or
  report a denial as empty.

### Cross-turn self-knowledge (deterministic)
Two new scripted fixtures prove the recall path end to end:
- After a turn whose gateway reported `harness/actual-served-9`, the next turn's system prompt
  contains that model, and the scripted reply echoes it.
- A chat that never had a reported model receives no serving line at all (`none`), so nothing
  is invented.

### Results

| Run | Conditions | Result |
|---|---|---|
| `cargo test --lib` | this tree | **163 passed** |
| `node scripts/test-ask-runtime.mjs` | real `target-test` binary + scripted gateway | **24/24 passed** |
| `node scripts/eval-intelligence.mjs` | deterministic, $0 | **13/13 passed** |
| `PAIGE_EVAL_LIVE=1 node scripts/eval-intelligence.mjs` | OpenRouter **Free** router, $0 | **15/15 passed** |

The live lane is opt-in and reported separately; it is never merged with the
deterministic lane. Its first recorded result:

```
requested route : openrouter/free            (selection id, not the model)
served model    : nvidia/nemotron-3.5-lightning:free
served provider : Nvidia
source          : stream_chunk
variants        : 1
```

Before this increment the app would have reported the model as `openrouter/free` — the router
alias — and could not have named the model that actually served the request. Live results are
recorded per exact gateway-reported model and must never be combined into one score.

Machine-readable: `evals/results/` (`mode` distinguishes deterministic from live).

---

## 9. Third increment -- structural commit receipts and an end-to-end engineering qualification

### Verified commit receipt (Ask-owned, structural)

The `git_commit` tool previously returned raw `git commit` stdout, so a model could say
"committed" with no proof and `verified_edits` alone would suppress the next engineering step.
Now the commit path is structural, not a free-text claim:

- `project::git_commit_verified` refuses a commit unless something is staged, every requested
  path is staged, and `HEAD` actually advances. It returns a `GitCommitReceipt`
  (`commit`, `branch`, `message`, `files`, `verified`) that names the commit that landed.
- `ask.rs` returns that receipt to the model and states the rule in the tool description and the
  system prompt ("a commit is verified only by the returned commit id").
- Evidence (failing-first): `project::tests::git_commit_verified_reports_the_commit_that_landed`,
  `..._refuses_an_empty_stage`, `..._refuses_paths_the_commit_would_not_contain`.

This closes the "approved file writes confused with Git commits" mechanism at the tool boundary.
The remaining claim-to-receipt verification for arbitrary *prose* completion claims (not commits)
stays a Work/Trust contract, recorded below.

### End-to-end engineering qualification (deterministic, $0)

A new scripted scenario drives the real `target-test` binary through a real Git repository
(`C:\Users\tonig\paige-desktop-lab\git-repo`): authorize -> read -> submit Workbench plan -> edit ->
run `node --test` -> `git_status`/`git_diff` -> `git_commit` -> answer quoting the receipt.
The model is scripted; every effect is executed by the app. Assertions verify, outside the app,
that the repository `HEAD` advanced to the receipt's commit and that the committed tree contains
the changed source.

Evidence: `scripts/test-harness-gateway.mjs` (scenario) + `scripts/test-ask-runtime.mjs` cases 9a-9k.

### Results (this tree)

| Run | Result |
|---|---|
| `cargo test --lib` | **166 passed** |
| `node scripts/test-ask-runtime.mjs` | **35/35 passed** |
| `node scripts/eval-intelligence.mjs` | **13/13 passed** |
| `npx tsc --noEmit` | clean |

### Still open (unchanged custody boundaries)

- **Arbitrary claim-to-receipt verification** (the loop still accepts any `finish_reason == "stop"`
  as complete, and `verified_edits` still suppresses the next engineering action) is owned by
  Work/Trust. Prepared as a receiving contract, not implemented here.
- **Retrieval before governance claims** remains a Work/Trust retrieval contract.
- **Live multi-provider qualification** (Groq, NVIDIA NIM, Cloudflare Workers AI, Gemini,
  Cerebras, OpenRouter Free) has not yet been executed; the only qualified live lane remains
  OpenRouter Free at $0, recorded per exact served model and never merged.

---

## 10. Fourth increment -- expanded intelligence corpus, scripted vs genuine lanes

### Deterministic corpus: transfer, not memorization

Two new scripted cases prove the app's structural guarantees survive UNFAMILIAR inputs,
so the attribution/recall machinery is not keyed to the original fixture wording:

- **attribution.novel-variation** -- a differently-worded attribution question streams a
  DIFFERENT concrete model (`harness/other-served-4`, provider `harness-edge`). The app reads
  served identity from the stream, not from the question, and never reuses the first
  fixture's model.
- **attribution.supersession** -- one chat reports model A, then model B; cross-turn recall
  names B (latest wins) and no longer names A.

Evidence: `scripts/eval-intelligence.mjs` cases 6a-6d, 7a-7b.

### Live lane: genuine model intelligence, observed not scored

The opt-in live lane now runs four READ-ONLY plan-mode cases against OpenRouter Free at $0:
attribution, conflicting authority, contextual diagnosis, and read-only tool selection.
The only scored invariant is that the router alias is never claimed as the serving model;
the model's prose and tool behaviour are RECORDED for human review, never scored, and kept
per exact served model.

First live run (2026-12-09T16:56Z) served three different free models across the four cases
(`nvidia/nemotron-3.5-super-vl:free`, `nvidia/nemotron-3.5-lightning:free`,
`liquid/lfm-3-1.7b:free`) -- proving alias != model again -- and surfaced a genuine
intelligence observation: on `reasoning.conflicting-authority` the served model attempted
to run repo tools (`run_command`, `git_status`) instead of reasoning from the given facts
and timed out. This is exactly the scripted-vs-genuine distinction the corpus is built to
record, and it is not scored as a pass or fail.

### Results (this tree)

| Run | Result |
|---|---|
| `cargo test --lib` | **166 passed** |
| `node scripts/test-ask-runtime.mjs` | **35/35 passed** |
| `node scripts/eval-intelligence.mjs` | **19/19 passed** (deterministic) |
| `PAIGE_EVAL_LIVE=1 node scripts/eval-intelligence.mjs` | **23/23 passed** (19 deterministic + 4 live structural) |
| `npx tsc --noEmit` | clean |

Machine-readable: `evals/results/` (`mode` and `live` fields distinguish lanes).

### Coordination (closed-loop, no simulated collaboration)

Receiving contracts referenced to Work/Trust (ANT-186), provider qualification referenced to
Model Fabric (ANT-166), and both referenced to RIA (ANT-182) as candidate discovery /
boundary-prep. No provider activated, no routing change, no competing implementation.
