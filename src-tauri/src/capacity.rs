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
    background_cursor: HashMap<String, usize>,
}

impl CapacityArbiter {
    /// Initial envelope setting: one active round per route pool.
    pub(crate) fn initial() -> Self {
        let mut limits = HashMap::new();
        for pool in ["sovereign", "openrouter-direct", "opencode-go", "native"] {
            limits.insert(pool.to_string(), 1);
        }
        Self { limits, active: HashMap::new(), waiting: VecDeque::new(), next_sequence: 1, background_cursor: HashMap::new() }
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

    pub(crate) fn limit(&self, pool: &str) -> u32 {
        self.limits.get(pool).copied().unwrap_or(1).min(1)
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
        // Foreground work outranks queued background within the same pool;
        // FIFO holds within a conversation; background rotates by Work/occurrence.
        let must_wait = self.active_count(&request.pool) as u32 >= limit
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
        let permit = Permit {
            pool: request.pool.clone(), attempt: request.attempt.clone(),
            conversation: request.conversation.clone(), work: request.work.clone(),
            occurrence: request.occurrence.clone(),
        };
        self.active.entry(request.pool.clone()).or_default().push(permit.clone());
        permit
    }

    fn pop_next(&mut self, pool: &str, now_ms: u64) -> Option<PermitRequest> {
        self.waiting.retain(|w| w.request.deadline_ms > now_ms);
        let index = self.waiting.iter().position(|w| w.request.pool == pool && w.request.foreground)
            .or_else(|| {
                let pool_wait: Vec<usize> = self.waiting.iter().enumerate()
                    .filter(|(_, w)| w.request.pool == pool && !w.request.foreground)
                    .map(|(i, _)| i).collect();
                if pool_wait.is_empty() { return None; }
                let mut seen: Vec<String> = Vec::new();
                for &i in &pool_wait {
                    let key = format!("{}:{}", self.waiting[i].request.work, self.waiting[i].request.occurrence);
                    if !seen.contains(&key) { seen.push(key); }
                }
                let cursor = *self.background_cursor.get(pool).unwrap_or(&0) % seen.len();
                let target = &seen[cursor];
                let chosen = pool_wait.iter().copied().find(|&i| {
                    format!("{}:{}", self.waiting[i].request.work, self.waiting[i].request.occurrence) == *target
                });
                self.background_cursor.insert(pool.to_string(), cursor + 1);
                chosen
            });
        let index = index?;
        Some(self.waiting.remove(index).unwrap().request)
    }

    /// Release an ended/cancelled proven-finished round permit and return any
    /// next admitted request for that pool.
    pub(crate) fn release(&mut self, attempt: &str, now_ms: u64) -> Option<Permit> {
        let pool = self.active.iter().find_map(|(pool, list)| list.iter().any(|p| p.attempt == attempt).then(|| pool.clone()))?;
        if let Some(list) = self.active.get_mut(&pool) {
            list.retain(|p| p.attempt != attempt);
        }
        let next = self.pop_next(&pool, now_ms)?;
        Some(self.grant(&next))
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
        if bound <= 0 || self.committed + self.held + bound > balance { return Err("shared exposure exceeded".into()); }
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
        let next = arbiter.release("active", 2).expect("next permit");
        assert_eq!(next.attempt, "fg");
        let next = arbiter.release("fg", 3).expect("background next");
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
