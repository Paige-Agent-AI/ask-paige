#![allow(dead_code)]
//! Route-pool capacity and shared exposure primitives (S4).
//!
//! Initial policy derives from Model Operations' R9 capacity envelope:
//! one active model round per independently authorized route pool
//! (Sovereign aliases share one pool, OpenRouter Direct/free shares one pool
//! including pinned free candidates, OpenCode Go is a separate held pool).
//! A permit is bound to a fresh execution attempt and is re-evaluated at
//! each model round; it is not a standing per-agent, per-conversation,
//! per-alias or per-key allowance.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn epoch_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum AdmissionState {
    Admitted,
    Queued { reason: String },
    Refused { reason: String },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PermitRequest {
    pub pool: String,
    pub attempt: String,
    pub conversation: String,
    pub work: String,
    pub occurrence: String,
    pub foreground: bool,
    pub deadline_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Permit {
    /// Unique admission round token; a terminal from an earlier round with the
    /// same attempt id must never release a later round.
    pub token: u64,
    pub pool: String,
    pub attempt: String,
    pub conversation: String,
    pub work: String,
    pub occurrence: String,
}

#[derive(Clone, Debug)]
struct Waiting {
    request: PermitRequest,
    sequence: u64,
}

#[derive(Clone, Debug)]
pub(crate) struct CapacityArbiter {
    limits: HashMap<String, u32>,
    active: HashMap<String, Vec<Permit>>,
    waiting: VecDeque<Waiting>,
    next_sequence: u64,
    next_permit: u64,
    background_cursor: HashMap<String, usize>,
    promoted: HashMap<String, Permit>,
}

impl CapacityArbiter {
    /// Initial envelope setting: one active round per eligible route pool.
    /// OpenCode Go is held (allowance / prepaid proof) and unknown pools are
    /// unqualified; both are refused without queueing.
    pub(crate) fn initial() -> Self {
        let mut limits = HashMap::new();
        for pool in ["sovereign", "openrouter-direct", "native"] {
            limits.insert(pool.to_string(), 1);
        }
        limits.insert("opencode-go".to_string(), 0);
        Self { limits, active: HashMap::new(), waiting: VecDeque::new(), next_sequence: 1, next_permit: 1, background_cursor: HashMap::new(), promoted: HashMap::new() }
    }

    /// Shared pool identity: aliases, keys and pinned free candidates never
    /// create a second live permit. Capacity only rises through explicit
    /// qualified policy change.
    pub(crate) fn pool_for(gateway: &str, _model: &str) -> &'static str {
        match gateway {
            "sovereign" => "sovereign",
            "openrouter-direct" => "openrouter-direct",
            "opencode-go" => "opencode-go",
            "magnitude" | "native" => "native",
            other => if other.contains("openrouter") { "openrouter-direct" } else { "other" },
        }
    }

    /// Eligible active-round limit; 0 means held or unqualified (refuse).
    pub(crate) fn limit(&self, pool: &str) -> u32 {
        self.limits.get(pool).copied().unwrap_or(0).min(1)
    }

    fn active_count(&self, pool: &str) -> usize {
        self.active.get(pool).map_or(0, Vec::len)
    }

    pub(crate) fn admit(&mut self, request: PermitRequest, now_ms: u64) -> (AdmissionState, Option<Permit>) {
        if request.pool.trim().is_empty() || request.attempt.trim().is_empty()
            || request.conversation.trim().is_empty() || request.work.trim().is_empty() {
            return (AdmissionState::Refused { reason: "missing attempt, pool or Work identity".into() }, None);
        }
        if request.deadline_ms <= now_ms {
            return (AdmissionState::Refused { reason: "expired deadline".into() }, None);
        }
        if self.waiting.iter().any(|w| w.request.attempt == request.attempt)
            || self.active.values().flatten().any(|p| p.attempt == request.attempt) {
            return (AdmissionState::Refused { reason: "attempt already admitted or waiting".into() }, None);
        }
        let limit = self.limit(&request.pool);
        if limit == 0 {
            return (AdmissionState::Refused { reason: "route pool is held or unqualified".into() }, None);
        }
        // Foreground work outranks queued background within the same pool;
        // FIFO holds within a conversation; background rotates by Work/occurrence.
        let same_conversation_waiting = self.waiting.iter().any(|w|
            w.request.pool == request.pool && w.request.conversation == request.conversation);
        let must_wait = self.active_count(&request.pool) as u32 >= limit
            || same_conversation_waiting
            || self.waiting.iter().any(|w| w.request.pool == request.pool && (w.request.foreground || !request.foreground));
        if must_wait {
            let reason = if self.active_count(&request.pool) as u32 >= limit { "capacity wait" } else { "fairness queue" };
            let sequence = self.next_sequence;
            self.next_sequence += 1;
            self.waiting.push_back(Waiting { request: request.clone(), sequence });
            return (AdmissionState::Queued { reason: reason.into() }, None);
        }
        let permit = self.grant(&request);
        (AdmissionState::Admitted, Some(permit))
    }

    fn grant(&mut self, request: &PermitRequest) -> Permit {
        let token = self.next_permit;
        self.next_permit += 1;
        let permit = Permit {
            token,
            pool: request.pool.clone(), attempt: request.attempt.clone(),
            conversation: request.conversation.clone(), work: request.work.clone(),
            occurrence: request.occurrence.clone(),
        };
        self.active.entry(request.pool.clone()).or_default().push(permit.clone());
        permit
    }

    fn pop_next(&mut self, pool: &str, now_ms: u64) -> Option<PermitRequest> {
        self.waiting.retain(|w| w.request.deadline_ms > now_ms);
        // Same-conversation FIFO: only the earliest queued request of each
        // conversation is eligible; a later foreground request in that
        // conversation cannot overtake its earlier head.
        let mut heads: HashMap<String, u64> = HashMap::new();
        for w in self.waiting.iter().filter(|w| w.request.pool == pool) {
            let entry = heads.entry(w.request.conversation.clone()).or_insert(w.sequence);
            if w.sequence < *entry { *entry = w.sequence; }
        }
        let eligible: Vec<usize> = self.waiting.iter().enumerate()
            .filter(|(_, w)| w.request.pool == pool
                && heads.get(&w.request.conversation) == Some(&w.sequence))
            .map(|(i, _)| i).collect();
        if eligible.is_empty() { return None; }
        let foreground = eligible.iter().copied()
            .filter(|&i| self.waiting[i].request.foreground)
            .min_by_key(|&i| self.waiting[i].sequence);
        let index = if let Some(i) = foreground {
            i
        } else {
            let mut seen: Vec<String> = Vec::new();
            for &i in &eligible {
                let key = format!("{}:{}", self.waiting[i].request.work, self.waiting[i].request.occurrence);
                if !seen.contains(&key) { seen.push(key); }
            }
            let cursor = *self.background_cursor.get(pool).unwrap_or(&0) % seen.len();
            let target = &seen[cursor];
            let chosen = eligible.iter().copied().find(|&i| {
                format!("{}:{}", self.waiting[i].request.work, self.waiting[i].request.occurrence) == *target
            });
            self.background_cursor.insert(pool.to_string(), cursor + 1);
            chosen?
        };
        Some(self.waiting.remove(index).unwrap().request)
    }

    /// Release the exact permit of an ended/cancelled proven-finished round and
    /// return any next admitted request for that pool. A duplicate or stale
    /// terminal for an earlier round (even with the same attempt id) is a no-op.
    pub(crate) fn release(&mut self, permit: &Permit, now_ms: u64) -> Option<Permit> {
        self.release_inner(permit, now_ms)
    }

    fn release_inner(&mut self, permit: &Permit, now_ms: u64) -> Option<Permit> {
        let pool = permit.pool.clone();
        let empty = {
            let list = self.active.get_mut(&pool)?;
            let index = list.iter().position(|p| p.token == permit.token && p.attempt == permit.attempt)?;
            list.remove(index);
            list.is_empty()
        };
        if empty { self.active.remove(&pool); }
        let next = self.pop_next(&pool, now_ms)?;
        Some(self.grant(&next))
    }

    /// Production release: hand any promoted waiter its exact permit through
    /// the shared condvar queue instead of discarding it.
    pub(crate) fn release_round(&mut self, permit: &Permit, now_ms: u64) -> Option<Permit> {
        let next = self.release_inner(permit, now_ms);
        if let Some(promoted) = &next {
            self.promoted.insert(promoted.attempt.clone(), promoted.clone());
        }
        next
    }

    fn permit_matches_request(permit: &Permit, request: &PermitRequest) -> bool {
        permit.pool == request.pool && permit.attempt == request.attempt
            && permit.conversation == request.conversation && permit.work == request.work
            && permit.occurrence == request.occurrence
    }

    /// Claim a promoted permit only for the exact pool and Work/conversation
    /// context that queued it. A reused round id in another context is refused.
    pub(crate) fn claim_promoted(&mut self, request: &PermitRequest) -> Option<Permit> {
        let matches = self.promoted.get(&request.attempt)
            .is_some_and(|permit| Self::permit_matches_request(permit, request));
        if matches { self.promoted.remove(&request.attempt) } else { None }
    }

    pub(crate) fn cancel_wait_or_promoted(&mut self, attempt: &str, now_ms: u64) {
        self.waiting.retain(|waiting| waiting.request.attempt != attempt);
        if let Some(permit) = self.promoted.remove(attempt) {
            if let Some(next) = self.release_inner(&permit, now_ms) {
                self.promoted.insert(next.attempt.clone(), next);
            }
        }
    }

    pub(crate) fn cancel_request(&mut self, request: &PermitRequest, now_ms: u64) {
        self.waiting.retain(|waiting| !(waiting.request.attempt == request.attempt
            && Self::permit_matches_request(&Permit {
                token: 0, pool: waiting.request.pool.clone(), attempt: waiting.request.attempt.clone(),
                conversation: waiting.request.conversation.clone(), work: waiting.request.work.clone(),
                occurrence: waiting.request.occurrence.clone(),
            }, request)));
        let matches = self.promoted.get(&request.attempt)
            .is_some_and(|permit| Self::permit_matches_request(permit, request));
        if matches && let Some(permit) = self.promoted.remove(&request.attempt) {
            if let Some(next) = self.release_inner(&permit, now_ms) {
                self.promoted.insert(next.attempt.clone(), next);
            }
        }
    }

    pub(crate) fn cancel_waiting(&mut self, attempt: &str) -> bool {
        let before = self.waiting.len();
        self.waiting.retain(|w| w.request.attempt != attempt);
        self.waiting.len() != before
    }

    pub(crate) fn active_attempts(&self, pool: &str) -> Vec<String> {
        self.active.get(pool).map(|list| list.iter().map(|p| p.attempt.clone()).collect()).unwrap_or_default()
    }

    pub(crate) fn waiting_attempts(&self, pool: &str) -> Vec<String> {
        self.waiting.iter().filter(|w| w.request.pool == pool).map(|w| w.request.attempt.clone()).collect()
    }
}

/// Native production capacity admission for model rounds. Waiters block on the
/// condvar until a pool permit is released/promoted, observe cancellation, and
/// retain the primitive's one-per-pool/FIFO/foreground policy.
pub(crate) struct SharedCapacity {
    arbiter: Mutex<CapacityArbiter>,
    available: Condvar,
}

impl SharedCapacity {
    pub(crate) fn new() -> Self {
        Self { arbiter: Mutex::new(CapacityArbiter::initial()), available: Condvar::new() }
    }

    pub(crate) fn acquire(&self, request: PermitRequest, cancel: &AtomicBool) -> Result<Permit, String> {
        let mut queued = false;
        let mut arbiter = self.arbiter.lock().unwrap_or_else(|error| error.into_inner());
        loop {
            if cancel.load(Ordering::Acquire) {
                if queued { arbiter.cancel_request(&request, epoch_ms()); }
                self.available.notify_all();
                return Err("cancelled".into());
            }
            if let Some(permit) = arbiter.claim_promoted(&request) {
                return Ok(permit);
            }
            if !queued {
                let (state, permit) = arbiter.admit(request.clone(), epoch_ms());
                match state {
                    AdmissionState::Admitted => {
                        return permit.ok_or("capacity admission returned no permit".into());
                    }
                    AdmissionState::Queued { .. } => queued = true,
                    AdmissionState::Refused { reason } => {
                        return Err(format!("Route capacity refused: {reason}."));
                    }
                }
            }
            let now = epoch_ms();
            if now >= request.deadline_ms {
                arbiter.cancel_request(&request, now);
                self.available.notify_all();
                return Err("Route capacity wait deadline exceeded.".into());
            }
            let wait = request.deadline_ms.saturating_sub(now).min(50).max(1);
            let (guard, _) = self.available.wait_timeout(arbiter, Duration::from_millis(wait))
                .unwrap_or_else(|error| error.into_inner());
            arbiter = guard;
        }
    }

    pub(crate) fn release(&self, permit: Permit) {
        let now = epoch_ms();
        {
            let mut arbiter = self.arbiter.lock().unwrap_or_else(|error| error.into_inner());
            arbiter.release_round(&permit, now);
        }
        self.available.notify_all();
    }

    pub(crate) fn cancel_waiting(&self, attempt: &str) {
        {
            let mut arbiter = self.arbiter.lock().unwrap_or_else(|error| error.into_inner());
            arbiter.cancel_wait_or_promoted(attempt, epoch_ms());
        }
        self.available.notify_all();
    }
}

/// Shared prepaid exposure guard (synthetic Finance contract): admission
/// reserves a bound against one aggregate pool; only verified settlement or
/// explicit unknown-hold release changes it. A provider estimate never frees funds.
#[derive(Default)]
pub(crate) struct SharedExposure {
    committed: i64,
    held: i64,
    attempts: HashMap<String, (String, i64, bool, bool)>, // attempt -> actor,bound,sent,closed
}

impl SharedExposure {
    pub(crate) fn admit(&mut self, attempt: &str, actor: &str, bound: i64, balance: i64) -> Result<(), String> {
        if self.attempts.contains_key(attempt) { return Err("duplicate attempt round".into()); }
        if bound <= 0 || balance < 0 { return Err("shared exposure exceeded".into()); }
        let Some(total) = self.committed.checked_add(self.held).and_then(|value| value.checked_add(bound)) else {
            return Err("shared exposure exceeded".into());
        };
        if total > balance { return Err("shared exposure exceeded".into()); }
        self.attempts.insert(attempt.to_string(), (actor.to_string(), bound, false, false));
        self.held += bound;
        Ok(())
    }

    pub(crate) fn send(&mut self, attempt: &str, actor: &str, current_prepaid_only: bool) -> Result<(), String> {
        let entry = self.attempts.get_mut(attempt).ok_or("send lacks a live bound")?;
        if entry.0 != actor || entry.2 || !current_prepaid_only { return Err("authority unproven or duplicate send".into()); }
        entry.2 = true;
        Ok(())
    }

    pub(crate) fn unknown(&self, attempt: &str, actor: &str) -> Result<(), String> {
        let entry = self.attempts.get(attempt).ok_or("unbound uncertain outcome")?;
        if entry.0 != actor || !entry.2 || entry.3 { return Err("unbound uncertain outcome".into()); }
        Ok(())
    }

    pub(crate) fn settle(&mut self, attempt: &str, actor: &str, verified_settled: bool, cost: i64) -> Result<(), String> {
        let entry = self.attempts.get_mut(attempt).ok_or("unbound settlement")?;
        if entry.0 != actor || !entry.2 || entry.3 || !verified_settled || cost < 0 || cost > entry.1 {
            return Err("settlement outside reserved range or proof".into());
        }
        self.held -= entry.1;
        self.committed += cost;
        entry.3 = true;
        Ok(())
    }

    pub(crate) fn totals(&self) -> (i64, i64) { (self.held, self.committed) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(pool: &str, attempt: &str, foreground: bool) -> PermitRequest {
        PermitRequest {
            pool: pool.into(), attempt: attempt.into(), conversation: format!("chat-{attempt}"),
            work: format!("work-{attempt}"), occurrence: "occ".into(), foreground, deadline_ms: 10_000,
        }
    }

    #[test]
    fn different_route_pools_can_run_concurrently_with_initial_one_per_pool() {
        let mut arbiter = CapacityArbiter::initial();
        let (first, permit_a) = arbiter.admit(request("sovereign", "a", true), 1);
        let (second, permit_b) = arbiter.admit(request("openrouter-direct", "b", true), 1);
        assert_eq!(first, AdmissionState::Admitted);
        assert_eq!(second, AdmissionState::Admitted);
        assert!(permit_a.is_some() && permit_b.is_some());
        let (third, permit_c) = arbiter.admit(request("sovereign", "c", true), 1);
        assert!(matches!(third, AdmissionState::Queued { .. }));
        assert!(permit_c.is_none());
        assert_eq!(arbiter.active_attempts("sovereign"), vec!["a".to_string()]);
        assert_eq!(arbiter.active_attempts("openrouter-direct"), vec!["b".to_string()]);
        assert_eq!(arbiter.waiting_attempts("sovereign"), vec!["c".to_string()]);
    }

    #[test]
    fn aliases_and_pinned_free_candidates_share_the_same_pool() {
        assert_eq!(CapacityArbiter::pool_for("openrouter-direct", "openrouter/free"), "openrouter-direct");
        assert_eq!(CapacityArbiter::pool_for("openrouter-direct", "nvidia/nemotron-3.5-lightning:free"), "openrouter-direct");
        assert_eq!(CapacityArbiter::pool_for("sovereign", "models/qwen3.8-gguf/qwen3.8-27b-ud-q4_k_xl.gguf"), "sovereign");
        let mut arbiter = CapacityArbiter::initial();
        arbiter.admit(request("openrouter-direct", "a", true), 1);
        let (state, _) = arbiter.admit(request("openrouter-direct", "b", true), 1);
        assert!(matches!(state, AdmissionState::Queued { .. }));
    }

    #[test]
    fn foreground_precedes_background_and_release_admits_next() {
        let mut arbiter = CapacityArbiter::initial();
        arbiter.admit(request("sovereign", "active", true), 1);
        arbiter.admit(request("sovereign", "bg", false), 1);
        arbiter.admit(request("sovereign", "fg", true), 1);
        assert_eq!(arbiter.waiting_attempts("sovereign"), vec!["bg".to_string(), "fg".to_string()]);
        let first = arbiter.active["sovereign"][0].clone();
        let next = arbiter.release(&first, 2).expect("next permit");
        assert_eq!(next.attempt, "fg");
        let second = arbiter.active["sovereign"][0].clone();
        let next = arbiter.release(&second, 3).expect("background next");
        assert_eq!(next.attempt, "bg");
    }

    #[test]
    fn duplicate_expired_and_missing_identities_are_refused() {
        let mut arbiter = CapacityArbiter::initial();
        arbiter.admit(request("sovereign", "a", true), 1);
        assert!(matches!(arbiter.admit(request("sovereign", "a", true), 2).0, AdmissionState::Refused { .. }));
        let mut expired = request("openrouter-direct", "e", true);
        expired.deadline_ms = 2;
        assert!(matches!(arbiter.admit(expired, 2).0, AdmissionState::Refused { .. }));
        let mut missing = request("sovereign", "", true);
        missing.attempt.clear();
        assert!(matches!(arbiter.admit(missing, 2).0, AdmissionState::Refused { .. }));
        assert!(arbiter.cancel_waiting("not-there") == false);
    }

    #[test]
    fn promoted_ticket_requires_same_pool_and_context() {
        let shared = SharedCapacity::new();
        let request = |id: &str, pool: &str| PermitRequest {
            pool: pool.into(), attempt: id.into(), conversation: format!("chat-{id}"),
            work: format!("work-{id}"), occurrence: "model-round".into(), foreground: true,
            deadline_ms: epoch_ms() + 2_000,
        };
        let mut arbiter = shared.arbiter.lock().unwrap();
        let owner = arbiter.admit(request("owner", "sovereign"), epoch_ms()).1.unwrap();
        arbiter.admit(request("queued", "sovereign"), epoch_ms());
        arbiter.release_round(&owner, epoch_ms()).unwrap();
        drop(arbiter);
        let mut unrelated = request("queued", "openrouter-direct");
        unrelated.conversation = "other".into();
        unrelated.work = "unrelated".into();
        assert!(shared.acquire(unrelated, &AtomicBool::new(false)).is_err(),
            "unrelated context must not accept the promoted permit for a reused round id");
        // The original exact context can still claim its promoted permit.
        let claimed = shared.acquire(request("queued", "sovereign"), &AtomicBool::new(false)).unwrap();
        assert_eq!(claimed.attempt, "queued");
        shared.release(claimed);
    }

    #[test]
    fn shared_capacity_queues_same_pool_blocks_held_pool_and_releases_next() {
        let shared = SharedCapacity::new();
        let cancel = AtomicBool::new(false);
        let request = |attempt: &str, pool: &str| PermitRequest {
            pool: pool.into(), attempt: attempt.into(), conversation: format!("chat-{attempt}"),
            work: format!("work-{attempt}"), occurrence: "model-round".into(), foreground: true,
            deadline_ms: epoch_ms() + 5_000,
        };
        assert!(shared.acquire(request("held", "opencode-go"), &cancel).is_err());
        let first = shared.acquire(request("round-a", "sovereign"), &cancel).unwrap();
        let acquired = std::thread::scope(|scope| {
            let waiter = scope.spawn(|| {
                let cancel = AtomicBool::new(false);
                shared.acquire(request("round-b", "sovereign"), &cancel)
            });
            std::thread::sleep(Duration::from_millis(120));
            shared.release(first);
            waiter.join().unwrap()
        }).unwrap();
        assert_eq!(acquired.attempt, "round-b");
        let other_pool = shared.acquire(request("free", "openrouter-direct"), &cancel).unwrap();
        assert_eq!(other_pool.pool, "openrouter-direct");
        shared.release(acquired);
        shared.release(other_pool);
    }

    #[test]
    fn shared_exposure_reserves_across_callers_and_releases_only_verified_settlement() {
        let mut exposure = SharedExposure::default();
        exposure.admit("a", "opencode", 5_000_000, 8_320_000).unwrap();
        exposure.send("a", "opencode", true).unwrap();
        exposure.unknown("a", "opencode").unwrap();
        assert!(exposure.admit("b", "paige", 4_000_000, 8_320_000).is_err());
        assert!(exposure.settle("a", "opencode", false, 1_000_000).is_err());
        exposure.settle("a", "opencode", true, 1_230_000).unwrap();
        exposure.admit("b", "paige", 4_000_000, 8_320_000).unwrap();
        assert_eq!(exposure.totals(), (4_000_000, 1_230_000));
        assert!(exposure.send("a", "opencode", true).is_err());
    }
}

#[cfg(test)]
mod ant197_s4_premount_probes {
    use super::{AdmissionState, CapacityArbiter, PermitRequest, SharedExposure};

    fn request(pool: &str, attempt: &str, conversation: &str, foreground: bool) -> PermitRequest {
        PermitRequest {
            pool: pool.into(),
            attempt: attempt.into(),
            conversation: conversation.into(),
            work: format!("work-{conversation}"),
            occurrence: "occurrence-1".into(),
            foreground,
            deadline_ms: 10_000,
        }
    }

    #[test]
    fn held_go_pool_is_refused_without_queueing() {
        let mut arbiter = CapacityArbiter::initial();
        let pool = "opencode-go";
        let (state, permit) = arbiter.admit(request(pool, "go-held", "held-chat", false), 1_000);
        assert!(matches!(state, AdmissionState::Refused { .. }));
        assert!(permit.is_none());
        assert!(arbiter.waiting_attempts(pool).is_empty());
    }

    #[test]
    fn unknown_pool_is_refused_without_queueing() {
        let mut arbiter = CapacityArbiter::initial();
        let pool = "unqualified-pool";
        let (state, permit) = arbiter.admit(request(pool, "unknown-route", "unknown-chat", false), 1_000);
        assert!(matches!(state, AdmissionState::Refused { .. }));
        assert!(permit.is_none());
        assert!(arbiter.waiting_attempts(pool).is_empty());
    }

    #[test]
    fn available_known_fixture_pool_admits_one_round() {
        let mut arbiter = CapacityArbiter::initial();
        let (state, permit) =
            arbiter.admit(request("sovereign", "allowed", "authorized-chat", true), 1_001);
        assert_eq!(state, AdmissionState::Admitted);
        assert!(permit.is_some());
    }

    #[test]
    fn duplicate_terminal_from_old_round_leaves_successor_round_and_waiter_intact() {
        let pool = "sovereign";
        let mut arbiter = CapacityArbiter::initial();
        let first = arbiter.admit(request(pool, "same-attempt", "chat-a", true), 1_000).1.unwrap();
        assert!(arbiter.release(&first, 1_100).is_none());
        let second = arbiter.admit(request(pool, "same-attempt", "chat-a", true), 1_200).1.unwrap();
        assert_eq!(second.attempt, first.attempt);
        let (wait, _) = arbiter.admit(request(pool, "waiter", "chat-b", true), 1_300);
        assert!(matches!(wait, AdmissionState::Queued { .. }));
        let promoted = arbiter.release(&first, 1_400);
        assert!(promoted.is_none(), "old terminal promoted a waiter");
        assert_eq!(arbiter.active_attempts(pool), vec!["same-attempt"]);
        assert_eq!(arbiter.waiting_attempts(pool), vec!["waiter"]);
    }

    #[test]
    fn foreground_waiter_cannot_overtake_earlier_request_in_same_chat() {
        let pool = "sovereign";
        let mut arbiter = CapacityArbiter::initial();
        let (state, active) = arbiter.admit(request(pool, "busy", "chat-active", true), 1_000);
        assert_eq!(state, AdmissionState::Admitted);
        let active = active.unwrap();
        let (state, _) = arbiter.admit(request(pool, "older", "chat-b", false), 1_100);
        assert!(matches!(state, AdmissionState::Queued { .. }));
        let (state, _) = arbiter.admit(request(pool, "later", "chat-b", true), 1_200);
        assert!(matches!(state, AdmissionState::Queued { .. }));
        let next = arbiter.release(&active, 1_300).unwrap();
        assert_eq!(next.attempt, "older");
        assert_eq!(arbiter.waiting_attempts(pool), vec!["later"]);
    }

    #[test]
    fn exposure_above_integer_range_is_refused_without_changing_existing_hold() {
        let mut exposure = SharedExposure::default();
        exposure.admit("one", "paige", i64::MAX - 1, i64::MAX).unwrap();
        assert!(exposure.admit("two", "opencode", 2, i64::MAX).is_err());
        assert_eq!(exposure.totals(), (i64::MAX - 1, 0));
    }
}
