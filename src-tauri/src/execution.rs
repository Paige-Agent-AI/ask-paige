#![allow(dead_code)]
//! Independently scoped conversation and Work execution contexts.
//!
//! Foundation for the P0 Independent and Concurrent Execution requirement:
//! each conversation/turn owns its scope, approval tickets, cancellation flag,
//! receipts and observed execution spans. Two different conversations may be
//! active at once while the same conversation stays exclusive; no approval,
//! cancel, receipt or span can cross contexts.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct ScopeIdentity {
    pub chat: String,
    /// Saved conversation turn / Work continuity identity.
    pub turn: String,
    /// Fresh immutable native execution attempt; distinct from `turn` on resume.
    pub attempt: String,
    pub workspace: String,
    pub grant_epoch: String,
    pub mode: String,
    pub selection: String,
    pub provider: String,
    pub model: String,
    pub session: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ExecutionSpan {
    pub kind: String, // "model" | "tool"
    pub name: String,
    pub started_ms: i64,
    pub finished_ms: i64,
}

impl ExecutionSpan {
    fn overlaps(&self, other: &ExecutionSpan) -> bool {
        self.started_ms.max(other.started_ms) < self.finished_ms.min(other.finished_ms)
    }
}

#[derive(Clone, Debug)]
pub(crate) struct ApprovalTicket {
    pub chat: String,
    pub turn: String,
    pub request: String,
    pub effect_digest: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Receipt {
    pub chat: String,
    pub turn: String,
    /// Producing execution attempt; must match the registry context at ingestion.
    pub attempt: String,
    pub route: String,
    pub tool: String,
    pub outcome: String,
}

// Workers observe cancellation. Only the registry can request it.
#[derive(Clone, Debug)]
pub(crate) struct CancellationWatch(Arc<AtomicBool>);

impl CancellationWatch {
    pub(crate) fn load(&self, order: Ordering) -> bool {
        self.0.load(order)
    }
}

struct Context {
    scope: ScopeIdentity,
    cancel: Arc<AtomicBool>,
    spans: Vec<ExecutionSpan>,
    receipts: Vec<Receipt>,
}

#[derive(Default)]
pub(crate) struct ExecutionRegistry {
    active: HashMap<String, String>, // chat -> turn
    contexts: HashMap<(String, String), Context>,
    approvals: HashMap<(String, String, String), ApprovalTicket>,
}

impl ExecutionRegistry {
    pub(crate) fn begin(&mut self, scope: ScopeIdentity) -> Result<CancellationWatch, String> {
        if scope.chat.trim().is_empty() || scope.turn.trim().is_empty() || scope.attempt.trim().is_empty() {
            return Err("Conversation, turn and attempt identities are required.".into());
        }
        if let Some(active_attempt) = self.active.get(&scope.chat) {
            return Err(format!("Conversation already has an active attempt ({active_attempt})."));
        }
        if self.contexts.contains_key(&(scope.chat.clone(), scope.attempt.clone())) {
            return Err("This execution attempt identity was already used.".into());
        }
        self.active.insert(scope.chat.clone(), scope.attempt.clone());
        let cancel = Arc::new(AtomicBool::new(false));
        self.contexts.insert((scope.chat.clone(), scope.attempt.clone()), Context {
            scope, cancel: cancel.clone(), spans: Vec::new(), receipts: Vec::new(),
        });
        Ok(CancellationWatch(cancel))
    }

    fn find(&self, chat: &str, turn: &str) -> Result<&Context, String> {
        self.contexts.get(&(chat.to_string(), turn.to_string()))
            .ok_or_else(|| "Unknown execution context.".into())
    }

    fn find_mut(&mut self, chat: &str, turn: &str) -> Result<&mut Context, String> {
        self.contexts.get_mut(&(chat.to_string(), turn.to_string()))
            .ok_or_else(|| "Unknown execution context.".into())
    }

    pub(crate) fn record_span(&mut self, chat: &str, turn: &str, span: ExecutionSpan) -> Result<(), String> {
        if span.finished_ms < span.started_ms {
            return Err("Execution span ends before it starts.".into());
        }
        if span.kind != "model" && span.kind != "tool" {
            return Err("Unsupported execution span kind.".into());
        }
        self.active_control(chat, turn)?;
        self.find_mut(chat, turn)?.spans.push(span);
        Ok(())
    }

    pub(crate) fn record_receipt(&mut self, chat: &str, turn: &str, receipt: Receipt) -> Result<(), String> {
        // The address is the fresh attempt key; the receipt carries the durable Work turn.
        let expected_turn = self.active_control(chat, turn)?.scope.turn.clone();
        if receipt.chat != chat || receipt.turn != expected_turn || receipt.attempt != turn {
            return Err("Receipt does not belong to this execution context, durable turn and producing attempt.".into());
        }
        self.find_mut(chat, turn)?.receipts.push(receipt);
        Ok(())
    }

    pub(crate) fn receipts(&self, chat: &str, turn: &str) -> Result<&[Receipt], String> {
        Ok(&self.find(chat, turn)?.receipts)
    }

    // Historical scopes remain inspectable. Only the live owner may accept controls.
    fn live_control(&self, chat: &str, turn: &str) -> Result<&Context, String> {
        let context = self.find(chat, turn)?;
        if self.active_turn(chat) != Some(turn) || context.cancel.load(Ordering::SeqCst) {
            return Err("This turn has stopped or is no longer active.".into());
        }
        Ok(context)
    }

    // Live ingestion may still drain a cancelled attempt, but a finished/retired
    // attempt is immutable; late authoritative reconciliation must use a distinct path.
    fn active_control(&self, chat: &str, attempt: &str) -> Result<&Context, String> {
        let context = self.find(chat, attempt)?;
        if self.active_turn(chat) != Some(attempt) {
            return Err("This attempt has stopped or is no longer active.".into());
        }
        Ok(context)
    }

    pub(crate) fn register_approval(&mut self, ticket: ApprovalTicket) -> Result<(), String> {
        if ticket.chat.trim().is_empty() || ticket.turn.trim().is_empty() || ticket.request.trim().is_empty()
            || ticket.effect_digest.trim().is_empty() {
            return Err("Approval ownership fields are required.".into());
        }
        self.live_control(&ticket.chat, &ticket.turn)?;
        let key = (ticket.chat.clone(), ticket.turn.clone(), ticket.request.clone());
        if self.approvals.contains_key(&key) {
            return Err("Approval request identity was already used.".into());
        }
        self.approvals.insert(key, ticket);
        Ok(())
    }

    pub(crate) fn open_approval(&mut self, chat: &str, turn: &str, request: &str, effect_digest: &str) -> Result<(), String> {
        self.live_control(chat, turn)?;
        let ticket = self.approvals.get(&(chat.to_string(), turn.to_string(), request.to_string()))
            .ok_or("Approval request does not belong to this execution context.")?;
        if ticket.chat != chat || ticket.turn != turn || ticket.effect_digest != effect_digest {
            return Err("Approval request identity or effect changed.".into());
        }
        Ok(())
    }

    pub(crate) fn cancel(&mut self, chat: &str, turn: &str) -> Result<(), String> {
        // Keep repeated cancellation idempotent while the worker drains.
        if self.active_turn(chat) != Some(turn) {
            return Err("This turn is no longer active.".into());
        }
        let context = self.find(chat, turn)?;
        context.cancel.store(true, Ordering::SeqCst);
        Ok(())
    }

    pub(crate) fn is_cancelled(&self, chat: &str, turn: &str) -> Result<bool, String> {
        Ok(self.find(chat, turn)?.cancel.load(Ordering::SeqCst))
    }

    pub(crate) fn finish(&mut self, chat: &str, turn: &str) -> Result<(), String> {
        self.find(chat, turn)?;
        if self.active.get(chat).is_some_and(|active| active == turn) {
            self.active.remove(chat);
        }
        Ok(())
    }

    pub(crate) fn active_turn(&self, chat: &str) -> Option<&str> {
        self.active.get(chat).map(String::as_str)
    }

    /// True only when actual recorded model/tool execution spans overlap.
    /// UI activity or queued work is never evidence.
    pub(crate) fn has_overlapping_execution(&self, a: (&str, &str), b: (&str, &str)) -> Result<bool, String> {
        let first = self.find(a.0, a.1)?;
        let second = self.find(b.0, b.1)?;
        if first.scope.chat == second.scope.chat {
            return Err("Overlap requires two distinct conversation contexts.".into());
        }
        Ok(first.spans.iter().any(|left| second.spans.iter().any(|right| left.overlaps(right))))
    }

    pub(crate) fn scope(&self, chat: &str, turn: &str) -> Result<&ScopeIdentity, String> {
        Ok(&self.find(chat, turn)?.scope)
    }
}

#[derive(Default)]
pub(crate) struct SharedExecution {
    inner: Mutex<ExecutionRegistry>,
}

impl SharedExecution {
    pub(crate) fn lock(&self) -> std::sync::MutexGuard<'_, ExecutionRegistry> {
        self.inner.lock().unwrap_or_else(|error| error.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scope(chat: &str, turn: &str, root: &str, provider: &str, model: &str) -> ScopeIdentity {
        ScopeIdentity {
            chat: chat.into(), turn: turn.into(), attempt: turn.into(), workspace: root.into(), grant_epoch: "g1".into(),
            mode: "build".into(), selection: "explicit".into(), provider: provider.into(),
            model: model.into(), session: format!("ses-{chat}"),
        }
    }

    #[test]
    fn independent_contexts_overlap_while_same_conversation_stays_exclusive() {
        let mut registry = ExecutionRegistry::default();
        let a = scope("chat-a", "turn-a", "C:/repo-a", "sovereign", "qwen");
        let b = scope("chat-b", "turn-b", "C:/doc-b", "openrouter-direct", "free");
        registry.begin(a.clone()).unwrap();
        registry.begin(b.clone()).unwrap();
        assert_eq!(registry.active_turn("chat-a"), Some("turn-a"));
        assert_eq!(registry.active_turn("chat-b"), Some("turn-b"));
        assert!(registry.begin(scope("chat-a", "turn-a2", "C:/repo-a", "sovereign", "qwen")).is_err());
        assert!(registry.begin(scope("chat-a", "turn-a", "C:/repo-a", "sovereign", "qwen")).is_err());
        registry.record_span("chat-a", "turn-a", ExecutionSpan { kind: "model".into(), name: "model_round".into(), started_ms: 100, finished_ms: 500 }).unwrap();
        registry.record_span("chat-b", "turn-b", ExecutionSpan { kind: "model".into(), name: "model_round".into(), started_ms: 300, finished_ms: 700 }).unwrap();
        registry.record_span("chat-a", "turn-a", ExecutionSpan { kind: "tool".into(), name: "read_file".into(), started_ms: 600, finished_ms: 650 }).unwrap();
        assert!(registry.has_overlapping_execution(("chat-a", "turn-a"), ("chat-b", "turn-b")).unwrap());
        assert_eq!(registry.scope("chat-a", "turn-a").unwrap().workspace, "C:/repo-a");
        assert_eq!(registry.scope("chat-b", "turn-b").unwrap().model, "free");
    }

    #[test]
    fn sequential_or_touching_spans_are_not_overlap_evidence() {
        let mut registry = ExecutionRegistry::default();
        registry.begin(scope("chat-a", "turn-a", "C:/a", "sovereign", "qwen")).unwrap();
        registry.begin(scope("chat-b", "turn-b", "C:/b", "openrouter-direct", "free")).unwrap();
        registry.record_span("chat-a", "turn-a", ExecutionSpan { kind: "model".into(), name: "m".into(), started_ms: 100, finished_ms: 500 }).unwrap();
        registry.record_span("chat-b", "turn-b", ExecutionSpan { kind: "model".into(), name: "m".into(), started_ms: 500, finished_ms: 900 }).unwrap();
        assert!(!registry.has_overlapping_execution(("chat-a", "turn-a"), ("chat-b", "turn-b")).unwrap());
        registry.record_span("chat-b", "turn-b", ExecutionSpan { kind: "tool".into(), name: "read_file".into(), started_ms: 400, finished_ms: 600 }).unwrap();
        assert!(registry.has_overlapping_execution(("chat-a", "turn-a"), ("chat-b", "turn-b")).unwrap());
    }

    #[test]
    fn approvals_cancel_and_receipts_are_isolated_per_context() {
        let mut registry = ExecutionRegistry::default();
        registry.begin(scope("chat-a", "turn-a", "C:/a", "sovereign", "qwen")).unwrap();
        registry.begin(scope("chat-b", "turn-b", "C:/b", "openrouter-direct", "free")).unwrap();
        registry.register_approval(ApprovalTicket { chat: "chat-a".into(), turn: "turn-a".into(), request: "req-1".into(), effect_digest: "effect-a".into() }).unwrap();
        registry.register_approval(ApprovalTicket { chat: "chat-b".into(), turn: "turn-b".into(), request: "req-1".into(), effect_digest: "effect-b".into() }).unwrap();
        assert!(registry.enter_open(("chat-a", "turn-a", "req-1", "effect-a")).is_ok());
        assert!(registry.enter_open(("chat-a", "turn-a", "req-1", "effect-b")).is_err());
        assert!(registry.enter_open(("chat-a", "turn-a", "req-2", "effect-a")).is_err());
        assert!(registry.enter_open(("chat-b", "turn-a", "req-1", "effect-a")).is_err());
        registry.cancel("chat-a", "turn-a").unwrap();
        assert!(registry.is_cancelled("chat-a", "turn-a").unwrap());
        assert!(!registry.is_cancelled("chat-b", "turn-b").unwrap());
        let receipt_a = Receipt { chat: "chat-a".into(), turn: "turn-a".into(), attempt: "turn-a".into(), route: "sovereign".into(), tool: "read_file".into(), outcome: "ok".into() };
        let receipt_b = Receipt { chat: "chat-b".into(), turn: "turn-b".into(), attempt: "turn-b".into(), route: "openrouter-direct".into(), tool: "none".into(), outcome: "ok".into() };
        registry.record_receipt("chat-a", "turn-a", receipt_a.clone()).unwrap();
        registry.record_receipt("chat-b", "turn-b", receipt_b.clone()).unwrap();
        assert!(registry.record_receipt("chat-a", "turn-a", Receipt { chat: "chat-b".into(), ..receipt_b }).is_err());
        assert_eq!(registry.receipts("chat-a", "turn-a").unwrap(), &[receipt_a]);
        assert_eq!(registry.receipts("chat-b", "turn-b").unwrap().len(), 1);
        registry.finish("chat-a", "turn-a").unwrap();
        assert_eq!(registry.active_turn("chat-a"), None);
        assert_eq!(registry.active_turn("chat-b"), Some("turn-b"));
    }

    impl ExecutionRegistry {
        fn enter_open(&mut self, key: (&str, &str, &str, &str)) -> Result<(), String> {
            self.open_approval(key.0, key.1, key.2, key.3)
        }
    }
}

#[cfg(test)]
mod continuity_102 {
    use super::*;

    fn begin(r: &mut ExecutionRegistry, chat: &str, turn: &str) -> impl Fn() -> bool + use<> {
        let watch = r.begin(ScopeIdentity {
            chat: chat.into(), turn: turn.into(), attempt: turn.into(), workspace: format!("workspace-{chat}"),
            grant_epoch: format!("grant-{turn}"), mode: "build".into(), selection: "explicit".into(),
            provider: "fixture".into(), model: "fixture".into(), session: format!("session-{chat}"),
        }).unwrap();
        move || watch.load(Ordering::SeqCst)
    }

    fn ticket(chat: &str, turn: &str, id: &str) -> ApprovalTicket {
        ApprovalTicket { chat: chat.into(), turn: turn.into(), request: id.into(),
            effect_digest: format!("action-{chat}-{turn}") }
    }

    #[test]
    fn stop_signal_survives_drain_and_never_marks_successor() {
        let mut r = ExecutionRegistry::default();
        let watch = begin(&mut r,"a","1");
        assert!(!watch());
        r.cancel("a","1").unwrap();
        r.cancel("a","1").unwrap();
        r.finish("a","1").unwrap();
        let next = begin(&mut r,"a","2");
        assert!(watch());
        assert!(!next());
    }

    fn pair() -> ExecutionRegistry {
        let mut r = ExecutionRegistry::default();
        for chat in ["a","b"] {
            let _ = begin(&mut r,chat,"1");
            r.register_approval(ticket(chat,"1","req")).unwrap();
        }
        r
    }

    #[test]
    fn cancelled_cannot_reopen_but_neighbor_can() {
        let mut r = pair();
        r.cancel("a","1").unwrap();
        assert!(r.open_approval("a","1","req","action-a-1").is_err());
        r.open_approval("b","1","req","action-b-1").unwrap();
    }

    #[test]
    fn stopped_worker_cannot_request_another_approval() {
        let mut r = ExecutionRegistry::default();
        let stopped = begin(&mut r,"a","1");
        r.cancel("a","1").unwrap();
        assert!(stopped());
        assert!(r.register_approval(ticket("a","1","late")).is_err());
    }

    #[test]
    fn finished_cannot_request_approval() {
        let mut r = pair();
        r.finish("a","1").unwrap();
        assert!(r.register_approval(ticket("a","1","late")).is_err());
    }

    #[test]
    fn finished_cannot_reopen_after_successor_starts() {
        let mut r = pair();
        r.finish("a","1").unwrap();
        let _ = begin(&mut r,"a","2");
        r.register_approval(ticket("a","2","req")).unwrap();
        assert!(r.open_approval("a","1","req","action-a-1").is_err());
        assert!(r.open_approval("a","2","req","action-a-1").is_err());
        r.open_approval("a","2","req","action-a-2").unwrap();
    }

    #[test]
    fn old_cancel_is_rejected_after_handoff() {
        let mut r = pair();
        r.finish("a","1").unwrap();
        let next = begin(&mut r,"a","2");
        assert!(r.cancel("a","1").is_err());
        assert!(!r.is_cancelled("a","1").unwrap());
        assert!(!next());
        assert_eq!(r.active_turn("a"),Some("2"));
    }

    #[test]
    fn preserve_scoped_history_during_cancellation_and_recovery() {
        let mut r = pair();
        r.cancel("a","1").unwrap();
        r.record_receipt("a","1",Receipt {chat:"a".into(),turn:"1".into(),attempt:"1".into(),route:"fixture".into(),
            tool:"read".into(),outcome:"stopped".into()}).unwrap();
        r.finish("a","1").unwrap();
        let _ = begin(&mut r,"a","2");
        assert_eq!(r.receipts("a","1").unwrap()[0].outcome,"stopped");
        assert!(r.receipts("a","2").unwrap().is_empty());
        assert!(r.receipts("b","1").unwrap().is_empty());
        assert_ne!(r.scope("a","1").unwrap().grant_epoch,r.scope("a","2").unwrap().grant_epoch);
    }

    fn intersects(a:(i64,i64), b:(i64,i64)) -> bool {
        let mut r = pair();
        for (chat,(started_ms,finished_ms)) in [("a",a),("b",b)] {
            r.record_span(chat,"1",ExecutionSpan{kind:"model".into(),name:"fixture".into(),
                started_ms,finished_ms}).unwrap();
        }
        r.has_overlapping_execution(("a","1"),("b","1")).unwrap()
    }

    #[test]
    fn fresh_attempt_allows_same_saved_turn_resume_and_rejects_old_attempt_controls() {
        let mut r = ExecutionRegistry::default();
        let first = r.begin(ScopeIdentity {
            chat: "a".into(), turn: "saved-turn-9".into(), attempt: "attempt-1".into(),
            workspace: "C:/a".into(), grant_epoch: "g1".into(), mode: "build".into(),
            selection: "explicit".into(), provider: "sovereign".into(), model: "qwen".into(),
            session: "ses-a".into(),
        }).unwrap();
        r.cancel("a", "attempt-1").unwrap();
        assert!(first.load(Ordering::SeqCst));
        r.finish("a", "attempt-1").unwrap();
        let second = r.begin(ScopeIdentity {
            chat: "a".into(), turn: "saved-turn-9".into(), attempt: "attempt-2".into(),
            workspace: "C:/a".into(), grant_epoch: "g1".into(), mode: "build".into(),
            selection: "explicit".into(), provider: "sovereign".into(), model: "qwen".into(),
            session: "ses-a".into(),
        }).unwrap();
        assert!(!second.load(Ordering::SeqCst));
        assert_eq!(r.active_turn("a"), Some("attempt-2"));
        assert!(r.cancel("a", "attempt-1").is_err());
        assert!(r.is_cancelled("a", "attempt-1").unwrap());
        assert!(!r.is_cancelled("a", "attempt-2").unwrap());
        assert_eq!(r.scope("a", "attempt-1").unwrap().turn, "saved-turn-9");
        assert_eq!(r.scope("a", "attempt-2").unwrap().attempt, "attempt-2");
        assert!(r.begin(ScopeIdentity {
            chat: "a".into(), turn: "saved-turn-9".into(), attempt: "attempt-3".into(),
            workspace: "C:/a".into(), grant_epoch: "g1".into(), mode: "build".into(),
            selection: "explicit".into(), provider: "sovereign".into(), model: "qwen".into(),
            session: "ses-a".into(),
        }).is_err(), "same conversation stays exclusive while attempt-2 active");
    }

    #[test]
    fn zero_duration_inside_larger_span_is_not_overlap() {
        assert!(!intersects((1,7),(3,3)));
        assert!(!intersects((3,3),(1,7)));
    }

    #[test]
    fn only_positive_intersection_counts() {
        assert!(!intersects((0,3),(3,6)));
        assert!(!intersects((0,3),(7,9)));
        assert!(intersects((0,3),(2,6)));
        assert!(intersects((0,8),(2,6)));
        assert!(intersects((0,8),(0,8)));
    }
}


#[cfg(test)]
mod r9_attempt_receipts {
    use super::*;

    fn worker() -> ExecutionRegistry {
        let mut registry = ExecutionRegistry::default();
        registry.begin(ScopeIdentity {
            chat: "work-chat".into(), turn: "persistent-turn".into(), attempt: "fresh-attempt".into(),
            workspace: "C:/fixture".into(), grant_epoch: "scope".into(), mode: "build".into(),
            selection: "explicit".into(), provider: "fixture".into(), model: "fixture".into(), session: "fixture".into(),
        }).unwrap();
        registry
    }

    fn receipt(turn: &str) -> Receipt {
        Receipt { chat: "work-chat".into(), turn: turn.into(), attempt: "fresh-attempt".into(), route: "fixture".into(),
            tool: "read_file".into(), outcome: "ok".into() }
    }

    #[test]
    fn live_receipt_retains_saved_turn_and_addresses_fresh_attempt() {
        let mut r = worker();
        let saved = r.scope("work-chat", "fresh-attempt").unwrap().turn.clone();
        assert_eq!(saved, "persistent-turn");
        assert!(r.record_receipt("work-chat", "fresh-attempt", receipt(&saved)).is_ok());
        assert_eq!(r.receipts("work-chat", "fresh-attempt").unwrap()[0].turn, saved);
    }

    #[test]
    fn retired_attempt_rejects_late_receipt() {
        let mut r = worker();
        r.finish("work-chat", "fresh-attempt").unwrap();
        assert!(r.record_receipt("work-chat", "fresh-attempt", receipt("persistent-turn")).is_err());
        assert!(r.receipts("work-chat", "fresh-attempt").unwrap().is_empty());
    }

    #[test]
    fn retired_attempt_rejects_late_span() {
        let mut r = worker();
        r.finish("work-chat", "fresh-attempt").unwrap();
        let span = ExecutionSpan { kind: "tool".into(), name: "read_file".into(), started_ms: 5, finished_ms: 10 };
        assert!(r.record_span("work-chat", "fresh-attempt", span).is_err());
    }

    #[test]
    fn wrong_saved_turn_receipt_is_refused() {
        let mut r = worker();
        assert!(r.record_receipt("work-chat", "fresh-attempt", receipt("other-turn")).is_err());
    }
}


#[cfg(test)]
mod picia_terminal_integration_followup {
    use super::*;

    fn open(r: &mut ExecutionRegistry, attempt: &str) -> CancellationWatch {
        r.begin(ScopeIdentity {
            chat: "work-chat".into(), turn: "persistent-turn".into(), attempt: attempt.into(),
            workspace: "C:/fixture".into(), grant_epoch: "scope".into(), mode: "build".into(),
            selection: "explicit".into(), provider: "fixture".into(), model: "fixture".into(), session: "fixture".into(),
        }).unwrap()
    }

    fn receipt(attempt: &str, tool: &str) -> Receipt {
        Receipt { chat: "work-chat".into(), turn: "persistent-turn".into(), attempt: attempt.into(),
            route: "fixture".into(), tool: tool.into(), outcome: "ok".into() }
    }

    #[test]
    fn completed_receipt_remains_readable_while_successor_cannot_modify_it() {
        let mut r = ExecutionRegistry::default();
        let _original = open(&mut r, "attempt-one");
        let original = receipt("attempt-one", "read_file");
        r.record_receipt("work-chat", "attempt-one", original.clone()).unwrap();
        r.finish("work-chat", "attempt-one").unwrap();
        let successor = open(&mut r, "attempt-two");
        assert_eq!(r.receipts("work-chat", "attempt-one").unwrap(), &[original]);
        assert!(r.record_receipt("work-chat", "attempt-one", receipt("attempt-one", "late-old-event")).is_err());
        assert!(r.cancel("work-chat", "attempt-one").is_err());
        assert!(!successor.load(Ordering::SeqCst));
        assert!(r.receipts("work-chat", "attempt-two").unwrap().is_empty());
    }

    #[test]
    fn cancelled_worker_can_drain_until_finish() {
        let mut r = ExecutionRegistry::default();
        let watch = open(&mut r, "attempt-one");
        r.cancel("work-chat", "attempt-one").unwrap();
        assert!(watch.load(Ordering::SeqCst));
        let terminal = receipt("attempt-one", "terminal-readback");
        r.record_receipt("work-chat", "attempt-one", terminal.clone()).unwrap();
        r.finish("work-chat", "attempt-one").unwrap();
        assert_eq!(r.receipts("work-chat", "attempt-one").unwrap(), &[terminal]);
        assert!(r.record_receipt("work-chat", "attempt-one", receipt("attempt-one", "late-after-finish")).is_err());
    }

    #[test]
    fn successor_rejects_predecessor_produced_receipt_even_if_routed_to_active_attempt() {
        let mut r = ExecutionRegistry::default();
        let _original = open(&mut r, "attempt-one");
        let predecessor_produced = receipt("attempt-one", "read_file");
        r.record_receipt("work-chat", "attempt-one", predecessor_produced.clone()).unwrap();
        r.finish("work-chat", "attempt-one").unwrap();
        let _successor = open(&mut r, "attempt-two");
        assert!(r.record_receipt("work-chat", "attempt-two", predecessor_produced).is_err(),
            "receipt does not carry its original execution attempt; accepting the lookup address alone relabels it");
        assert!(r.receipts("work-chat", "attempt-two").unwrap().is_empty());
    }
}
