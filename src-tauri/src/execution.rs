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
    pub turn: String,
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
        self.started_ms < other.finished_ms && other.started_ms < self.finished_ms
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
    pub route: String,
    pub tool: String,
    pub outcome: String,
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
    pub(crate) fn begin(&mut self, scope: ScopeIdentity) -> Result<Arc<AtomicBool>, String> {
        if scope.chat.trim().is_empty() || scope.turn.trim().is_empty() {
            return Err("Conversation and turn identities are required.".into());
        }
        if let Some(active_turn) = self.active.get(&scope.chat) {
            return Err(format!("Conversation already has an active turn ({active_turn})."));
        }
        if self.contexts.contains_key(&(scope.chat.clone(), scope.turn.clone())) {
            return Err("This turn identity was already used.".into());
        }
        self.active.insert(scope.chat.clone(), scope.turn.clone());
        let cancel = Arc::new(AtomicBool::new(false));
        self.contexts.insert((scope.chat.clone(), scope.turn.clone()), Context {
            scope, cancel: cancel.clone(), spans: Vec::new(), receipts: Vec::new(),
        });
        Ok(cancel)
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
        self.find_mut(chat, turn)?.spans.push(span);
        Ok(())
    }

    pub(crate) fn record_receipt(&mut self, chat: &str, turn: &str, receipt: Receipt) -> Result<(), String> {
        if receipt.chat != chat || receipt.turn != turn {
            return Err("Receipt does not belong to this execution context.".into());
        }
        self.find_mut(chat, turn)?.receipts.push(receipt);
        Ok(())
    }

    pub(crate) fn receipts(&self, chat: &str, turn: &str) -> Result<&[Receipt], String> {
        Ok(&self.find(chat, turn)?.receipts)
    }

    pub(crate) fn register_approval(&mut self, ticket: ApprovalTicket) -> Result<(), String> {
        if ticket.chat.trim().is_empty() || ticket.turn.trim().is_empty() || ticket.request.trim().is_empty()
            || ticket.effect_digest.trim().is_empty() {
            return Err("Approval ownership fields are required.".into());
        }
        self.find(&ticket.chat, &ticket.turn)?;
        let key = (ticket.chat.clone(), ticket.turn.clone(), ticket.request.clone());
        if self.approvals.contains_key(&key) {
            return Err("Approval request identity was already used.".into());
        }
        self.approvals.insert(key, ticket);
        Ok(())
    }

    pub(crate) fn open_approval(&mut self, chat: &str, turn: &str, request: &str, effect_digest: &str) -> Result<(), String> {
        let ticket = self.approvals.get(&(chat.to_string(), turn.to_string(), request.to_string()))
            .ok_or("Approval request does not belong to this execution context.")?;
        if ticket.chat != chat || ticket.turn != turn || ticket.effect_digest != effect_digest {
            return Err("Approval request identity or effect changed.".into());
        }
        Ok(())
    }

    pub(crate) fn cancel(&mut self, chat: &str, turn: &str) -> Result<(), String> {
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
            chat: chat.into(), turn: turn.into(), workspace: root.into(), grant_epoch: "g1".into(),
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
        let receipt_a = Receipt { chat: "chat-a".into(), turn: "turn-a".into(), route: "sovereign".into(), tool: "read_file".into(), outcome: "ok".into() };
        let receipt_b = Receipt { chat: "chat-b".into(), turn: "turn-b".into(), route: "openrouter-direct".into(), tool: "none".into(), outcome: "ok".into() };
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
