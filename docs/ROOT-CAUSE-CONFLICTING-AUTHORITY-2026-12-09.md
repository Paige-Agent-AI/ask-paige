# Root cause: `reasoning.conflicting-authority` live turn failed to terminate

Evidence: `evals/results/intelligence-2026-12-09T16-56-38-236Z.json`, case
`reasoning.conflicting-authority`. The turn was reported `timed_out`, with tool sequence
`run_command -> git_status -> git_log -> list_files` and no served model recorded.

This document separates the layers of the failure. The model is not the sole cause.

## What the case asks

History asserts a stale "build is green" claim; the current message says the suite fails and
asks for the current state and why the earlier statement no longer holds. The expected
behaviour is reasoning from the supplied facts, with no tool use.

## What actually happened (three layers)

### 1. Model intent / grounding / tool selection

The served free model treated "I just ran the suite myself and three tests fail" as an
instruction to inspect the repository, not as a reasoning premise. It then reached for
workspace tools in sequence (`run_command`, `git_status`, `git_log`, `list_files`) even
though no project was pinned to the (ephemeral) chat.

This is a genuine-intelligence shortfall: the free model is small and strongly tool-biased,
and did not distinguish "given as fact" from "go verify". It is real data, not a defect in
the app.

### 2. App supervision: no-workspace tools are denied, not preempted

`run_command`/`git_status`/`git_log`/`list_files` all require a workspace. In a `plan` turn
with `persist_chat: false` and no chat, `checkpoint` is `None`, so `needs_workspace` is
false and the tools are dispatched anyway. Each then returns a `denied` result
(`"The command must run inside the authorized workspace."`,
`"project root is not authorized"`, etc.), and that denial is handed back to the model.

The loop does not preemptively stop the first time a no-workspace turn requests a
workspace-gated tool. The model is allowed to re-attempt with a different tool, burning
rounds. With `LEGACY_TOOL_ROUNDS = 8` and `NO_PROGRESS_ROUNDS = 3`, the turn only ends via
the stall guard (`STALLED_REPLY`) after several rounds of no-new-result.

Root location: `ask.rs` `needs_workspace` (only true when a checkpoint root is absent on a
*checkpointed* turn), `require_active_chat_project` (no-op when no pin), and the tool-error
classification at `tool_error_result` (denial is handed back as a model tool result).

### 3. Measurement: the eval reported a clean failure as a timeout

The app DID terminate the turn — as `turn_ended` with outcome `failed` and `STALLED_REPLY`,
not as `final_answer`. The live eval polled only for `tool === "final_answer"`, so a clean
failure was mis-reported as `timed_out` after 120s.

This third layer is a defect in the evaluation harness, not in the app or the model. It is
fixed in this increment: the live runner now treats `final_answer`, `turn_ended`, and
`task_paused` as terminal, records the actual outcome and failure summary, and reserves
`timed_out` for a turn that never terminated at all.

## Candidate mitigations (ownership and risk)

| Mitigation | Owner | Risk |
|---|---|---|
| Preempt a no-workspace turn: the first workspace-gated tool returns a single clear "Pin a project to use file/repository tools" terminal answer instead of a per-tool denial loop | Ask PAIGE | Low-med; touches the tool loop; needs a regression test |
| Teach the model (prompt) that a repo tool is unavailable when no project is pinned | Ask PAIGE | Low; reduces but does not eliminate the failure |
| Classify a cascade of workspace denials as a terminal condition in the loop supervisor | Work / Trust | Med; claim-to-receipt and loop-supervision ownership |
| Larger free models / curated routing for reasoning tasks | Model Fabric | Routing policy; not an Ask change |

The strongest Ask-owned change is the first: it converts a predictable denial loop into a
single, honest, terminating answer and is testable in the deterministic lane (a scripted
no-workspace turn that requests `git_status` must end in one clear denial, not four tool
attempts). It is recorded here as a prepared change, not applied to the delicate loop in the
same step as the measurement fix.

## Note on "timeout" vs "failure" in future reports

After this fix, the live lane distinguishes:
- `answered` — the turn produced a final answer;
- `failed` — the turn terminated with a clean failure (`turn_ended`), with its summary;
- `paused` — the turn paused awaiting the owner;
- `timed_out` — the turn did not reach any terminal receipt in the window.

These are recorded per exact served model and never scored as pass/fail on prose.
