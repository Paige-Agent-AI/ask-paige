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
    specialists: HashMap<(String, String), SpecialistRecord>,
}

impl ExecutionRegistry {
    pub(crate) fn begin(&mut self, scope: ScopeIdentity) -> Result<CancellationWatch, String> {
        if scope.chat.trim().is_empty() || scope.turn.trim().is_empty() || scope.attempt.trim().is_empty() {
            return Err("Conversation, turn and attempt identities are required.".into());
        }
        if let Some(active_attempt) = self.active.get(&scope.chat) {
            return Err(format!("Conversation already has an active attempt ({active_attempt})."));
        }
        if self.contexts.contains_key(&(scope.chat.clone(), scope.attempt.clone()))
            || self.contexts.values().any(|context| context.scope.attempt == scope.attempt)
        {
            return Err("This execution attempt identity was already used across active or historical executions.".into());
        }
        if self.specialists.values().any(|record|
            record.binding.attempt_id == scope.attempt
                || record.binding.parent_attempt_id.as_deref() == Some(scope.attempt.as_str()))
        {
            return Err("This execution attempt identity is already bound to a specialist attempt or its parent.".into());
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


#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum SpecialistAttemptStatus {
    Registered,
    Dispatched,
    EffectStarted,
    HandedBack,
    Reconciled,
    Retired,
    Failed,
    Cancelled,
}

/// Durable identity of one child specialist attempt inside an existing Work
/// checkpoint. It never creates a new identity, grant or permission class: it
/// reuses the parent scope, Work, role, lease and verified effect records.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct SpecialistAttemptBinding {
    pub attempt_id: String,
    pub parent_attempt_id: Option<String>,
    pub parent_turn_id: String,
    pub parent_chat_id: String,
    pub work_id: String,
    pub root: String,
    pub tenant: String,
    pub child_agent_id: String,
    pub role_id: String,
    pub role_version: String,
    pub objective_digest: String,
    pub lease_id: String,
    pub lease_expires_at_ms: i64,
    pub grant_epoch: String,
    pub provider: String,
    pub model: String,
    pub session: String,
    pub status: SpecialistAttemptStatus,
    pub effect_intents: Vec<String>,
    pub verified_effect_receipts: Vec<String>,
    pub handback_receipt: Option<String>,
    pub created_at_ms: i64,
    pub ended_at_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct AttemptToken {
    pub attempt_id: String,
}

#[derive(Clone, Debug)]
struct SpecialistRecord {
    binding: SpecialistAttemptBinding,
    checkpoint_digest: Option<String>,
    effect_records: Vec<(String, String)>, // verified effect digest -> receipt id
    recovered_from: Option<String>,
}

fn token(value: &str, field: &str) -> Result<(), String> {
    if value.trim().is_empty() || value != value.trim() || value.chars().count() > 256
        || value.chars().any(|c| c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
    {
        return Err(format!("Specialist {field} is missing or invalid."));
    }
    Ok(())
}

fn digest(value: &str, field: &str) -> Result<(), String> {
    if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f')) {
        return Err(format!("Specialist {field} must be a lowercase sha256 digest."));
    }
    Ok(())
}

pub(crate) fn validate_specialist_binding(binding: &SpecialistAttemptBinding) -> Result<(), String> {
    for (value, field) in [
        (&binding.attempt_id, "attempt_id"), (&binding.parent_turn_id, "parent_turn_id"),
        (&binding.parent_chat_id, "parent_chat_id"), (&binding.work_id, "work_id"),
        (&binding.root, "root"), (&binding.tenant, "tenant"),
        (&binding.child_agent_id, "child_agent_id"), (&binding.role_id, "role_id"),
        (&binding.role_version, "role_version"), (&binding.lease_id, "lease_id"),
        (&binding.grant_epoch, "grant_epoch"), (&binding.provider, "provider"),
        (&binding.model, "model"), (&binding.session, "session"),
    ] {
        token(value, field)?;
    }
    digest(&binding.objective_digest, "objective_digest")?;
    if binding.lease_expires_at_ms <= binding.created_at_ms || binding.created_at_ms < 0 {
        return Err("Specialist lease must expire after creation.".into());
    }
    if binding.parent_attempt_id.as_deref() == Some(binding.attempt_id.as_str())
        || binding.parent_chat_id == binding.child_agent_id
    {
        return Err("Specialist attempt must be distinct from its parent and namespace.".into());
    }
    if binding.status != SpecialistAttemptStatus::Registered
        || !binding.verified_effect_receipts.is_empty()
        || binding.handback_receipt.is_some() || binding.ended_at_ms.is_some()
    {
        return Err("A new specialist binding must start registered without results.".into());
    }
    let mut unique = std::collections::HashSet::new();
    for effect in &binding.effect_intents {
        token(effect, "effect_intent")?;
        if !unique.insert(effect) { return Err("Duplicate specialist effect intent.".into()); }
    }
    Ok(())
}

impl ExecutionRegistry {
    pub(crate) fn register_specialist_attempt(
        &mut self, parent: &ScopeIdentity, binding: SpecialistAttemptBinding, now_ms: i64,
    ) -> Result<AttemptToken, String> {
        validate_specialist_binding(&binding)?;
        self.live_control(&parent.chat, &parent.attempt)?;
        if self.scope(&parent.chat, &parent.attempt)? != parent {
            return Err("Specialist parent scope no longer matches this execution context.".into());
        }
        if binding.parent_chat_id != parent.chat || binding.parent_turn_id != parent.turn
            || binding.parent_attempt_id.as_deref() != Some(parent.attempt.as_str())
            || binding.root != parent.workspace || binding.grant_epoch != parent.grant_epoch
            || binding.provider != parent.provider || binding.model != parent.model
            || binding.session != parent.session
        {
            return Err("Specialist binding does not match its live parent context.".into());
        }
        if now_ms >= binding.lease_expires_at_ms {
            return Err("Specialist lease has expired.".into());
        }
        let key = (parent.chat.clone(), binding.attempt_id.clone());
        if self.contexts.values().any(|context| context.scope.attempt == binding.attempt_id)
            || self.specialists.contains_key(&key)
            || self.specialists.values().any(|r| r.binding.attempt_id == binding.attempt_id)
        {
            return Err("This specialist attempt identity was already used.".into());
        }
        let attempt_id = binding.attempt_id.clone();
        self.specialists.insert(key, SpecialistRecord {
            binding, checkpoint_digest: None, effect_records: Vec::new(), recovered_from: None,
        });
        Ok(AttemptToken { attempt_id })
    }

    fn active_parent(&self, chat: &str, attempt: &str) -> Result<String, String> {
        let parent = self.specialist(chat, attempt)?.parent_attempt_id.clone()
            .ok_or("Specialist attempt has no live parent context.")?;
        self.live_control(chat, &parent)?;
        Ok(parent)
    }

    fn specialist(&self, chat: &str, attempt: &str) -> Result<&SpecialistAttemptBinding, String> {
        self.specialists.get(&(chat.to_string(), attempt.to_string()))
            .map(|record| &record.binding)
            .ok_or_else(|| "Unknown specialist attempt.".into())
    }

    fn specialist_mut(&mut self, chat: &str, attempt: &str) -> Result<&mut SpecialistRecord, String> {
        self.specialists.get_mut(&(chat.to_string(), attempt.to_string()))
            .ok_or_else(|| "Unknown specialist attempt.".into())
    }

    pub(crate) fn bind_specialist_checkpoint(
        &mut self, chat: &str, attempt: &str, work_id: &str, checkpoint_digest: &str,
    ) -> Result<(), String> {
        self.active_parent(chat, attempt)?;
        digest(checkpoint_digest, "checkpoint_digest")?;
        let record = self.specialist_mut(chat, attempt)?;
        if record.binding.work_id != work_id {
            return Err("Specialist checkpoint belongs to another Work.".into());
        }
        if record.binding.status != SpecialistAttemptStatus::Registered || record.checkpoint_digest.is_some() {
            return Err("Specialist checkpoint must bind once before dispatch.".into());
        }
        record.binding.status = SpecialistAttemptStatus::Dispatched;
        record.checkpoint_digest = Some(checkpoint_digest.to_string());
        Ok(())
    }

    pub(crate) fn record_specialist_effect(
        &mut self, chat: &str, attempt: &str, effect_digest: &str, receipt: &str,
        verified_effects: &std::collections::HashSet<String>,
    ) -> Result<(), String> {
        self.active_parent(chat, attempt)?;
        token(effect_digest, "effect_digest")?;
        token(receipt, "effect_receipt")?;
        let record = self.specialist_mut(chat, attempt)?;
        if !matches!(record.binding.status, SpecialistAttemptStatus::Dispatched | SpecialistAttemptStatus::EffectStarted) {
            return Err("Specialist effect can only start after dispatch and before handback.".into());
        }
        if record.binding.verified_effect_receipts.iter().any(|r| r == receipt)
            || record.effect_records.iter().any(|(_, existing)| existing == receipt)
        {
            return Err("This specialist effect receipt was already recorded.".into());
        }
        if record.effect_records.iter().any(|(digest, _)| digest == effect_digest) {
            return Err("This verified specialist effect was already recorded under another receipt.".into());
        }
        if !verified_effects.contains(effect_digest) && !verified_effects.contains(receipt) {
            return Err("Specialist effect has no verified checkpoint effect or target readback.".into());
        }
        if !record.binding.effect_intents.contains(&effect_digest.to_string()) {
            record.binding.effect_intents.push(effect_digest.to_string());
        }
        record.binding.verified_effect_receipts.push(receipt.to_string());
        record.effect_records.push((effect_digest.to_string(), receipt.to_string()));
        record.binding.status = SpecialistAttemptStatus::EffectStarted;
        Ok(())
    }

    pub(crate) fn child_handback(
        &mut self, chat: &str, attempt: &str, receipt: &str,
    ) -> Result<(), String> {
        self.active_parent(chat, attempt)?;
        token(receipt, "handback_receipt")?;
        let record = self.specialist_mut(chat, attempt)?;
        if !matches!(record.binding.status, SpecialistAttemptStatus::Dispatched | SpecialistAttemptStatus::EffectStarted) {
            return Err("A specialist handback is accepted only once after dispatch.".into());
        }
        if record.binding.verified_effect_receipts.len() < record.binding.effect_intents.len() {
            return Err("Specialist handback requires every planned effect intent to have a verified receipt.".into());
        }
        record.binding.handback_receipt = Some(receipt.to_string());
        record.binding.status = SpecialistAttemptStatus::HandedBack;
        Ok(())
    }

    /// Interrupted reopen reconciles the original attempt's verified effect
    /// receipt and returns its handback without replaying or rewriting it.
    /// The original attempt stays terminal; a fresh attempt is required.
    pub(crate) fn reconcile_specialist_recovery(
        &mut self, chat: &str, new_attempt: &str, original_attempt: &str, now_ms: i64,
    ) -> Result<SpecialistAttemptBinding, String> {
        token(new_attempt, "new_attempt")?;
        if new_attempt == original_attempt {
            return Err("Recovery requires a fresh attempt identity.".into());
        }
        let original = self.specialist(chat, original_attempt)?.clone();
        if !matches!(original.status, SpecialistAttemptStatus::EffectStarted | SpecialistAttemptStatus::HandedBack) {
            return Err("Original specialist attempt has no verified effect to reconcile.".into());
        }
        if original.verified_effect_receipts.len() < original.effect_intents.len() {
            return Err("Original specialist planned effects are incomplete; reconciliation refused.".into());
        }
        if original.status == SpecialistAttemptStatus::EffectStarted && original.verified_effect_receipts.is_empty() {
            return Err("Original specialist attempt has no verified effect receipt.".into());
        }
        if original.status == SpecialistAttemptStatus::HandedBack && original.handback_receipt.is_none() {
            return Err("Original specialist handback receipt is missing.".into());
        }
        // Recovery must claim a fresh registered child attempt bound to the same
        // explicit parent Work; an unbound successor label is never accepted.
        let new_record = self.specialists.get(&(chat.to_string(), new_attempt.to_string()))
            .ok_or("Recovery requires a fresh registered specialist attempt bound to this Work.")?;
        if new_record.recovered_from.is_some() {
            return Err("This recovery attempt identity was already used for another child.".into());
        }
        let new_binding = new_record.binding.clone();
        if !matches!(new_binding.status, SpecialistAttemptStatus::Registered | SpecialistAttemptStatus::Dispatched)
            || !new_binding.verified_effect_receipts.is_empty()
            || new_binding.handback_receipt.is_some() || new_binding.ended_at_ms.is_some()
        {
            return Err("Recovery target must be a fresh, unconsumed child attempt.".into());
        }
        if new_binding.parent_chat_id != original.parent_chat_id
            || new_binding.parent_turn_id != original.parent_turn_id
            || new_binding.work_id != original.work_id
            || new_binding.root != original.root || new_binding.tenant != original.tenant
        {
            return Err("Recovery attempt is not bound to the original parent Work.".into());
        }
        if new_binding.objective_digest != original.objective_digest {
            return Err("Recovery attempt objective differs from the original authorized objective; explicit reassignment is required.".into());
        }
        if new_binding.lease_expires_at_ms <= now_ms {
            return Err("Recovery attempt lease has expired.".into());
        }
        let parent = new_binding.parent_attempt_id.clone()
            .ok_or("Recovery attempt has no explicit live parent context.")?;
        if parent == original_attempt {
            return Err("Recovery attempt cannot be its own parent.".into());
        }
        self.live_control(chat, &parent)?;
        // Consume the fresh attempt and terminalize the original effect owner.
        let new_mut = self.specialists.get_mut(&(chat.to_string(), new_attempt.to_string()))
            .ok_or("Unknown recovery attempt.")?;
        new_mut.recovered_from = Some(original_attempt.to_string());
        let record = self.specialists.get_mut(&(chat.to_string(), original_attempt.to_string()))
            .ok_or("Unknown original specialist attempt.")?;
        record.binding.status = SpecialistAttemptStatus::Reconciled;
        record.binding.ended_at_ms = Some(now_ms);
        Ok(record.binding.clone())
    }

    pub(crate) fn retire_specialist_attempt(
        &mut self, chat: &str, attempt: &str, reason: &str, now_ms: i64,
    ) -> Result<(), String> {
        token(reason, "retire_reason")?;
        let record = self.specialist_mut(chat, attempt)?;
        if !matches!(record.binding.status, SpecialistAttemptStatus::HandedBack | SpecialistAttemptStatus::Reconciled) {
            return Err("Only a handed-back or reconciled specialist can be retired.".into());
        }
        record.binding.status = SpecialistAttemptStatus::Retired;
        record.binding.ended_at_ms = Some(now_ms);
        Ok(())
    }

    /// Rehydrate a durable historical specialist attempt after restart so the
    /// authorized resumed parent can reconcile its verified effect and handback.
    pub(crate) fn restore_specialist_attempt(&mut self, binding: SpecialistAttemptBinding) -> Result<(), String> {
        for (value, field) in [
            (&binding.attempt_id, "attempt_id"), (&binding.parent_turn_id, "parent_turn_id"),
            (&binding.parent_chat_id, "parent_chat_id"), (&binding.work_id, "work_id"),
            (&binding.root, "root"), (&binding.tenant, "tenant"),
            (&binding.child_agent_id, "child_agent_id"), (&binding.role_id, "role_id"),
            (&binding.role_version, "role_version"), (&binding.lease_id, "lease_id"),
            (&binding.grant_epoch, "grant_epoch"), (&binding.provider, "provider"),
            (&binding.model, "model"), (&binding.session, "session"),
        ] {
            token(value, field)?;
        }
        digest(&binding.objective_digest, "objective_digest")?;
        if binding.lease_expires_at_ms <= binding.created_at_ms || binding.created_at_ms < 0 {
            return Err("Specialist lease must expire after creation.".into());
        }
        if binding.parent_attempt_id.as_deref() == Some(binding.attempt_id.as_str())
            || binding.parent_chat_id == binding.child_agent_id
        {
            return Err("Specialist attempt must be distinct from its parent and namespace.".into());
        }
        if !matches!(binding.status,
            SpecialistAttemptStatus::EffectStarted | SpecialistAttemptStatus::HandedBack)
        {
            return Err("Only a verified-effect specialist attempt or handed-back advisory can be restored for recovery.".into());
        }
        if binding.verified_effect_receipts.len() < binding.effect_intents.len() {
            return Err("Restored specialist attempt has planned effects without verified receipts.".into());
        }
        if binding.status == SpecialistAttemptStatus::EffectStarted && binding.verified_effect_receipts.is_empty() {
            return Err("Only a verified-effect specialist attempt can be restored for recovery.".into());
        }
        if binding.status == SpecialistAttemptStatus::HandedBack && binding.handback_receipt.is_none() {
            return Err("Restored handed-back specialist attempt has no handback receipt.".into());
        }
        let mut unique = std::collections::HashSet::new();
        for effect in &binding.effect_intents {
            token(effect, "effect_intent")?;
            if !unique.insert(effect) { return Err("Duplicate specialist effect intent.".into()); }
        }
        let key = (binding.parent_chat_id.clone(), binding.attempt_id.clone());
        if self.specialists.contains_key(&key)
            || self.contexts.values().any(|context| context.scope.attempt == binding.attempt_id)
            || self.specialists.values().any(|record| record.binding.attempt_id == binding.attempt_id)
        {
            return Err("This specialist attempt identity was already restored or used.".into());
        }
        self.specialists.insert(key, SpecialistRecord {
            binding, checkpoint_digest: None, effect_records: Vec::new(), recovered_from: None,
        });
        Ok(())
    }

    /// Terminalize an effect-free child that belonged to a closed parent attempt
    /// when a resumed Work admits a fresh native child attempt.
    pub(crate) fn cancel_stale_specialist_attempt(
        &mut self, chat: &str, attempt: &str, reason: &str, now_ms: i64,
    ) -> Result<(), String> {
        token(reason, "cancel_reason")?;
        let record = self.specialist_mut(chat, attempt)?;
        if record.binding.status == SpecialistAttemptStatus::Cancelled {
            return Ok(());
        }
        if !matches!(record.binding.status,
            SpecialistAttemptStatus::Registered | SpecialistAttemptStatus::Dispatched)
            || !record.binding.verified_effect_receipts.is_empty()
            || record.binding.handback_receipt.is_some()
            || !record.effect_records.is_empty()
        {
            return Err("Only an effect-free undispatched specialist attempt can be cancelled on recovery.".into());
        }
        record.binding.status = SpecialistAttemptStatus::Cancelled;
        record.binding.ended_at_ms = Some(now_ms);
        Ok(())
    }

    pub(crate) fn specialist_attempt(&self, chat: &str, attempt: &str) -> Result<&SpecialistAttemptBinding, String> {
        self.specialist(chat, attempt)
    }

    pub(crate) fn specialist_checkpoint_digest(&self, chat: &str, attempt: &str) -> Result<Option<&str>, String> {
        Ok(self.specialists.get(&(chat.to_string(), attempt.to_string()))
            .ok_or("Unknown specialist attempt.")?.checkpoint_digest.as_deref())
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
            chat: chat.into(), turn: turn.into(), attempt: format!("{chat}-{turn}").into(), workspace: format!("workspace-{chat}"),
            grant_epoch: format!("grant-{turn}"), mode: "build".into(), selection: "explicit".into(),
            provider: "fixture".into(), model: "fixture".into(), session: format!("session-{chat}"),
        }).unwrap();
        move || watch.load(Ordering::SeqCst)
    }

    fn ticket(chat: &str, turn: &str, id: &str) -> ApprovalTicket {
        ApprovalTicket { chat: chat.into(), turn: turn.into(), request: id.into(),
            effect_digest: format!("action-{chat}-{}", turn.strip_prefix(&format!("{chat}-")).unwrap_or(turn)) }
    }

    #[test]
    fn stop_signal_survives_drain_and_never_marks_successor() {
        let mut r = ExecutionRegistry::default();
        let watch = begin(&mut r,"a","1");
        assert!(!watch());
        r.cancel("a","a-1").unwrap();
        r.cancel("a","a-1").unwrap();
        r.finish("a","a-1").unwrap();
        let next = begin(&mut r,"a","2");
        assert!(watch());
        assert!(!next());
    }

    fn pair() -> ExecutionRegistry {
        let mut r = ExecutionRegistry::default();
        for chat in ["a","b"] {
            let _ = begin(&mut r,chat,"1");
            r.register_approval(ticket(chat, &format!("{chat}-1"), "req")).unwrap();
        }
        r
    }

    #[test]
    fn cancelled_cannot_reopen_but_neighbor_can() {
        let mut r = pair();
        r.cancel("a","a-1").unwrap();
        assert!(r.open_approval("a","a-1","req","action-a-1").is_err());
        r.open_approval("b","b-1","req","action-b-1").unwrap();
    }

    #[test]
    fn stopped_worker_cannot_request_another_approval() {
        let mut r = ExecutionRegistry::default();
        let stopped = begin(&mut r,"a","1");
        r.cancel("a","a-1").unwrap();
        assert!(stopped());
        assert!(r.register_approval(ticket("a","a-1","late")).is_err());
    }

    #[test]
    fn finished_cannot_request_approval() {
        let mut r = pair();
        r.finish("a","a-1").unwrap();
        assert!(r.register_approval(ticket("a","a-1","late")).is_err());
    }

    #[test]
    fn finished_cannot_reopen_after_successor_starts() {
        let mut r = pair();
        r.finish("a","a-1").unwrap();
        let _ = begin(&mut r,"a","2");
        r.register_approval(ticket("a","a-2","req")).unwrap();
        assert!(r.open_approval("a","a-1","req","action-a-1").is_err());
        assert!(r.open_approval("a","a-2","req","action-a-1").is_err());
        r.open_approval("a","a-2","req","action-a-2").unwrap();
    }

    #[test]
    fn old_cancel_is_rejected_after_handoff() {
        let mut r = pair();
        r.finish("a","a-1").unwrap();
        let next = begin(&mut r,"a","2");
        assert!(r.cancel("a","a-1").is_err());
        assert!(!r.is_cancelled("a","a-1").unwrap());
        assert!(!next());
        assert_eq!(r.active_turn("a"),Some("a-2"));
    }

    #[test]
    fn preserve_scoped_history_during_cancellation_and_recovery() {
        let mut r = pair();
        r.cancel("a","a-1").unwrap();
        r.record_receipt("a","a-1",Receipt {chat:"a".into(),turn:"1".into(),attempt:"a-1".into(),route:"fixture".into(),
            tool:"read".into(),outcome:"stopped".into()}).unwrap();
        r.finish("a","a-1").unwrap();
        let _ = begin(&mut r,"a","2");
        assert_eq!(r.receipts("a","a-1").unwrap()[0].outcome,"stopped");
        assert!(r.receipts("a","a-2").unwrap().is_empty());
        assert!(r.receipts("b","b-1").unwrap().is_empty());
        assert_ne!(r.scope("a","a-1").unwrap().grant_epoch,r.scope("a","a-2").unwrap().grant_epoch);
    }

    fn intersects(a:(i64,i64), b:(i64,i64)) -> bool {
        let mut r = pair();
        for (chat,(started_ms,finished_ms)) in [("a",a),("b",b)] {
            r.record_span(chat, &format!("{chat}-1"), ExecutionSpan{kind:"model".into(),name:"fixture".into(),
                started_ms,finished_ms}).unwrap();
        }
        r.has_overlapping_execution(("a","a-1"),("b","b-1")).unwrap()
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

#[cfg(test)]
mod r9_specialist_binding {
    use super::*;
    use std::collections::HashSet;

    const DIGEST_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const DIGEST_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const DIGEST_C: &str = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

    fn parent_scope(chat: &str, attempt: &str) -> ScopeIdentity {
        ScopeIdentity {
            chat: chat.into(), turn: "work-turn".into(), attempt: attempt.into(),
            workspace: "C:/fixture".into(), grant_epoch: "grant-7".into(), mode: "build".into(),
            selection: "explicit".into(), provider: "fixture".into(), model: "fixture".into(),
            session: format!("session-{chat}"),
        }
    }

    fn binding(parent: &ScopeIdentity, attempt: &str) -> SpecialistAttemptBinding {
        SpecialistAttemptBinding {
            attempt_id: attempt.into(),
            parent_attempt_id: Some(parent.attempt.clone()),
            parent_turn_id: parent.turn.clone(),
            parent_chat_id: parent.chat.clone(),
            work_id: format!("work-{}", parent.chat),
            root: parent.workspace.clone(),
            tenant: "tenant-a".into(),
            child_agent_id: format!("child-{attempt}"),
            role_id: "reviewer".into(), role_version: "1.0".into(),
            objective_digest: DIGEST_A.into(), lease_id: format!("lease-{attempt}"),
            lease_expires_at_ms: 10_000, grant_epoch: parent.grant_epoch.clone(),
            provider: parent.provider.clone(), model: parent.model.clone(), session: parent.session.clone(),
            status: SpecialistAttemptStatus::Registered,
            effect_intents: Vec::new(), verified_effect_receipts: Vec::new(),
            handback_receipt: None, created_at_ms: 1_000, ended_at_ms: None,
        }
    }

    fn started(chat: &str, attempt: &str) -> (ExecutionRegistry, ScopeIdentity) {
        let mut registry = ExecutionRegistry::default();
        let parent = parent_scope(chat, "parent-1");
        registry.begin(parent.clone()).unwrap();
        registry.register_specialist_attempt(&parent, binding(&parent, attempt), 1_100).unwrap();
        registry.bind_specialist_checkpoint(chat, attempt, &format!("work-{chat}"), DIGEST_C).unwrap();
        (registry, parent)
    }

    fn verified(items: &[&str]) -> HashSet<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn registration_binds_parent_scope_and_dispatches_only_after_checkpoint() {
        let mut registry = ExecutionRegistry::default();
        let parent = parent_scope("work-chat", "parent-1");
        registry.begin(parent.clone()).unwrap();
        let foreign = parent_scope("work-chat", "parent-1");
        let mut wrong = binding(&foreign, "child-1");
        wrong.root = "C:/other".into();
        assert!(registry.register_specialist_attempt(&foreign, wrong, 1_100).is_err());
        let mut wrong = binding(&parent, "child-1");
        wrong.tenant = " tenant".into();
        assert!(registry.register_specialist_attempt(&parent, wrong, 1_100).is_err());
        let token = registry.register_specialist_attempt(&parent, binding(&parent, "child-1"), 1_100).unwrap();
        assert_eq!(token.attempt_id, "child-1");
        assert!(registry.register_specialist_attempt(&parent, binding(&parent, "child-1"), 1_100).is_err());
        let child = registry.specialist_attempt("work-chat", "child-1").unwrap();
        assert_eq!(child.status, SpecialistAttemptStatus::Registered);
        assert_eq!(registry.specialist_checkpoint_digest("work-chat", "child-1").unwrap(), None);
        assert!(registry.bind_specialist_checkpoint("work-chat", "child-1", "work-other", DIGEST_C).is_err());
        registry.bind_specialist_checkpoint("work-chat", "child-1", "work-work-chat", DIGEST_C).unwrap();
        let child = registry.specialist_attempt("work-chat", "child-1").unwrap();
        assert_eq!(child.status, SpecialistAttemptStatus::Dispatched);
        assert_eq!(registry.specialist_checkpoint_digest("work-chat", "child-1").unwrap(), Some(DIGEST_C));
        assert!(registry.bind_specialist_checkpoint("work-chat", "child-1", "work-work-chat", DIGEST_C).is_err());
        let mut expired = binding(&parent, "child-expired");
        expired.lease_expires_at_ms = 1_100;
        assert!(registry.register_specialist_attempt(&parent, expired, 1_100).is_err());
    }

    #[test]
    fn specialist_effect_and_handback_require_verified_receipts_and_are_not_replayed() {
        let (mut registry, _parent) = started("work-chat", "child-1");
        assert!(registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "effect-receipt-1", &verified(&[])).is_err());
        assert!(registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_B, "effect-receipt-1", &verified(&[DIGEST_A])).is_err());
        registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "effect-receipt-1", &verified(&[DIGEST_A])).unwrap();
        let child = registry.specialist_attempt("work-chat", "child-1").unwrap();
        assert_eq!(child.status, SpecialistAttemptStatus::EffectStarted);
        assert_eq!(child.effect_intents, vec![DIGEST_A.to_string()]);
        assert_eq!(child.verified_effect_receipts, vec!["effect-receipt-1".to_string()]);
        assert!(registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "effect-receipt-1", &verified(&[DIGEST_A])).is_err());
        registry.child_handback("work-chat", "child-1", "handback-1").unwrap();
        let child = registry.specialist_attempt("work-chat", "child-1").unwrap();
        assert_eq!(child.handback_receipt.as_deref(), Some("handback-1"));
        assert_eq!(child.status, SpecialistAttemptStatus::HandedBack);
        assert!(registry.child_handback("work-chat", "child-1", "handback-2").is_err());
        assert!(registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "effect-receipt-2", &verified(&[DIGEST_A])).is_err());
        registry.retire_specialist_attempt("work-chat", "child-1", "parent accepted", 2_000).unwrap();
        let child = registry.specialist_attempt("work-chat", "child-1").unwrap();
        assert_eq!(child.status, SpecialistAttemptStatus::Retired);
        assert_eq!(child.ended_at_ms, Some(2_000));
        assert!(registry.retire_specialist_attempt("work-chat", "child-1", "again", 2_001).is_err());
    }

    #[test]
    fn interrupted_child_reconciles_original_effect_without_replay_or_late_control() {
        let (mut registry, parent) = started("work-chat", "child-1");
        registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "effect-receipt-1", &verified(&[DIGEST_A])).unwrap();
        registry.register_specialist_attempt(&parent, binding(&parent, "child-fresh"), 1_100).unwrap();
        let reconciled = registry.reconcile_specialist_recovery(
            "work-chat", "child-fresh", "child-1", 3_000).unwrap();
        assert_eq!(reconciled.status, SpecialistAttemptStatus::Reconciled);
        assert_eq!(reconciled.verified_effect_receipts, vec!["effect-receipt-1".to_string()]);
        assert_eq!(reconciled.ended_at_ms, Some(3_000));
        assert_eq!(registry.specialist_attempt("work-chat", "child-1").unwrap().status,
            SpecialistAttemptStatus::Reconciled);
        assert!(registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "effect-receipt-2", &verified(&[DIGEST_A])).is_err());
        assert!(registry.child_handback("work-chat", "child-1", "late").is_err());
        assert!(registry.reconcile_specialist_recovery(
            "work-chat", "child-1", "child-1", 3_001).is_err());
        assert!(registry.reconcile_specialist_recovery(
            "work-chat", "child-fresh-2", "child-fresh", 3_002).is_err());
        registry.retire_specialist_attempt("work-chat", "child-1", "recovered", 3_100).unwrap();
        assert_eq!(registry.specialist_attempt("work-chat", "child-1").unwrap().status,
            SpecialistAttemptStatus::Retired);
    }

    #[test]
    fn restart_restores_effect_free_read_only_handback_and_rejects_incomplete_effects() {
        let (mut read_only, _) = started("work-chat", "child-1");
        read_only.child_handback("work-chat", "child-1", "handback:analysis").unwrap();
        let advisory = read_only.specialist_attempt("work-chat", "child-1").unwrap().clone();
        let mut cold = ExecutionRegistry::default();
        cold.restore_specialist_attempt(advisory)
            .expect("read-only handback restores without re-running the specialist");
        let (mut with_effect, _) = started("work-chat", "child-1");
        with_effect.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "verified-read", &verified(&[DIGEST_A])).unwrap();
        with_effect.child_handback("work-chat", "child-1", "handback:analysis").unwrap();
        let saved = with_effect.specialist_attempt("work-chat", "child-1").unwrap().clone();
        let mut cold = ExecutionRegistry::default();
        cold.restore_specialist_attempt(saved.clone()).unwrap();
        let next = parent_scope("work-chat", "parent-2");
        cold.begin(next.clone()).unwrap();
        cold.register_specialist_attempt(&next, binding(&next, "successor"), 3_500).unwrap();
        cold.bind_specialist_checkpoint("work-chat", "successor", "work-work-chat", DIGEST_C).unwrap();
        let done = cold.reconcile_specialist_recovery("work-chat", "successor", "child-1", 3_600).unwrap();
        assert_eq!(done.verified_effect_receipts, vec!["verified-read".to_string()]);
        cold.child_handback("work-chat", "successor", done.handback_receipt.as_ref().unwrap()).unwrap();
        let after = cold.specialist_attempt("work-chat", "successor").unwrap().clone();
        let mut cold2 = ExecutionRegistry::default();
        cold2.restore_specialist_attempt(after).expect("successor remains recoverable after verified recovery");
        let mut incomplete = saved;
        incomplete.effect_intents.push(DIGEST_B.into());
        let mut cold3 = ExecutionRegistry::default();
        if cold3.restore_specialist_attempt(incomplete.clone()).is_ok() {
            let next = parent_scope("work-chat", "parent-3");
            cold3.begin(next.clone()).unwrap();
            cold3.register_specialist_attempt(&next, binding(&next, "successor-2"), 3_700).unwrap();
            cold3.bind_specialist_checkpoint("work-chat", "successor-2", "work-work-chat", DIGEST_C).unwrap();
            assert!(cold3.reconcile_specialist_recovery("work-chat", "successor-2", "child-1", 3_800).is_err(),
                "1 of 2 planned effects cannot become reconciled");
        } else {
            assert!(incomplete.effect_intents.len() > incomplete.verified_effect_receipts.len());
        }
    }

    #[test]
    fn restart_rehydrates_handed_back_attempt_for_fresh_reconciliation() {
        let (mut registry, _parent) = started("work-chat", "child-1");
        registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "effect-receipt-1", &verified(&[DIGEST_A])).unwrap();
        registry.child_handback("work-chat", "child-1", "handback-1").unwrap();
        let old = registry.specialist_attempt("work-chat", "child-1").unwrap().clone();
        registry.finish("work-chat", "parent-1").unwrap();
        let mut restarted = ExecutionRegistry::default();
        restarted.restore_specialist_attempt(old.clone()).unwrap();
        assert!(restarted.restore_specialist_attempt(old).is_err());
        let next = parent_scope("work-chat", "parent-2");
        restarted.begin(next.clone()).unwrap();
        restarted.register_specialist_attempt(&next, binding(&next, "recovery-1"), 3_500).unwrap();
        restarted.bind_specialist_checkpoint("work-chat", "recovery-1", "work-work-chat", DIGEST_C).unwrap();
        let reconciled = restarted.reconcile_specialist_recovery(
            "work-chat", "recovery-1", "child-1", 4_000).unwrap();
        assert_eq!(reconciled.status, SpecialistAttemptStatus::Reconciled);
        assert_eq!(reconciled.handback_receipt.as_deref(), Some("handback-1"));
        restarted.child_handback("work-chat", "recovery-1", "handback-1").unwrap();
        assert_eq!(restarted.specialist_attempt("work-chat", "recovery-1").unwrap().status,
            SpecialistAttemptStatus::HandedBack);
        // An effect-free stale child from a closed parent can be cancelled once.
        restarted.register_specialist_attempt(&next, binding(&next, "stale-dispatch"), 3_600).unwrap();
        restarted.cancel_stale_specialist_attempt("work-chat", "stale-dispatch", "parent-superseded", 4_100).unwrap();
        assert_eq!(restarted.specialist_attempt("work-chat", "stale-dispatch").unwrap().status,
            SpecialistAttemptStatus::Cancelled);
        assert!(restarted.cancel_stale_specialist_attempt(
            "work-chat", "recovery-1", "not-effect-free", 4_101).is_err());
    }

    #[test]
    fn same_verified_effect_cannot_be_recorded_twice_under_new_receipt_and_unbound_successor_refused() {
        let (mut registry, _parent) = started("work-chat", "child-1");
        let verified_set = verified(&[DIGEST_A]);
        registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "original-receipt", &verified_set).unwrap();
        assert!(registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "second-receipt", &verified_set).is_err());
        let child = registry.specialist_attempt("work-chat", "child-1").unwrap();
        assert_eq!(child.verified_effect_receipts, vec!["original-receipt".to_string()]);
        // Unbound successor label cannot terminalize a live specialist.
        assert!(registry.reconcile_specialist_recovery(
            "work-chat", "unbound-successor", "child-1", 2_000).is_err());
        assert_eq!(registry.specialist_attempt("work-chat", "child-1").unwrap().status,
            SpecialistAttemptStatus::EffectStarted);
    }

    #[test]
    fn recovery_attempt_claims_once_and_former_child_identity_cannot_be_reused_by_parent() {
        let (mut registry, parent) = started("work-chat", "child-1");
        registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "effect-receipt-1", &verified(&[DIGEST_A])).unwrap();
        // A bound fresh child under the same parent Work reconciles once.
        registry.register_specialist_attempt(&parent, binding(&parent, "child-2"), 1_100).unwrap();
        registry.reconcile_specialist_recovery("work-chat", "child-2", "child-1", 2_000).unwrap();
        // The consumed recovery label cannot reconcile another original child.
        registry.register_specialist_attempt(&parent, binding(&parent, "child-3"), 1_100).unwrap();
        registry.bind_specialist_checkpoint("work-chat", "child-3", "work-work-chat", DIGEST_C).unwrap();
        registry.record_specialist_effect(
            "work-chat", "child-3", DIGEST_B, "effect-receipt-3", &verified(&[DIGEST_B])).unwrap();
        assert!(registry.reconcile_specialist_recovery(
            "work-chat", "child-2", "child-3", 2_100).is_err());
        assert_eq!(registry.specialist_attempt("work-chat", "child-3").unwrap().status,
            SpecialistAttemptStatus::EffectStarted);
        // A later parent attempt cannot reuse a former child's identity.
        registry.finish("work-chat", "parent-1").unwrap();
        let mut reused = parent_scope("work-chat", "child-1");
        reused.turn = "work-turn".into();
        assert!(registry.begin(reused).is_err());
        let next = parent_scope("work-chat", "parent-2");
        registry.begin(next.clone()).unwrap();
        assert!(registry.register_specialist_attempt(
            &next, binding(&next, "child-1"), 3_000).is_err());
    }

    #[test]
    fn stale_parent_cancelled_cross_chat_and_lease_bounds_are_refused() {
        let (mut registry, _parent) = started("work-chat", "child-1");
        let neighbour = parent_scope("other-chat", "parent-9");
        registry.begin(neighbour.clone()).unwrap();
        assert!(registry.register_specialist_attempt(&neighbour, binding(&neighbour, "child-1"), 1_100).is_err());
        assert!(registry.specialist_attempt("other-chat", "child-1").is_err());
        registry.record_specialist_effect(
            "work-chat", "child-1", DIGEST_A, "effect-receipt-1", &verified(&[DIGEST_A])).unwrap();
        registry.cancel("work-chat", "parent-1").unwrap();
        assert!(registry.child_handback("work-chat", "child-1", "handback-after-stop").is_err());
        assert!(registry.retire_specialist_attempt("work-chat", "child-1", " Stopped", 4_000).is_err());
        registry.finish("work-chat", "parent-1").unwrap();
        let next_parent = parent_scope("work-chat", "parent-2");
        registry.begin(next_parent.clone()).unwrap();
        registry.register_specialist_attempt(&next_parent, binding(&next_parent, "child-2"), 4_500).unwrap();
        registry.bind_specialist_checkpoint("work-chat", "child-2", "work-work-chat", DIGEST_C).unwrap();
        assert!(registry.child_handback("work-chat", "child-1", "late-predecessor").is_err());
        assert!(registry.specialist_attempt("work-chat", "child-1").unwrap().handback_receipt.is_none());
        assert!(registry.child_handback("work-chat", "child-2", "fresh-handback").is_ok());
    }

    #[test]
    fn ant195_different_siblings_need_distinct_recovery_attempts() {
        let (mut r, p) = started("work-chat", "child-1");
        r.register_specialist_attempt(&p, binding(&p, "child-2"), 1150).unwrap();
        r.bind_specialist_checkpoint("work-chat", "child-2", "work-work-chat", DIGEST_C).unwrap();
        r.record_specialist_effect("work-chat", "child-1", DIGEST_A, "read-1", &verified(&[DIGEST_A])).unwrap();
        r.record_specialist_effect("work-chat", "child-2", DIGEST_B, "read-2", &verified(&[DIGEST_B])).unwrap();
        r.register_specialist_attempt(&p, binding(&p, "fresh-1"), 1200).unwrap();
        r.reconcile_specialist_recovery("work-chat", "fresh-1", "child-1", 2000).unwrap();
        assert!(r.reconcile_specialist_recovery("work-chat", "fresh-1", "child-2", 2001).is_err(), "same recovery identity acknowledged twice");
    }

    #[test]
    fn ant195_prior_child_attempt_cannot_become_parent_attempt() {
        let (mut r, p) = started("work-chat", "child-1");
        r.finish("work-chat", &p.attempt).unwrap();
        let alias = parent_scope("work-chat", "child-1");
        assert!(r.begin(alias).is_err(), "reused specialist identity admitted as parent in the same chat");
    }

    #[test]
    fn ant195_cancelled_parent_keeps_original_effect_but_denies_handback() {
        let (mut r, p) = started("work-chat", "child-1");
        r.record_specialist_effect("work-chat", "child-1", DIGEST_A, "read-1", &verified(&[DIGEST_A])).unwrap();
        r.cancel("work-chat", &p.attempt).unwrap();
        assert!(r.child_handback("work-chat", "child-1", "late").is_err());
        assert_eq!(r.specialist_attempt("work-chat", "child-1").unwrap().verified_effect_receipts, vec!["read-1".to_string()]);
    }

    fn ant195_bound(scope: &str, time: i64) -> bool {
        let (mut r, p) = started("work-chat", "child-1");
        r.record_specialist_effect("work-chat", "child-1", DIGEST_A, "read-1", &verified(&[DIGEST_A])).unwrap();
        let mut b = binding(&p, "fresh-2");
        if scope == "other-objective" { b.objective_digest = DIGEST_B.into(); }
        if scope == "other-work" { b.work_id = "work-2".into(); }
        if scope == "short" { b.lease_expires_at_ms = 1800; }
        r.register_specialist_attempt(&p, b, 1200).unwrap();
        let accepted = r.reconcile_specialist_recovery("work-chat", "fresh-2", "child-1", time).is_ok();
        assert_eq!(r.specialist_attempt("work-chat", "child-1").unwrap().verified_effect_receipts, vec!["read-1".to_string()]);
        accepted
    }
    #[test] fn ant195_valid_fresh_claim(){assert!(ant195_bound("same",1700));}
    #[test] fn ant195_other_work_cannot_claim(){assert!(!ant195_bound("other-work",1700));}
    #[test] fn ant195_expired_successor_cannot_claim(){assert!(!ant195_bound("short",1900));}
    #[test] fn ant195_other_objective_requires_explicit_reassignment(){assert!(!ant195_bound("other-objective",1700));}
    #[test] fn ant195_other_chat_cannot_reuse_active_parent_attempt(){
        let (mut r, _) = started("work-chat", "child-1");
        assert!(r.begin(parent_scope("different", "parent-1")).is_err());
    }

}

#[cfg(test)]
mod r9_global_attempt_identity {
    use super::*;

    fn scope(chat: &str, attempt: &str) -> ScopeIdentity {
        ScopeIdentity {
            chat: chat.into(), turn: "saved-turn".into(), attempt: attempt.into(),
            workspace: "C:/fixture".into(), grant_epoch: "g".into(), mode: "build".into(),
            selection: "explicit".into(), provider: "f".into(), model: "f".into(), session: "s".into(),
        }
    }

    #[test]
    fn independent_parents_cannot_share_attempt_identity_before_specialist_registration() {
        let mut registry = ExecutionRegistry::default();
        registry.begin(scope("chat-a", "shared-attempt")).unwrap();
        assert!(registry.begin(scope("chat-b", "shared-attempt")).is_err(),
            "two independent parents cannot claim the same attempt identity");
        assert_eq!(registry.active_turn("chat-a"), Some("shared-attempt"));
        assert_eq!(registry.active_turn("chat-b"), None);
        // After the first attempt finishes, its identity remains used history.
        registry.finish("chat-a", "shared-attempt").unwrap();
        assert!(registry.begin(scope("chat-b", "shared-attempt")).is_err());
        assert!(registry.begin(scope("chat-b", "fresh-attempt")).is_ok());
    }
}
