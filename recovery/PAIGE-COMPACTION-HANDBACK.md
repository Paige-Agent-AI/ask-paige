# M-03 Conversation Compaction — Handback (Dev Session 01 → ask.rs owning lane)

Branch: `paige/inventory-exercise`. Commits: 569867b (red tests) → 37f4b3a (green).
Status: module complete and tested **in isolation**; NOT wired into any request
path. Integration, its review, and any release are the owning lane's decision.

## Exact public interface (`src-tauri/src/compaction.rs`)

```rust
pub struct Window {
    pub kept: Vec<serde_json::Value>, // chronological order preserved
    pub dropped: usize,               // messages omitted entirely
    pub digest_note: String,          // deterministic record incl. fnv1a= fingerprint
}

pub enum WindowError {
    PinnedExceedsBudget { pinned_bytes: usize, byte_budget: usize },
}

pub fn select_history_window(
    messages: &[serde_json::Value],
    byte_budget: usize,
    pinned_turns: &[&str],
) -> Result<Window, WindowError>
```

**Deviation from the assignment sketch (`-> Window`):** the mandated
"never silent-drop pinned turns" rule requires an error channel, so the return
is `Result<Window, WindowError>`. Flagged here deliberately; the owning lane
may re-shape to `enum Window { Fits(..), PinnedOverBudget(..) }` without
touching the algorithm.

## Semantics (all verified by tests, see evidence below)
- **Pinning:** a message is pinned iff its `id` string field OR its string
  `content` **exactly equals** one of `pinned_turns`. No fuzzy/semantic
  matching — zero model inference by construction.
- **Budget:** counted as UTF-8 byte length of the canonical `serde_json`
  serialization per whole message. Message granularity: kept whole or dropped
  whole; never truncated (unicode/emoji-safe by design).
- **Selection order:** pinned bytes reserved first (inclusive boundary:
  `pinned_bytes == budget` succeeds; `> budget` refuses); remaining budget
  filled greedily from the newest unpinned message backwards (inclusive
  boundary: exact fit kept).
- **Determinism:** same inputs → byte-identical `Window` (tested across two
  calls); stable under replay. `digest_note` carries
  `kept/dropped/reserved bytes/pinned count` plus an FNV-1a-64 fingerprint of
  the kept window for drift detection.
- **Honesty:** pinned-over-budget returns
  `PinnedExceedsBudget { pinned_bytes, byte_budget }` — the caller decides
  (raise budget, un-pin, or surface to the user); the module never drops a
  pinned turn silently.

## Test evidence
- Red (commit 569867b): `cargo test --lib compaction` → 10 FAILED, all at the
  `unimplemented!()` stub — tests predate the implementation.
- Green (commit 37f4b3a): same suite → `test result: ok. 10 passed; 0 failed`
  (204 unrelated lib tests filtered out).
- Coverage: empty history; single huge message; exact boundary (±1 byte);
  unicode/emoji UTF-8 byte accounting; pinned precedence (old pinned kept while
  newer unpinned dropped); pinned-over-budget refusal with detail fields;
  pinned-exactly-at-budget acceptance; determinism across two calls; zero
  budget; id-field pinning.
- SEIR: pure function over in-memory `serde_json::Value` — no filesystem, no
  config dir, no %APPDATA%, no DPAPI, no network. `scope_test_config_dir`
  not required (nothing config-adjacent); trivially true in review.
- Dependencies: serde_json only (already in tree).

## Proposed integration call-site (ask.rs owning lane applies — NOT applied here)

Location: `ask.rs` ~line 1989–1994, inside `if request.persist_chat ||
request.chat_id.is_some()` right after `request.history = history;`. This is
the single point where assembled chat history enters the request:

```rust
    if request.persist_chat || request.chat_id.is_some() {
        let (id, history) = ChatsStore::begin_turn(request.chat_id.as_deref(), &turn_id,
            request.message.clone(), may_send_while_paused, request.workflow.clone())?;
        request.chat_id = Some(id);
        // M-03: bound prompt history by byte budget; pinned turns reserved first.
        const HISTORY_BYTE_BUDGET: usize = /* lane chooses from model context window */ 96_000;
        request.history = match compaction::select_history_window(
            &history, HISTORY_BYTE_BUDGET, &/* pinned turn ids, if any */ [],
        ) {
            Ok(window) => window.kept,
            Err(compaction::WindowError::PinnedExceedsBudget { .. }) => history, // fail-open until pin source exists
        };
    }
```

Notes for the owning lane:
1. There is currently **no pinned-turn store**; pass `&[]` until a pin
   primitive exists (then persist pins alongside chat state in `chats.rs`).
2. Budget derivation belongs with model-window selection (ask.rs already
   tracks per-model windows); the module is budget-agnostic on purpose.
3. Consider attaching `digest_note` to the turn receipt so compaction is
   observable, not silent.
4. `ChatsStore::begin_turn` persists the FULL history; compaction applies to
   the outgoing prompt only. Verify that assumption against chats.rs before
   merging — it is [understood] from the read of lines 1989–1994, not [verified]
   by running the app.
5. `mod compaction;` already present in lib.rs (single line, sanctioned
   exception); no further wiring needed to compile.

## What Dev Session 01 will NOT do
Apply the ask.rs diff, merge, cut a release, or self-approve any of the above.
