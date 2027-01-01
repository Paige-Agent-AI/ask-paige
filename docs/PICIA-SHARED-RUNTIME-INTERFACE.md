# PICIA Shared Runtime Writer and Interface Contract (RC32 line)

Recorded 2027-01-01 by OpenCode `PAIGE-AP-LEAD-BCFAD6AE-1D99-41F7-8419-0328762068B7` (execution `EXEC-20261231T164454Z-b210c6a2`) under Governance R8 `1DC5C082A2CB9D4BF8CEE1E8B16646658A85F98DBDB5B0E2708858932E07E352`. This is a coordination contract, not a new gate, ledger, identity or authority.

## Named writer and eligible implementation revision

- **Sole shared-runtime writer, integrator and installer:** OpenCode `PAIGE-AP-LEAD-BCFAD6AE-1D99-41F7-8419-0328762068B7`.
- **PICIA Engineering Lead:** `PAIGE-AP-PICIA-5c56fd3a-4fe4-4a9a-9324-699f39e07a31` (ANT-198) owns native workforce/agent lifecycle, cross-context orchestration contracts and integrated outcome acceptance. PICIA proposes and independently qualifies increments; OpenCode applies them to the one shared runtime.
- **Eligible implementation revision:** RC32 line commit `41d03857096313360590485ca1d317249c231371` (`opencode/combined60-rc3`). Frozen RC31 remains `269e8e5763c8038a617bf32250b77f6a1fb622e9` / staged `277FDF32A029CE77333C5D64427E64AF382DD9C1E79C0583CA171B1183DDFD2C`; do not reopen or restamp it.
- **Integrated at this revision:** Governance R8; Codex corrected Receiving 101 (`725d108b…`), recall correction (`515554dc…`), Receiving 102 (`e91871cd…`), activity/overlap extension 103 (`a9698b84…`, patches `fdacb866…`/`e27287e3…`); Model Operations Go prepaid billing evidence (`2bc1edc2…`); PICIA offline specialist-recovery checker (`fe292b55…`, test `7ddd4a95…`, 9/9 pass, integrated at `scripts/specialist-recovery.mjs`). Node UI/proof tests 133 + render 2 pass; tsc 0. Rust lib regression is re-verified after the Go/recall integration adjustment before build.

## Existing shared-runtime primitives at 41d0385

`src-tauri/src/execution.rs` (from Codex Receiving 102 over OpenCode's `ExecutionRegistry`):

- `ScopeIdentity { chat, turn, workspace, grant_epoch, mode, selection, provider, model, session }` — immutable context description. `ScopeIdentity` now carries **`attempt: String`** (fresh immutable native attempt identity distinct from saved `turn` and durable Work ID); registry keys use the attempt, same-chat exclusivity holds while an attempt is active, and resume of the same saved turn uses a new attempt while old-attempt controls/watches remain terminal.
- `CancellationWatch` — cloneable read-only cancellation observation; only the registry can request cancellation; a worker cannot reset or fabricate a cancellation flag.
- `ExecutionSpan { kind: model|tool, name, started_ms, finished_ms }` and `has_overlapping_execution(a, b)` — positive time intersection across two distinct conversation contexts only; UI overlap, queue wait or failed calls are not evidence.
- `ApprovalTicket { chat, turn, request, effect_digest }` with `register_approval`/`open_approval`; `live_control` rejects controls on stopped/cancelled/non-active contexts; same-conversation admission stays exclusive; receipts and spans are keyed to a context.
- `ChatsStore::lock_conversation_turn(chat_id)` — hashed per-conversation OS lock primitive with re-entrant same-thread tool dispatch; `lock_turn()` remains the short store serialization guard. **Not yet wired into `ask_send`/`ask_resume`** (S1 pending).

`scripts/specialist-recovery.mjs` (PICIA offline evaluator, 41d0385): consumes an independently pinned operator key and the complete projection of one child attempt's journal records; exits 0 match / 1 mismatch / 2 unreadable; never authenticates an incomplete projection. Native exercise must obtain complete attempt history from authoritative Work/Team/effect records and target readback.

## PICIA native specialist attempt interface (S5 / ANT-198)

The first native change starts on the supported `delegate_specialist` read path at `src-tauri/src/ask.rs` `DesktopHandoff::assign` / `record_handoff` (around line 10318 at this revision): persist the specialist attempt binding with the existing continuation checkpoint **before** the child model round, reusing the existing effect identity and `Checkpoint::verified_effects` reconciliation. Prior saved turns without attempt metadata retain historical read/handback behavior and cannot produce an independent child-attempt receipt.

Proposed shared types (OpenCode writes in `src-tauri/src/execution.rs`; PICIA may hand back a patch against `41d0385` with tests):

```rust
pub(crate) struct SpecialistAttemptBinding {
    pub attempt_id: String,          // fresh immutable native attempt id; never reused on resume
    pub parent_attempt_id: Option<String>,
    pub parent_turn_id: String,      // saved.turn_id preserved for display/Work continuity
    pub parent_chat_id: String,
    pub work_id: String,             // durable Work/checkpoint identity
    pub root: String,                // canonical authorized root
    pub tenant: String,
    pub child_agent_id: String,
    pub role_id: String,
    pub role_version: String,
    pub objective_digest: String,    // sha256 of authorized objective/inputs, no raw private text
    pub lease_id: String,
    pub lease_expires_at_ms: i64,
    pub grant_epoch: String,
    pub provider: String,
    pub model: String,
    pub session: String,             // opaque provider session id
    pub status: SpecialistAttemptStatus, // Registered, Dispatched, EffectStarted, HandedBack, Reconciled, Retired, Failed, Cancelled
    pub effect_intents: Vec<String>, // scoped effect digests
    pub verified_effect_receipts: Vec<String>,
    pub handback_receipt: Option<String>,
    pub created_at_ms: i64,
    pub ended_at_ms: Option<i64>,
}
```

Registry methods to add around `ExecutionRegistry` (all check `live_control` and context identity):

- `register_specialist_attempt(parent: ScopeIdentity, binding: SpecialistAttemptBinding) -> Result<AttemptToken, String>` — validates parent context, role/lease/tenant/grant/model/session and unique attempt id before dispatch.
- `bind_specialist_checkpoint(chat, attempt, work_id, checkpoint_digest)` — called from `record_handoff` before child model round; persistence failure must fail closed before dispatch.
- `record_specialist_effect(chat, attempt, effect_digest, receipt)` — links actual effect receipt; reconciled against `Checkpoint::verified_effects`; unknown/mismatched outcomes refuse.
- `child_handback(chat, attempt, receipt)` — records child result/receipt only after verified effect and target readback; never writes a second draft/effect.
- `reconcile_specialist_recovery(chat, new_attempt, original_attempt)` — interrupted reopen must reconcile original effect receipt/digest and return handback without replaying a committed effect; distinct attempt identity; original attempt stays terminal and late controls rejected.
- `retire_specialist_attempt(chat, attempt, reason)` — after parent acceptance/handback; lease end allowed after handback per checker contract.
- Native controls: cancel/approve resolve only for the active attempt; stale Stop/approval from an earlier attempt cannot affect a resumed attempt or neighbour conversation.

Persistence seam: `continuation::Checkpoint` alongside existing `verified_effects` and `specialist` fields; per-attempt journal entries appended to the owning chat's execution/workflow records with `chat_id`, `turn_id`, `attempt_id`, `work_id`, status and timestamps. No new database schema.

PICIA native acceptance work (from `custody/RECEIVING-PICIA/NATIVE-ACCEPTANCE.md`): specialist registered before dispatch; effect committed before original parent acknowledges; interrupted reopen reconciles original effect; handback received and attempt retired; distinct children with same display name in separate Work; namespace/tenant/grant isolation; negative stale-attempt/cancel/approval/revocation cases; genuine overlap evidence via the corrected `scripts/ant195-overlap.mjs` and authorized model routes.

## WDI final-send dispatch seam (production transport wiring)

Integrated evidence patch `8c7a99f9…` supplies `outputs/authoring.rs` `Binding::prepare`, `Prepared::verify_transport` (checks gateway, approved selection references/source/request digest, model, fitted body, capacity and returns receipt with `wire_body_sha256`) and `verify_body`. At `41d0385` `verify_transport` has no production call; `ask.rs` word_flow only calls `verify_attempt`.

OpenCode final-send contract to wire in `ask.rs` `stream_round`/`stream_chat` for word/report workflows:

1. Prepare `authoring::Binding` for the active word/document flow with the current chat/root/turn/gateway/model/system context and approved sources; keep it for the turn and recover/reconcile after restart without replay.
2. Immediately before **every** actual `send_string` (including cutoff/retry attempts), serialize the exact fitted body and call `Prepared::verify_transport(&prepared, &serialized, gateway, capacity)`; refuse changed model, route/recipient, messages/source digest, cancelled turn, revoked grant/session, or wrong attempt.
3. Attach the returned attempt receipt (`references`, `source_sha256`, `request_sha256`, `messages_sha256`, `wire_body_sha256`) to the `model_round` execution receipt with chat/turn/attempt/provider/model; never persist the serialized body; unknown result never repeats write effects.
4. Keep retry and cancellation checks per attempt; no new provider, spending, destination or schedule authority. WDI supplies the remaining production dispatch wiring or acceptance; OpenCode is the sole native writer and will apply against the exact revision. WDI's outstanding items remain: production transport hookup, typed native Excel/Word/PowerPoint workflows and Work/Outputs companion navigation, final-request admission of approved research evidence, authoritative Work scheduler delivery/suppression and scheduled intelligence recovery, standalone evaluator modules.

## Capacity, spend and overnight route contract (Model Operations)

- `openrouter/free` explicit manual selection is PAIGE's preferred eligible overnight route after Sovereign schedule close; Auto remains Sovereign-only; no silent fallback, paid overage, new spending or credential/account changes. OpenCode Go stays paused by provider allowance (reset 2027-01-24 18:15 UTC) pending prepaid billing evidence integration and verified admission.
- Model Operations supplies the qualified capacity envelope before S4 capacity-arbiter thresholds are enabled: Sovereign local concurrent slots or serialized queue behavior, explicit OpenRouter free pool rate/route limits, queue fairness policy, cost/spend guard, provider session isolation, and clock/error bounds for concurrent overlap measurement accepted by `scripts/ant195-overlap.mjs`.
- Model Operations Go prepaid billing evidence patch `2bc1edc2…` is received and applied at 41d0385 (ask.rs + route_evidence.rs); actual live Go admission remains held by allowance and prepaid-only funding proof; do not add admin scope or copy keys.

## Remaining S1–S5 dependencies (not a new gate)

- S1: wire per-conversation turn lock and fresh `attempt` identity into `ask_send`/`ask_resume`, keeping short shared-store lock and same-chat idempotency.
- S2: replace global single pending review with context/attempt-owned approvals and cancellation; map late events to attempt, not turn alone.
- S3: per-context broker/project binding (remove reliance on single parked/active project for concurrent turns); child-specific grant/target for PICIA specialist attempts tied to parent Work.
- S4: capacity arbiter from Model Operations envelope; mount Codex ConversationActivity only with validated per-conversation native snapshots; provider/session isolation; Go prepaid admission.
- S5: durable attempt/effect journal + specialist binding above; recovery/native specialist walkthrough; exact-candidate qualification, independent review, installation and PAIGE-authored overlapping exercise (RC32+).


## R9 checkpoint reconciliation (2027-01-01T04:5xZ)

- **Governance R9 `a0c1f1cea217b0b09e793a7644c91c05ab7644be39c318db7271175b695a9d92`** adopted; three canonical workforce forms recorded: temporary specialists (bounded registration/handback/retirement), persistent professional agents (durable identity/standing responsibility, separate scoped Occurrence/Work/fresh attempt, expiry/revocation/cost controls), mission-oriented teams (accountable lead, milestones, dependency handbacks, independent assurance, aggregate bounds). All use the same Work/Team/Skills/Model Fabric/authorization/receipt architecture; no new registry/identity/permission class.
- **PICIA receipt/terminal regressions addressed in `execution.rs`:** `ScopeIdentity.attempt` fresh identity implemented; `Receipt.attempt` now carries the producing attempt and `record_receipt` requires chat, durable saved turn (`scope.turn`) and producing attempt to match the addressed live context; `record_span`/`record_receipt` require a live (not retired) attempt; cancelled attempts may drain terminal receipts until `finish`; completed receipts remain readable while successors cannot modify history; predecessor receipt re-addressed to a successor is refused. Three follow-up probes (`TERMINAL-RECEIPT-FOLLOWUP.rs` `5a767241?`) are included as regression tests. Persisted `AskReceipt`/`ExecutionEvent` producer-attempt attribution and distinct late authoritative reconciliation remain to wire at the native persistence boundary (current activity event JSON carries attempt; legacy rows preserved without inferred attempt).
- **PICIA Team specialist instance patch integrated:** `src-tauri/src/team.rs` preimage `8deabfab?` ? postimage `8a5df0e7?` (SHA `da320020?`) adds opaque local `specialist_instance_id` and verified supporting-read linkage; same-named foreign specialist cannot confirm link; legacy checkpoints retain historical behavior. Native saved-Work registration before dispatch and durable checkpoint join remain the next implementation seam.
- **PICIA attempt controls in AskState/UI:** `AskState` now allocates a fresh `attempt` per Send and per Resume (preserving saved `turn_id`); cancellation flags are keyed by attempt; `ask_cancel` returns structured `{cancelled,turn_id,attempt}` distinguishing effective vs stale/ambiguous stop; approvals use a map keyed by `(turn_id,request_id)` allowing multiple conversations to await review independently with random per-process review ids (no restart handle reuse); frontend `useAsk` tracks per-chat active sends, attempt-scoped event delivery/early buffering, attempt in cancel, and settlement generation guard in `AskPaige.tsx`.
- **Codex R9 runtime/history findings:** `ConversationActivity` remains unmounted until native snapshots; event attempt filtering and settlement/refresh generation races addressed as above; activityProjection duplicate-suppression compatibility remains a known consideration (route attempt outside exact result body) for native snapshot wiring. Corrected 101/recall/102/103 packages remain integrated at prior revision.
- **Model Operations capacity envelope received:** `picia-capacity-envelope.md` SHA `29c6a38394a48985058036e5ae86a328e7f7974b504541e2d9e954f10fb3a0a5` (custody/MODELOPS-CAPACITY-ENVELOPE), independently qualified 60/60 overlap and 10/10 synthetic Finance checks. Initial S4 setting: one active model round per independently authorized capacity pool (Sovereign pool shared by all aliases; OpenRouter Free pool shared; pinned `nvidia/nemotron-3.5-lightning:free` w/ `nvidia/nvfp4` shares OpenRouter pool and no additional permit; Go held by allowance/prepaid proof). Foreground Founder-interactive Work precedes background recurrence within pool; FIFO per conversation; rotating background fairness by Work/occurrence; permit release on proven completion; states distinct (authority failure, capacity wait, throttling, in-flight, tool/approval wait, terminal, unknown); shared prepaid exposure control/reconciliation mandatory; no new spend/keys/admin scope. Capacity arbiter implementation remains pending S1?S3 mount; keep native serialization until scoped admission/controls/bindings are wired.
- **WDI final production request verification requirements:** `nvidia-excel-preflight.test.mjs` (`063ab9a2?`, custody/WDI-EXCEL-PREFLIGHT) defines the exact fitted Excel private-free request: model `nvidia/nemotron-3.5-lightning:free`, provider `{only:["nvidia/nvfp4"],allow_fallbacks:false,require_parameters:true,max_price:{prompt:0,completion:0,request:0}}`, allowed top-level keys only (model/messages/stream/tools/tool_choice/provider/stream_options), native tools only (`read_public_url`,`create_excel_workbook`), tool_choice exact workbook tool, stream true + include_usage, compact unambiguous encoding; permit/active binding equality across gateway/tenant/actor/work/attempt/grant/sourceDigest/messagesDigest/toolsDigest with unexpired positive-free-allowance/gateway-free-without-byok/public-or-fictional attestation. Excel-first acceptance procedure in `installed-acceptance-r6.md` (source sheet + typed cells, two distinct artifacts/version/reopen, formulas/live recalculation proof). OpenCode transport hook must enforce these before every actual send/retry and attach receipt; remains pending native hookup.


## S4 capacity/exposure primitives implemented (2027-01-01T04:5xZ)

`src-tauri/src/capacity.rs` now implements the Model Operations envelope policy as pure shared-runtime primitives with 5 regression tests (part of cargo lib 534 passed / 0 failed / 2 ignored):
- `CapacityArbiter` initial one-active-round-per-pool policy (`sovereign` shared by all aliases, `openrouter-direct` shared by free pool and pinned free candidates, `opencode-go` held pool, `native`); different pools admit concurrently (Sovereign + OpenRouter pools), same-pool/alias/pinned second attempt queues; no duplicate attempt admission; foreground preempts queued background; same-conversation FIFO; background round-robin by Work/occurrence; expired deadline/identity refused; release admits next; cancel-waiting removes only target.
- `SharedExposure`: aggregate prepaid pool reservation across actors, rejects joint over-exposure, retains uncertain/timeout holds, refuses unverified estimate settlement, releases only verified settlement remainder, refuses duplicate/cross-actor send. Offline Finance acceptance fixture 10/10 and WDI Excel preflight fixture 8/8 are integrated under `scripts/` as verification assets.
- Wiring the arbiter into `stream_round`/`ask_send`/`ask_resume` remains pending S1?S3 scoped admission/broker bindings; keep native serialization until those are mounted and independently exercised.


## R9 persistence + specialist binding increment (2027-01-01T05:1xZ)

- **Producer-attempt persistence (PICIA boundary):** `ExecutionEvent.attempt: Option<String>` and `AskReceipt.attempt: Option<String>` added with serde defaults (legacy rows deserialize to `None`, serialization omits absent attempt; no display inference). `publish_with_checkpoint` stamps the emitting thread's attempt once when the receipt is created, persists it through `ChatsStore::record_locked`, and emits it; direct native `ChatsStore::record` callers keep `None` unless they set it. Test `chats::tests::receipt_producer_attempt_is_persisted_without_inferring_for_legacy_rows` covers two attempts on one saved turn, legacy omission/deserialization and reopen preservation. Distinct verified reconciliation/readback path for original effects remains to wire when ExecutionRegistry is mounted to the native turn lifecycle.
- **PICIA specialist attempt binding seam (`src-tauri/src/execution.rs`):** `SpecialistAttemptStatus`, `SpecialistAttemptBinding` (attempt/parent/work/root/tenant/child/role/objective digest/lease/grant/provider/model/session/status/effect intents/verified receipts/handback/timestamps) and `AttemptToken` added. `ExecutionRegistry` methods: `register_specialist_attempt` (validates live parent context identity, unique fresh attempt, lease, token/digest shape, parent/root/grant/route binding), `bind_specialist_checkpoint` (once, before dispatch; matches Work id + checkpoint digest), `record_specialist_effect` (requires verified effect or receipt present in supplied `Checkpoint::verified_effects`, unique receipt, no late effect after handback), `child_handback` (single handback, requires verified effect when effects exist), `reconcile_specialist_recovery` (distinct fresh attempt, reconciles original verified effect receipt/handback, original terminal, no replay), `retire_specialist_attempt` (only handed-back/reconciled; terminal), plus read-only `specialist_attempt`/`specialist_checkpoint_digest`. Five regression tests cover registration/parent/grant/lease refusal, effect/handback no-replay, interrupted reconcile/no late control, cross-chat/cancel/retire boundaries. Native `record_handoff`/`Checkpoint` persistence and journal mount remain next.
- Cargo lib 539 passed / 0 failed / 2 ignored; node 160/160; tsc --noEmit 0; capacity ~24.86 GiB.


## Codex admission/continuity probe fixes (2027-01-01T05:4xZ)

Codex `rc32-admission.test.cjs` (pins matched previous UI files) found 12 failing admission cases; all 23/23 pass now against updated LF hashes `useAsk.ts 5c4fb07b?`, `activityProjection.ts e808656a?` (`AskPaige.tsx 596a77e3?` unchanged). Fixes:
- `useAsk` tracks active ownership as attempt/turn -> `{key, turnId}`; event acceptance requires both attempt and turn match an owned active entry or the current displayed owner; untagged events cannot settle an attempt-tagged owner; background conversation terminal events release only that conversation's active key without altering foreground busy/error/phase; Stop during pending admission never cancels the previous live turn and addresses only the pending/preparing request; terminal for a prior owner while a new request is admitting does not clear new busy/settled state; hosted turns release their `hosted` key on settlement; failed admission preserves other active conversations.
- `activityProjection.notificationWindow` accepts native optional `attempt` field (non-empty string) as a legitimate envelope field for exact start/result coalescing; unknown extra fields still prevent coalescing and conflicting results remain visible.
- Rebound probe saved custody/RECEIVING-CODE-R9/rc32-admission-rebound-0540.test.cjs (sha `17f98ea9?`) with updated pins for local verification; Codex should rebind its official probe to current candidate. Node 193/193 repo suites + rebound 23/23 + tsc 0; capacity ~24.9 GiB.


## PICIA binding recovery probes + Codex identity follow-up fixes (2027-01-01T05:5xZ)

- `record_specialist_effect` now tracks verified effect digests separately from planned intents (`SpecialistRecord.effect_records`): the same verified effect cannot be appended twice merely by changing receipt id; duplicate receipt refused; original receipt retained.
- `reconcile_specialist_recovery` now requires the successor to be a fresh registered/bound specialist attempt in the same Work: same parent chat/turn/work/root/tenant, live explicit parent context, no prior effects/handback/end; unbound successor labels are refused and leave original status unchanged. The successor is consumed once (`recovered_from`), so one recovery label cannot reconcile two children; original becomes Reconciled/terminal with its verified receipts preserved. Later parent `begin` cannot reuse a former child attempt id; specialist registration rejects any reuse of any context/specialist attempt id.
- New tests: duplicate verified effect under second receipt refused; unbound successor refused with original EffectStarted; bound successor reconciles once and cannot be reused for second original; cross-kind identity reuse refused. Cargo lib 541 passed / 0 failed / 2 ignored.


## Native Checkpoint specialist-attempt binding before child dispatch (2027-01-01T06:1xZ)

- `continuation::Checkpoint` now persists `specialist_attempts: Vec<SpecialistAttemptBinding>` (`serde(default, skip_serializing_if=Vec::is_empty)`); legacy checkpoints open with no inferred bindings. `record_specialist_attempt` validates binding shape via `execution::validate_specialist_binding`, requires the saved Work `turn_id` and unique attempt id, and refuses duplicates. Test covers roundtrip persistence, duplicate/turn-mismatch refusal, and legacy absence.
- `ask.rs` delegate_specialist dispatch (before any child model round) now creates a fresh opaque child attempt binding from the live parent attempt/chat/Work/root/grant/route and the existing `DesktopHandoff` specialist instance id, records it in the checkpoint and saves the checkpoint immediately; persistence failure aborts the tool dispatch so zero child rounds run. Objective digest is sha256 of the assignment description; tenant uses the active local account id (`local` built-in). Prior turns with no thread attempt metadata keep historical handoff behavior.
- Remaining: mount `ExecutionRegistry`/`SharedExecution` to native turn lifecycle and register/bind/effect/handback/reconcile/retire the persisted binding with registry live controls; journal per-attempt entries; update persisted binding status only through verified transitions; distinct reconciliation/readback path. Cargo lib 542 passed / 0 failed / 2 ignored.


## Event isolation + observer controls + binding identity probes (2027-01-01T06:3xZ)

- `useAsk` event routing separates current foreground presentation from background ownership: UI events (delta/progress/tool/activity) are accepted only from the current displayed attempt/turn and never while a new request is admitting; background owned events are dropped from the foreground response; terminal events (ask-done/ask-error) settle owned background attempts without clearing foreground notification pairing (`observed.clear()` only on current settlement); untagged events cannot settle tagged owners; events for an admitting future turn remain buffered and replay only when current. Rebound Codex admission 23/23 and new event-isolation 15/15 PASS; tsc 0.
- Codex observer negative controls integrated (patch sha `33ed8e43?`): `ant195-overlap.mjs` requires unique `scope.attempt` across cases and rejects distinct chats sharing a live attempt; `interaction-proof.mjs` requires the recovery case share the original saved `turn_id` and rejects saved-turn substitution even under a wrong expectation. Node tests pass.
- ExecutionRegistry binding identity follow-up: `begin` now refuses any attempt id equal to a specialist child or bound parent attempt across chats; `reconcile_specialist_recovery` requires matching objective digest (otherwise explicit reassignment) and unexpired successor lease at recovery time. PICIA identity probes (sha `f998f6ce?`) and recovery-identity tests included; cargo lib 550 passed / 0 failed / 2 ignored.


## S4 pre-mount probes fixed + WDI fresh source-exchange producer-attempt check (2027-01-01T07:0xZ)

- Model Operations S4-PREMOUNT-PROBES.rs (custody/MODELOPS-S4-PREMOUNT) integrated as tests and fixed in capacity.rs (new LF SHA-256 `5668049442e49843be1d636c79863622d85ad93cd9683e7f6aab79c4c0e14a1f`): held `opencode-go` (limit 0) and unknown/unqualified pools are refused without queueing; `Permit` now carries a unique admission-round `token` and `release(&Permit, now_ms)` only releases the exact round, so a duplicate/stale terminal for an earlier round with the same attempt id is a no-op (successor round and waiter intact); same-conversation FIFO keeps an earlier background request ahead of a later foreground request in that conversation while foreground heads still precede background heads across conversations and background rotates by Work/occurrence; `SharedExposure::admit` uses checked addition so overflow above i64 is refused without changing the existing hold. Eligible known fixture pool positive control passes.
- WDI producer-attempt association: `continuation::same_producer_attempt` requires all receipts in a fresh exchange to share one non-empty trimmed producer attempt (all-legacy None rows stay valid; mixed or multiple attempts refused). Applied in `checked_read_exchange` (model_web_exchange/read_exchange/awareness_exchange), direct public-read `resolve`, and `authoring::scope`; `from_receipt` carries the original read event's attempt instead of None. Negative cross-attempt exchange and legacy cases tested.
- Cargo lib 557 passed / 0 failed / 2 ignored. Capacity after stale Dec-27 generated target caches removed: ~33.8 GiB.


## Native SharedExecution mount + specialist register/bind at dispatch (2027-01-01T07:3xZ)

- `lib.rs` now manages `execution::SharedExecution`. `ask_send` / `ask_resume` background turn threads call `begin_execution_context` before `run_turn` (ScopeIdentity from chat/turn/fresh attempt/workspace/grant session/route/model); `settle_run` finishes the attempt for that chat/attempt on every outcome. State extraction uses `try_state` so isolated tests without the managed state keep legacy behavior. No per-conversation lock flip yet: global turn serialization remains until broker context isolation is ready, so spans cannot overlap by construction.
- `delegate_specialist` dispatch now also registers the child binding in the mounted `ExecutionRegistry` against the live parent scope and binds the saved checkpoint digest before child dispatch; registration/bind failure aborts dispatch and no child round runs. Checkpoint persistence remains authoritative for restart.
- Cargo lib 557 passed / 0 failed / 2 ignored. Restore/reconcile caller on reopen, effect/handback/retire transitions, per-attempt journal entries, and span/overlap recording remain next.


## Native model-round span + execution receipt recording (2027-01-01T06:2xZ)

- Each streamed model round in `run_turn` now records an `ExecutionSpan{kind:"model",name:"model_round",started_ms,finished_ms}` and a producing-attempt `Receipt` into the mounted `ExecutionRegistry` for the active attempt/chat (ignored when the state is not mounted or context is not active). Result outcomes match the saved model_round status (answered/tools_returned/incomplete/cancelled/error). Global turn serialization remains, so spans do not overlap yet; this wires the native producer path for overlap evidence once per-conversation locks and broker context isolation are enabled.
- Cargo lib 557 passed / 0 failed / 2 ignored.


## Pinned zero-price provider policy in build_chat_body (2027-01-01T06:4xZ)

- `build_chat_body` now applies `pinned_provider_policy` for OpenRouter Direct model `nvidia/nemotron-3.5-lightning:free`: exact provider `only:["nvidia/nvfp4"]`, `allow_fallbacks:false`, `require_parameters:true`, `max_price` prompt/completion/request all 0. It is added whenever the body is constructed, so compaction/context-fit rebuilds keep the block and the byte-limit check/wire body include it. Other OpenRouter models and Sovereign are unchanged; `stream_options.include_usage` remains.
- Test covers exact provider block on the pinned model, absence on `openrouter/free` and Sovereign. Final-send `Binding::verify_transport` production hookup and receipt attach remain pending; this is not yet the full WDI final-send requirement. Cargo lib 558 passed / 0 failed / 2 ignored.


## Coordinator safe recovery + RC32 specialist registration/identity fixes (2027-01-01T17:11:06Z)

- Safe resource recovery: removed obsolete generated Cargo `target` build caches in old (Dec 25-31) `C:\Users\tonig\Documents\Codex\{askpaige-atacm-20261226,paige-qualification-1229-174,paige-rc25,paige-rc25e-title,paige-tools-1229,rc25d-1a91f8dd}` worktrees; C: free recovered from 10.78/12.34 GiB to ~41.9 GiB. Preserved running installed RC31 app, mainline 277fdf32..., rollback RC30 779BF23F..., custody evidence/acceptance/RELEASE-RECORD and active RC32/RC31 worktrees.
- Fixed Codex Alpha B specialist-registration blocker: runtime `delegate_specialist` binding now copies root/parent fields/grant_epoch/provider/model/session directly from the live parent `ScopeIdentity` in `ExecutionRegistry` (fallback session matches begin_execution_context), so register_specialist_attempt no longer rejects the generated child session against parent authorization binding.
- Fixed duplicate attempt identity blocker: `ExecutionRegistry::begin` now refuses any attempt identity already present in any context across chats or historical contexts, in addition to specialist child/parent bindings; continuity tests updated to unique per-chat attempts and new regression test `independent_parents_cannot_share_attempt_identity_before_specialist_registration` added.
- Cargo lib 559 passed / 0 failed / 2 ignored. Remaining Codex findings: Sovereign saved-specialist resume/recoverable checkpoint, concurrent lock/telemetry, specialist attribution/handback consumption.


## Governance R10 propagation and RC32 lane reconciliation (2027-01-01T17:32:12Z)

- Governance R10 verified: canonical `C:\Users\tonig\OneDrive\Documents\ChatGPT\AskPAIGE\AGENTS.md` SHA-256 `59212650C91A7B90DCDC3F6F35B183DEE3AD271FF0698CB1AFD483E6869957B8`; byte-exact repo snapshot `docs/governance/AGENTS-2027-01-01-r10.md`; repo `AGENTS.md`, `docs/governance/README.md`, `ops/GOVERNING-REVISION.txt`, and workstation agent preambles updated. RC31 frozen candidate remains untouched.
- Codex handback integrated: `rc32-workbench-r10b.patch` applied to `src/ask/DraftRevision.tsx` and `src/screens/WorkbenchVersions.tsx` (action-specific status/focus/disabled/discard-failure handling and WorkbenchVersions review action separation). Verified: `tsc --noEmit` exit 0; node UI tests 46/46 pass.
- PICIA/Codex runtime fixes: same-route Sovereign saved-specialist Work no longer refused in `ask_resume` (restores saved specialist from checkpoint with fresh attempt); retryable transport interruptions (`retryable_turn_interruption`) preserve non-Word saved Work checkpoints in `settle_run`; specialist handback (`child_handback`/checkpoint mirror) and parent-consumption retirement (`retire_specialist_attempt`) mounted in `run_turn`, with durable specialist attempt/receipt fields in handoff details. Cargo lib 561 passed / 0 failed / 2 ignored; 2 new continuation/ask regression tests.
- Lane dispositions: Codex latest review at ec3feac received; r10b UI patch integrated; new revision needs independent re-review. PICIA NATIVE-ACCEPTANCE/NATIVE-DELIVERY-READBACK received; specialist handback/retire/resume subset integrated; per-conversation lock + broker context isolation, full cross-restart child-attempt reconciliation and genuine overlap run remain awaiting integration. WDI integration.md received; final production `Binding::verify_transport` hookup deferred pending the `outputs::authoring` Binding/Prepared admission flow mount in `word_flow` (explicit named dependency); first Excel slot awaits eligible RC32 candidate + authorized recipient/live route; RC31 Excel exercise to coordinate independently through Model Ops/WDI. Model Operations checkpoint received; S4 capacity arbiter native mount, OpenRouter tool-backed recovery, Read Aloud and still-image acceptance remain pending wiring/eligible route; Go paused by allowance and Auto remains Sovereign-only.
- C: free 41.63 GiB at checkpoint; no RC31 installed state, rollback image, custody evidence or active Work touched.


## RC32 integration increment: concurrency isolation, specialist recovery, capacity admission, authoring transport (2027-01-01T18:14:27Z)

- **Per-conversation locking:** existing conversations now acquire `ChatsStore::lock_conversation_turn(chat_id)` in `ask_send`/`ask_resume`, while brand-new conversations retain the short global admission lock until their durable identity exists. Shared store operations keep the existing short global lock.
- **Broker context isolation:** `BrokerState` now holds per-conversation turn grants (`chat_grants`) resolved through thread-scoped `ChatContextGuard`; `require_grant`, `status_of`, `active_grant_root`, workflow roots, writes and verify/command paths use the active conversation's grant. Foreground UI behavior preserved; background chats cannot borrow another conversation's grant or park it; project activation cancels only the switched root's queued writes; revocation clears matching chat grants. S4 tests added.
- **Cross-restart specialist reconciliation:** `ExecutionRegistry::restore_specialist_attempt` rehydrates durable EffectStarted/HandedBack attempts after restart; `cancel_stale_specialist_attempt` terminalizes effect-free stale children; `Checkpoint::supersede_specialist_attempt` and `mirror_specialist_attempt` persist status. On resume `reconcile_resumed_specialists` mints fresh child attempts, registers/binds them under the live parent attempt, reconciles prior verified effects/handbacks (or supersedes undispatched attempts), mirrors durable checkpoint state, and retires reconciled/handed-back attempts after parent consumption.
- **Native S4 capacity admission:** `SharedCapacity` (condvar queue over existing `CapacityArbiter`) mounted in `lib.rs`; acquired after fit/rewrite and immediately before every actual model send; released on round completion/error/cancel; held/unknown pools refused; deadline/cancel observed; capacity queue wait, admission state, pool, permit and execution start/finish recorded in `RoundEvidence`. Pinned NVIDIA zero-price model now omits extra reasoning/max_tokens fields and uses exact allowed top-level shape. Model spans start only after admission so queued time cannot claim overlap.
- **WDI production transport evidence:** `outputs::authoring::verify_live_send` called before every authoring (`word_flow`) send after capacity admission, validating live execution context/cancellation, chat project grant, exact model, OpenRouter stream_options, pinned provider policy and allowed keys, fitted capacity, and returning a non-body receipt with references/source/request/messages/tools/wire-body digests; attached to `model_round` receipt details as `transport_receipt`. Direct `Binding::verify_transport` for source-selected Binding admission remains the residual (Binding selection flow not mounted); this production verifier covers the actual word_flow send path including retries.
- Verification: cargo lib 566 passed / 0 failed / 2 ignored (new tests: broker context isolation, SharedCapacity queue/refusal, live send verifier pinned/alias/policy/shape, restart restore/reconcile/cancel, specialist supersede/retire); tsc 0; node tests 68/68 + specialist-handoff pass.
- Preserved installed RC31, RC30 rollback, custody evidence; C: free 41.17 GiB.


## R11 handback integration and independent RC31 Excel acceptance (2027-01-01T18:26:44Z)

- **RC31 Excel acceptance independently verified:** WDI and Model Operations independently reopened both versions in Excel 16.0 build 20625, matched exact source, artifacts and approval/committed/Outputs receipts; WDI accepted Stage 5/6 for local-data editable Excel creation, substantive revision and native reopening on RC31. Original v1 preserves the 17.64% arithmetic regression; v2 corrects to 17.66% and adds the labeled hypothetical March scenario. Custody record `ACCEPTANCE-RC31-EXCEL/ACCEPTANCE.json` sha256 `83ff5acf4fe659df5a23183c4c5f9330eb4e3d3d1a8e3b36b5a4626d9b3c44ee`, WORK-RECEIPTS `63b2358db3192ac450cd6194c73fed494892f51912810a58a9ada5c2468a4b4c`, EXCEL-READBACK `6e1bf5830c29f5292dd34cd5d8109040fedf63af80c39ecd27a9fe0423b1fa22`.
- **PICIA checkpoint integrity integrated:** `r11-specialist/checkpoint-mirror-integrity.patch` SHA-256 `9D620416...` semantics applied to `Checkpoint::mirror_specialist_attempt` with immutable identity/evidence/transition guards; `mark_specialist_handback` now requires dispatched/effect-started state and all planned effect intents to have verified receipts; retirement enforces the same evidence. Codex R11 failed probes (foreign objective mirror, registered-not-dispatched, missing planned effects) now pass. Reconciled original is rehydrated before successor allocation; missing verified effect refuses allocation.
- **Codex R11 reader UI patch integrated:** `rc32-reader-r11b.patch` applied to `AskPaige.tsx`/`AskPaige.css` (reader folder review choice, pending root/model metadata preserved for New chat, retryable draft action). tsc 0; node UI tests 68/68 + specialist-handoff pass.
- **WDI R10 Office dispatch integrated:** `r10-office-dispatch.patch` SHA-256 `0301c331...` semantics applied: `send_with_capacity_policy` now authorizes per actual send attempt before transport (destination/work/source/cancellation recheck; authorization failure never sends and never retries transport), `OfficeDispatch`/`OfficeSources` send hook supports optional selected Binding verification (`matches_work`, rematerialized Prepared, `Binding::verify_transport`), `selected_inputs` attached to RoundEvidence; production `verify_live_send` receipt context/references/digests attached as `transport_receipt`. Binding request/restore source-selection mount remains the named next WDI dependency.
- **Model Operations local Office route integrated:** `r11-sovereign-local-office.patch` semantics merged (Sovereign-local typed Office authoring for bound Work with qualified tool provenance, restricted create_word/create_excel/create_pdf tool offer, exact prompt, resume support, pre-send authority/provenance recheck) and `r11-excel-worksheet-name.patch` applied (sheet name schema 1-31 characters).
- Verification: cargo lib 570 passed / 0 failed / 2 ignored (including WDI per-attempt authorization tests, sovereign Office tool-offer test, strict specialist mirror/handback tests); tsc 0; node 68/68. PICIA r11-professional and r11-mission patches received and routed to their Cloud owners (ANT-186/ANT-11) outside this desktop worktree; installed RC31, rollback and evidence preserved; C: free 41.13 GiB.


## R11 review delta fixes (2027-01-01T18:53:19Z)

- Codex d59c935 delta review integrated: S4 promoted capacity permit now binds exact pool/conversation/work/occurrence context (reused round id in another context refused); restart restore accepts effect-free read-only HandedBack advisory and rejects incomplete planned effects; reconciliation refuses 1-of-N planned effects; new-chat first turn swaps from global admission lock to its durable per-conversation lock before handoff (global released for another new chat, same chat exclusive, other chats overlap).
- Codex reader residual/approval patches applied: Waiting/Current folder wording, pending approval derivation scans past handoff/progress events within active turn, reader Return-to-request reviews approval directly, Confirm in Windows label; renderer/reader/approval regression fixtures added under scripts/.
- Verification: cargo lib 572 passed / 0 failed / 2 ignored; tsc 0; node UI/proof 68/68 + specialist-handoff pass. C: free 39.27 GiB.
