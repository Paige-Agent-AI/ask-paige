//! PAIGE Desktop — conversation compaction (gap M-03).
//!
//! Pure, deterministic history-window selection for long chats. Zero model
//! inference: selection is byte-budget arithmetic over the existing
//! `serde_json::Value` history, stable under replay.
//!
//! Ownership: Dev Session 01 (branch `paige/inventory-exercise`). This module
//! is self-contained; the ask.rs call-site proposal lives in
//! `recovery/PAIGE-COMPACTION-HANDBACK.md` and is NOT applied here.
//!
//! Semantics of [`select_history_window`]:
//! - A message is *pinned* when its `id` string field, or its `content`
//!   string field, exactly equals one of the `pinned_turns` strings.
//! - Pinned messages are reserved against `byte_budget` first. If the pinned
//!   set alone exceeds the budget the call REFUSES with
//!   [`WindowError::PinnedExceedsBudget`] — never a silent drop.
//! - Remaining budget is filled greedily from the NEWEST unpinned message
//!   backwards; a message is kept only if its full serialized UTF-8 byte
//!   length fits (`<=`, so an exact boundary keeps the message).
//! - `kept` preserves original chronological order. `dropped` counts omitted
//!   messages. `digest_note` is a deterministic, human-readable record of the
//!   decision, including an FNV-1a fingerprint of the kept window.

#![allow(dead_code)] // wired into the crate but not yet called from ask.rs (handback pending)

use serde_json::Value;

/// Outcome of a successful compaction: the kept window in chronological
/// order, how many turns were dropped, and a deterministic digest note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Window {
    /// Kept messages, original chronological order preserved.
    pub kept: Vec<Value>,
    /// Number of messages omitted from the window.
    pub dropped: usize,
    /// Deterministic description of what was kept/dropped and why.
    pub digest_note: String,
}

/// Honest refusal when even the pinned set cannot fit the budget.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WindowError {
    PinnedExceedsBudget {
        pinned_bytes: usize,
        byte_budget: usize,
    },
}

/// Byte footprint of one message as counted against the budget:
/// the length of its canonical `serde_json` serialization (UTF-8 bytes).
fn message_bytes(message: &Value) -> usize {
    serde_json::to_string(message).map(|s| s.len()).unwrap_or(usize::MAX)
}

/// A turn is pinned when its `id` or string `content` exactly matches one of
/// the pinned-turn keys. Exact equality only — no fuzzy or model inference.
fn is_pinned(message: &Value, pinned_turns: &[&str]) -> bool {
    if pinned_turns.is_empty() {
        return false;
    }
    let id = message.get("id").and_then(Value::as_str);
    if let Some(id) = id {
        if pinned_turns.contains(&id) {
            return true;
        }
    }
    let content = message.get("content").and_then(Value::as_str);
    if let Some(content) = content {
        return pinned_turns.contains(&content);
    }
    false
}

/// Deterministic FNV-1a 64-bit fingerprint over the kept window, so replayed
/// identical inputs produce an identical digest even if callers reorder later.
fn fingerprint(kept: &[Value]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for message in kept {
        for byte in serde_json::to_string(message).unwrap_or_default().as_bytes() {
            hash ^= *byte as u64;
            hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
    format!("{hash:016x}")
}

/// Select the newest-fitting history window under `byte_budget`, always
/// honoring `pinned_turns`. See module docs for full semantics.
pub fn select_history_window(
    messages: &[Value],
    byte_budget: usize,
    pinned_turns: &[&str],
) -> Result<Window, WindowError> {
    // 1. Reserve budget for pinned turns first, in original order.
    let mut keep: Vec<bool> = vec![false; messages.len()];
    let mut pinned_bytes = 0usize;
    let mut pinned_count = 0usize;
    for (index, message) in messages.iter().enumerate() {
        if is_pinned(message, pinned_turns) {
            keep[index] = true;
            pinned_bytes = pinned_bytes.saturating_add(message_bytes(message));
            pinned_count += 1;
        }
    }
    if pinned_bytes > byte_budget {
        // Honest refusal: never silently drop a pinned turn.
        return Err(WindowError::PinnedExceedsBudget {
            pinned_bytes,
            byte_budget,
        });
    }

    // 2. Fill the remaining budget greedily, newest unpinned first.
    let mut remaining = byte_budget - pinned_bytes;
    for index in (0..messages.len()).rev() {
        if keep[index] {
            continue;
        }
        let size = message_bytes(&messages[index]);
        if size <= remaining {
            keep[index] = true;
            remaining -= size;
        }
    }

    // 3. Emit the kept window in chronological order with a stable digest.
    let kept: Vec<Value> = messages
        .iter()
        .enumerate()
        .filter(|(index, _)| keep[*index])
        .map(|(_, message)| message.clone())
        .collect();
    let dropped = messages.len() - kept.len();
    let kept_bytes = byte_budget - remaining;
    let digest_note = format!(
        "compaction v1: kept {}/{} turns ({}B of {}B budget), dropped {} oldest-until-full unpinned, \
         pinned kept {}/{}; fnv1a={}",
        kept.len(),
        messages.len(),
        kept_bytes,
        byte_budget,
        dropped,
        pinned_count,
        pinned_count,
        fingerprint(&kept),
    );
    Ok(Window {
        kept,
        dropped,
        digest_note,
    })
}

// ---------------------------------------------------------------------------
// Tests (failing-first). Pure: no filesystem, no config dir, no DPAPI, no
// %APPDATA% — nothing to scope-isolate; SEIR is satisfied by construction.
// ---------------------------------------------------------------------------
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn msg(role: &str, content: &str) -> Value {
        json!({ "role": role, "content": content })
    }

    /// Serialized byte length of `content`-bodies, used to size budgets
    /// exactly at boundaries.
    fn bytes_of(value: &Value) -> usize {
        message_bytes(value)
    }

    // 1. Empty history: nothing kept, nothing dropped, digest still emitted.
    #[test]
    fn empty_history_yields_empty_window() {
        let window = select_history_window(&[], 1024, &[]).expect("empty is valid");
        assert!(window.kept.is_empty());
        assert_eq!(window.dropped, 0);
        assert!(!window.digest_note.is_empty());
    }

    // 2. One huge unpinned message: dropped, not truncated.
    #[test]
    fn single_huge_message_is_dropped_not_truncated() {
        let huge = msg("user", &"x".repeat(4096));
        let window = select_history_window(&[huge.clone()], 16, &[]).expect("refusal only for pinned");
        assert!(window.kept.is_empty());
        assert_eq!(window.dropped, 1);
        // The original message must be untouched (no mid-string cutting).
        assert_eq!(huge["content"].as_str().unwrap().len(), 4096);
    }

    // 3. Exact boundary: a message whose bytes == budget is KEPT; one byte
    //    over is dropped whole (never truncated).
    #[test]
    fn exact_boundary_keeps_one_over_drops() {
        let a = msg("user", "alpha");
        let exact = bytes_of(&a);
        let window = select_history_window(&[a.clone()], exact, &[]).unwrap();
        assert_eq!(window.kept, vec![a.clone()]);
        assert_eq!(window.dropped, 0);
        let window = select_history_window(&[a], exact - 1, &[]).unwrap();
        assert!(window.kept.is_empty());
        assert_eq!(window.dropped, 1);
    }

    // 4. Unicode/emoji safety: budget is counted in UTF-8 BYTES of the
    //    serialization; kept content round-trips intact (no split chars).
    #[test]
    fn unicode_emoji_budget_is_utf8_byte_accurate() {
        // "🎉" is 4 UTF-8 bytes but 1 grapheme; "é" (U+00E9) is 2 bytes.
        let emoji = msg("user", "🎉 café");
        let plain = msg("assistant", "ok");
        let emoji_bytes = bytes_of(&emoji);
        // History order: plain (older) then emoji (newest). Newest-first
        // filling considers emoji before plain.
        // Exact fit for both keeps both; a budget fitting only the newest
        // keeps the emoji message whole, dropping the plain one.
        let both = select_history_window(
            &[plain.clone(), emoji.clone()],
            emoji_bytes + bytes_of(&plain),
            &[],
        )
        .unwrap();
        assert_eq!(both.kept, vec![plain.clone(), emoji.clone()]);
        let tight = select_history_window(&[plain.clone(), emoji.clone()], emoji_bytes, &[]).unwrap();
        assert_eq!(tight.kept, vec![emoji.clone()]);
        assert_eq!(tight.dropped, 1);
        // Content survived serialization round-trip intact.
        assert_eq!(tight.kept[0]["content"].as_str().unwrap(), "🎉 café");
        assert!(emoji_bytes > "🎉 café".len(), "emoji must cost more bytes than chars");
    }

    // 5. Pinned precedence: an OLD pinned turn is kept while NEWER unpinned
    //    turns are dropped.
    #[test]
    fn pinned_old_turn_survives_while_newer_drop() {
        let pinned = msg("user", "pin-me-please");
        let mid = msg("assistant", "mid-sized reply one");
        let last = msg("assistant", "mid-sized reply two");
        // Budget: exactly pinned + one mid message. Newest unpinned (last)
        // fits; mid is then dropped; pinned always kept.
        let budget = bytes_of(&pinned) + bytes_of(&last);
        let window = select_history_window(
            &[pinned.clone(), mid.clone(), last.clone()],
            budget,
            &["pin-me-please"],
        )
        .unwrap();
        assert_eq!(window.kept, vec![pinned.clone(), last.clone()]);
        assert_eq!(window.dropped, 1);
        // Chronological order preserved even though pinned was considered first.
        assert_eq!(window.kept[0], pinned);
    }

    // 6. Pinned-over-budget refusal: honest error, never a silent drop.
    #[test]
    fn pinned_over_budget_refuses_with_details() {
        let pinned = msg("user", &"P".repeat(500));
        // An empty pinned key must not match anything: normal drop path
        // (budget 16 fits neither message).
        let window =
            select_history_window(&[pinned.clone(), msg("assistant", "tiny")], 16, &[""]).unwrap();
        assert_eq!(window.dropped, 2);

        let result = select_history_window(
            &[pinned.clone()],
            10,
            &[pinned["content"].as_str().unwrap()],
        );
        match result {
            Err(WindowError::PinnedExceedsBudget { pinned_bytes, byte_budget }) => {
                assert_eq!(pinned_bytes, bytes_of(&pinned));
                assert_eq!(byte_budget, 10);
            }
            other => panic!("expected PinnedExceedsBudget, got {other:?}"),
        }
    }

    // 6b. Multiple pinned whose total EXACTLY equals the budget: Ok, only
    //     pinned kept, everything else dropped (boundary is inclusive).
    #[test]
    fn pinned_exactly_at_budget_is_accepted() {
        let p1 = msg("user", "one");
        let p2 = msg("user", "two");
        let budget = bytes_of(&p1) + bytes_of(&p2);
        let window =
            select_history_window(&[p1.clone(), msg("assistant", "nope"), p2.clone()], budget, &["one", "two"])
                .unwrap();
        assert_eq!(window.kept, vec![p1, p2]);
        assert_eq!(window.dropped, 1);
    }

    // 7. Determinism: two calls on the same inputs produce byte-identical
    //    windows (including digest note) — stable under replay.
    #[test]
    fn determinism_across_two_calls() {
        let history: Vec<Value> = (0..25)
            .map(|i| msg(if i % 2 == 0 { "user" } else { "assistant" }, &format!("turn {i} with some filler text")))
            .collect();
        let first = select_history_window(&history, 180, &["turn 3 with some filler text"]).unwrap();
        let second = select_history_window(&history, 180, &["turn 3 with some filler text"]).unwrap();
        assert_eq!(first, second);
        assert_eq!(first.digest_note, second.digest_note);
        assert_eq!(first.dropped, 25 - first.kept.len());
        // Digest references the fingerprint so consumers can detect drift.
        assert!(first.digest_note.contains("fnv1a="), "digest must carry fingerprint: {}", first.digest_note);
    }

    // 8. Zero budget with no pins: everything dropped, no error.
    #[test]
    fn zero_budget_drops_everything_when_unpinned() {
        let history = vec![msg("user", "a"), msg("assistant", "b")];
        let window = select_history_window(&history, 0, &[]).unwrap();
        assert!(window.kept.is_empty());
        assert_eq!(window.dropped, 2);
    }

    // 8b. Pinned via `id` field (not content) — id keys take effect too.
    #[test]
    fn pinned_matches_on_id_field() {
        let anchored = json!({ "id": "anchor-7", "role": "user", "content": "short note" });
        let filler = msg("assistant", &"f".repeat(200));
        let budget = bytes_of(&anchored) + 10; // filler alone cannot fit
        let window = select_history_window(&[anchored.clone(), filler], budget, &["anchor-7"]).unwrap();
        assert_eq!(window.kept, vec![anchored]);
        assert_eq!(window.dropped, 1);
    }
}
