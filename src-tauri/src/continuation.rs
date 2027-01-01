//! Durable progress for the existing Ask PAIGE Build loop.

use crate::gateway::ModelCandidate;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

// These receipts may accompany the user's and assistant's own words. They
// never become model messages, grant access, or prove a full source read.
pub(crate) fn read_exchange(
    events: &[&crate::chats::ExecutionEvent],
    model: &ModelCandidate,
    roster: &[crate::team::Member],
    root: &str,
) -> bool {
    checked_read_exchange(events, model, roster, root, false)
}

// Only host awareness reads are independent of a workspace. Reuse the
// existing checker for actor, route, call counts, order and unique call IDs.
// A matching final answer permits authored text only, never tool payloads.
pub(crate) fn awareness_exchange(
    events: &[&crate::chats::ExecutionEvent],
    model: &ModelCandidate,
) -> bool {
    events.iter().any(|e| e.kind == "tool_start")
        && events.iter().all(|e| match (e.kind.as_str(), e.tool.as_str()) {
            ("tool_start" | "tool", "capabilities_status" | "read_acceptance_register") => true,
            ("model_turn", "model_round") => {
                let Ok(d) = serde_json::from_str::<Value>(&e.details) else { return false };
                matches!((e.outcome.as_str(), d["finish_reason"].as_str()),
                    ("answered", Some("stop")) | ("tools_returned", Some("tool_calls")))
            }
            ("model_turn", "select_model" | "final_answer") => true,
            _ => false,
        })
        && checked_read_exchange(events, model, &[], "", false)
}

pub(crate) fn model_web_exchange(
    events: &[&crate::chats::ExecutionEvent],
    model: &ModelCandidate,
) -> bool {
    checked_read_exchange(events, model, &[], "", true)
}

/// A fresh exchange's receipts must all share one producing execution attempt.
/// Legacy rows (no attempt anywhere) retain historical validation; mixed or
/// multiple attempts are refused so a source exchange cannot be assembled
/// across different attempts of the same saved turn.
pub(crate) fn same_producer_attempt(events: &[&crate::chats::ExecutionEvent]) -> bool {
    let mut producer: Option<&str> = None;
    let mut legacy = false;
    for event in events {
        match event.attempt.as_deref() {
            Some(attempt) => {
                if legacy || attempt.trim().is_empty() || attempt != attempt.trim() { return false; }
                if producer.is_some_and(|prior| prior != attempt) { return false; }
                producer = Some(attempt);
            }
            None => {
                if producer.is_some() { return false; }
                legacy = true;
            }
        }
    }
    true
}

fn checked_read_exchange(
    events: &[&crate::chats::ExecutionEvent],
    model: &ModelCandidate,
    roster: &[crate::team::Member],
    root: &str,
    web_only: bool,
) -> bool {
    let [first, middle @ .., last] = events else { return false };
    if !same_producer_attempt(events) {
        return false;
    }
    if first.kind != "model_turn" || first.tool != "select_model" || first.outcome != "selected"
        || first.actor != "agent" || events.iter().any(|e| e.gateway != model.gateway || e.model != model.id) {
        return false;
    }

    // A named analyst is local to this project and this chat. Only their
    // visible answer can carry over. Never add their assignment to history.
    let analyst = last.kind == "handoff";
    let actor = last.actor.as_str();
    let handoff = |e: &crate::chats::ExecutionEvent, outcome: &str| {
        let Ok(d) = serde_json::from_str::<Value>(&e.details) else { return false };
        e.kind == "handoff" && e.tool == crate::team::DESKTOP_DELEGATE
            && e.outcome == outcome && e.actor == actor && d["workspace"] == root
            && d["parent"] == "PAIGE" && d["model_route"]["gateway"] == model.gateway
            && d["model_route"]["model"] == model.id && roster.iter().any(|m|
                actor.strip_prefix('@') == Some(m.slug.as_str())
                    && d["slug"] == m.slug && d["name"] == m.name)
    };
    if analyst {
        if web_only || !handoff(last, "replied") { return false; }
    } else if actor != "agent" || last.kind != "model_turn" || last.tool != "final_answer"
        || last.outcome != "complete" { return false; }

    let mut ids = HashSet::new();
    let mut pending = None;
    let mut assigned = !analyst;
    let mut outstanding = 0;
    let mut answered = false;
    let mut rounds = 0;
    let mut used_web = false;
    let mut web_rounds_match = true;
    for e in middle {
        if answered { return false; }
        if !web_only && e.kind == "context" && e.tool == "skill" && e.outcome == "applied"
            && e.actor == "agent" && rounds == 0 {
            let Ok(d) = serde_json::from_str::<Value>(&e.details) else { return false };
            if d["selection"] != "automatic" || !matches!(d["skill_id"].as_str(),
                Some("regression-testing" | "code-review" | "source-verification")) { return false; }
            continue;
        }
        if !assigned && handoff(e, "assigned") {
            assigned = true;
            continue;
        }
        if !assigned || e.actor != actor { return false; }
        let public_web_tool = !analyst && matches!(e.tool.as_str(),
            crate::web_search::READ_TOOL | crate::web_search::SEARCH_TOOL);
        match (e.kind.as_str(), e.tool.as_str(), e.outcome.as_str()) {
            ("model_turn", "model_round", outcome) if pending.is_none() && outstanding == 0 => {
                let Ok(d) = serde_json::from_str::<Value>(&e.details) else { return false };
                let Some(count) = d["returned_tool_calls"].as_u64() else { return false };
                rounds += 1;
                web_rounds_match &= matches!((outcome, d["finish_reason"].as_str()),
                    ("answered", Some("stop")) | ("tools_returned", Some("tool_calls")));
                match (outcome, count) {
                    ("answered", 0) => answered = true,
                    ("tools_returned", 1..) => outstanding = count,
                    _ => return false,
                }
            }
            ("tool_start", name, "started") if outstanding > 0 && pending.is_none() &&
                (public_web_tool || (!web_only && !analyst && !root.is_empty()
                    && name=="discover_projects" && model.gateway=="sovereign")
                    || (!web_only && matches!(name,
                "list_files" | "search_files" | "read_file" | "git_status" | "git_log" | "git_diff" |
                "git_branches" | "git_worktrees" | "capabilities_status" | "read_acceptance_register"))) => {
                let Ok(d) = serde_json::from_str::<Value>(&e.details) else { return false };
                let Some(id) = d["call_id"].as_str().filter(|s| !s.trim().is_empty()) else { return false; };
                if !ids.insert(id.to_owned()) { return false; }
                used_web |= public_web_tool;
                pending = Some(name);
            }
            ("tool", name, "ok" | "error") if pending == Some(name) => {
                if name=="discover_projects" {
                    // Catalog details stay local. Only a read for this binding
                    // can support replay of the customer's and PAIGE's words.
                    let Ok(d) = serde_json::from_str::<Value>(&e.details) else {return false};
                    if e.outcome!="ok" || d["active_project"].as_str()!=Some(root)
                        || !d["authorized_projects"].is_array() {return false;}
                }
                if public_web_tool && !model_web_result_receipt(name, &e.outcome, &e.details) {
                    return false;
                }
                pending = None;
                outstanding -= 1;
            }
            _ => return false,
        }
    }
    answered && (!web_only || used_web) && (!used_web || web_rounds_match)
}

fn model_web_result_receipt(name: &str, outcome: &str, details: &str) -> bool {
    if details.len() > 24_000 { return false; }
    let Ok(value) = serde_json::from_str::<Value>(details) else { return false; };
    let has_text = |field: &str| value[field].as_str().is_some_and(|text| !text.trim().is_empty());
    if outcome == "error" { return has_text("error"); }
    if value["untrusted_data"] != true { return false; }
    match name {
        crate::web_search::SEARCH_TOOL => value["pages_read"] == 0 && value["results"].is_array(),
        crate::web_search::READ_TOOL => has_text("url") && has_text("text"),
        _ => false,
    }
}

// Local connector results and specialist assignments must stay in their own
// transcript. Check the terminal record before omitting an entire pair.
pub(crate) fn web_exchange(events: &[&crate::chats::ExecutionEvent], route: &str) -> bool {
    let tool=match route {
        crate::web_search::READ_ROUTE=>crate::web_search::READ_TOOL,
        crate::web_search::ROUTE | crate::web_search::LEGACY_SEARCH_ROUTE=>"web_search",
        _=>return false,
    };
    matches!(events,[read,end] if read.kind=="tool" && read.tool==tool && matches!(read.outcome.as_str(),"ok"|"error")
        && end.kind=="connector_turn" && end.tool=="final_answer" && end.outcome=="complete")
        && events.iter().all(|e|e.model.is_empty() && e.gateway==route && e.actor=="agent")
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub(crate) struct FileEdit {
    pub(crate) path: String,
    pub(crate) sha256: String,
}

impl FileEdit {
    pub(crate) fn key(&self) -> (String, String) {
        (self.path.to_lowercase(), self.sha256.clone())
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct InFlight {
    pub(crate) id: String,
    pub(crate) tool: String,
    pub(crate) relative_path: Option<String>,
    pub(crate) edit: Option<FileEdit>,
    pub(crate) approved: bool,
    #[serde(default)]
    pub(crate) apply_started: bool,
    #[serde(default)]
    pub(crate) effect: Option<String>,
}

pub(crate) fn process_boot() -> &'static str {
    static BOOT: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    BOOT.get_or_init(|| {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default().as_nanos();
        format!("{}-{nanos}", std::process::id())
    })
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct RestartTest {
    pub(crate) boot: String,
    pub(crate) relative_path: String,
    pub(crate) edit: FileEdit,
    pub(crate) started: bool,
}

impl RestartTest {
    pub(crate) fn ready(&self) -> bool {
        !self.started && self.boot != process_boot()
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Checkpoint {
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub(crate) engineering_state: Option<EngineeringState>,
    pub(crate) turn_id: String,
    pub(crate) model: ModelCandidate,
    pub(crate) root: Option<String>,
    pub(crate) messages: Vec<Value>,
    pub(crate) rounds: usize,
    pub(crate) seen_calls: HashSet<String>,
    pub(crate) verified_edits: HashSet<(String, String)>,
    pub(crate) pending: Vec<String>,
    pub(crate) in_flight: Option<InFlight>,
    pub(crate) blocked: Option<String>,
    #[serde(default)]
    pub(crate) provider_registrations: HashMap<String, String>,
    #[serde(default)]
    pub(crate) workspace_access: (bool, bool),
    #[serde(default)]
    pub(crate) waiting_for_workspace: bool,
    #[serde(default)]
    pub(crate) verified_effects: HashSet<String>,
    #[serde(default)]
    pub(crate) specialist: Option<crate::team::DesktopHandoff>,
    #[serde(default)]
    pub(crate) workbench_plan: Option<crate::workbench_plan::PlanState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) restart_test: Option<RestartTest>,
    /// Durable specialist attempt bindings for this saved Work (S5).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) specialist_attempts: Vec<crate::execution::SpecialistAttemptBinding>,
}

// Per-turn recovery metadata. The workspace, model and permissions are checked
// independently on resume. A prior pass is never inferred from this state.
#[derive(Default,Clone,Serialize,Deserialize)]
pub(crate) struct EngineeringState {
    pub(crate) branch:String,
    pub(crate) proposed:Option<String>,
    pub(crate) created:bool,
    pub(crate) targets:std::collections::BTreeMap<String,String>,
}

impl Checkpoint {
    pub(crate) fn new(turn_id: &str, model: ModelCandidate, root: Option<String>, messages: Vec<Value>) -> Self {
        Self {
            engineering_state:None, turn_id: turn_id.into(), model, root, messages, rounds: 0, seen_calls: HashSet::new(),
            verified_edits: HashSet::new(), pending: Vec::new(), in_flight: None, blocked: None,
            provider_registrations: HashMap::new(), verified_effects: HashSet::new(), workspace_access: (false, false),
            waiting_for_workspace: false, specialist: None, workbench_plan: None, restart_test: None,
            specialist_attempts: Vec::new(),
        }
    }

    pub(crate) fn record_specialist_attempt(&mut self, binding: crate::execution::SpecialistAttemptBinding) -> Result<(), String> {
        crate::execution::validate_specialist_binding(&binding)?;
        if binding.parent_turn_id != self.turn_id {
            return Err("Specialist attempt binding belongs to another saved Work.".into());
        }
        if self.specialist_attempts.iter().any(|existing| existing.attempt_id == binding.attempt_id) {
            return Err("This specialist attempt identity is already bound in this Work.".into());
        }
        self.specialist_attempts.push(binding);
        Ok(())
    }

    pub(crate) fn specialist_attempt(&self, attempt_id: &str) -> Option<&crate::execution::SpecialistAttemptBinding> {
        self.specialist_attempts.iter().find(|binding| binding.attempt_id == attempt_id)
    }

    /// Persist the registry's authoritative specialist status and receipts
    /// into the existing Work checkpoint without changing Work identity.
    pub(crate) fn mirror_specialist_attempt(
        &mut self,
        binding: &crate::execution::SpecialistAttemptBinding,
    ) -> Result<(), String> {
        let target = self.specialist_attempts.iter_mut()
            .find(|existing| existing.attempt_id == binding.attempt_id)
            .ok_or("This specialist attempt is not bound in this Work.")?;
        if target.parent_turn_id != self.turn_id
            || target.parent_chat_id != binding.parent_chat_id
            || target.parent_turn_id != binding.parent_turn_id
            || target.work_id != binding.work_id
        {
            return Err("Specialist attempt binding belongs to another saved Work.".into());
        }

        use crate::execution::SpecialistAttemptStatus::*;

        if target == binding {
            return Ok(());
        }

        let mut expected_identity = target.clone();
        expected_identity.status = binding.status;
        expected_identity.effect_intents.clone_from(&binding.effect_intents);
        expected_identity.verified_effect_receipts.clone_from(&binding.verified_effect_receipts);
        expected_identity.handback_receipt.clone_from(&binding.handback_receipt);
        expected_identity.ended_at_ms = binding.ended_at_ms;
        if &expected_identity != binding {
            return Err("Specialist attempt identity changed during checkpoint update.".into());
        }

        let advances = matches!((target.status, binding.status),
            (Registered, Registered | Dispatched | EffectStarted | HandedBack | Reconciled | Failed | Cancelled)
                | (Dispatched, Dispatched | EffectStarted | HandedBack | Reconciled | Failed | Cancelled)
                | (EffectStarted, EffectStarted | HandedBack | Reconciled | Failed | Cancelled)
                | (HandedBack, Reconciled | Retired)
                | (Reconciled, Retired));
        if !advances
            || !binding.effect_intents.starts_with(&target.effect_intents)
            || !binding.verified_effect_receipts.starts_with(&target.verified_effect_receipts)
            || (target.handback_receipt.is_some() && binding.handback_receipt != target.handback_receipt)
            || binding.ended_at_ms < target.ended_at_ms
        {
            return Err("Specialist attempt update would reopen an attempt or rewrite saved evidence.".into());
        }
        *target = binding.clone();
        Ok(())
    }

    /// Durable fallback when a fresh process resumes saved specialist Work and
    /// the in-memory registry no longer holds the original attempt record.
    pub(crate) fn mark_specialist_handback(&mut self, attempt_id: &str, receipt: &str) -> Result<(), String> {
        if receipt.trim().is_empty() || receipt != receipt.trim() {
            return Err("Specialist handback receipt is missing or invalid.".into());
        }
        let binding = self.specialist_attempts.iter_mut()
            .find(|binding| binding.attempt_id == attempt_id)
            .ok_or("This specialist attempt is not bound in this Work.")?;
        if binding.handback_receipt.is_some()
            || !matches!(binding.status,
                crate::execution::SpecialistAttemptStatus::Dispatched
                    | crate::execution::SpecialistAttemptStatus::EffectStarted)
        {
            return Err("A specialist handback is accepted only once after dispatch.".into());
        }
        if binding.verified_effect_receipts.len() < binding.effect_intents.len() {
            return Err("Specialist handback requires every planned effect intent to have a verified receipt.".into());
        }
        binding.handback_receipt = Some(receipt.to_string());
        binding.status = crate::execution::SpecialistAttemptStatus::HandedBack;
        Ok(())
    }

    pub(crate) fn retire_specialist_handback(&mut self, attempt_id: &str, now_ms: i64) -> Result<(), String> {
        let binding = self.specialist_attempts.iter_mut()
            .find(|binding| binding.attempt_id == attempt_id)
            .ok_or("This specialist attempt is not bound in this Work.")?;
        if !matches!(binding.status,
            crate::execution::SpecialistAttemptStatus::HandedBack
                | crate::execution::SpecialistAttemptStatus::Reconciled)
        {
            return Err("Only a handed-back or reconciled specialist can be retired.".into());
        }
        if binding.verified_effect_receipts.len() < binding.effect_intents.len() {
            return Err("A specialist with unverified planned effects cannot be retired.".into());
        }
        binding.status = crate::execution::SpecialistAttemptStatus::Retired;
        binding.ended_at_ms = Some(now_ms);
        Ok(())
    }

    /// Terminalize an effect-free prior specialist attempt when a fresh native
    /// attempt is admitted after interruption or restart.
    pub(crate) fn supersede_specialist_attempt(&mut self, attempt_id: &str, now_ms: i64) -> Result<(), String> {
        let binding = self.specialist_attempts.iter_mut()
            .find(|binding| binding.attempt_id == attempt_id)
            .ok_or("This specialist attempt is not bound in this Work.")?;
        if !matches!(binding.status,
            crate::execution::SpecialistAttemptStatus::Registered
                | crate::execution::SpecialistAttemptStatus::Dispatched)
            || !binding.verified_effect_receipts.is_empty()
            || binding.handback_receipt.is_some()
        {
            return Err("Only an effect-free undispatched specialist attempt can be superseded.".into());
        }
        binding.status = crate::execution::SpecialistAttemptStatus::Cancelled;
        binding.ended_at_ms = Some(now_ms);
        Ok(())
    }

    pub(crate) fn begin_round(&mut self, assistant: Value, ids: &[String]) -> Result<(), String> {
        if !self.pending.is_empty() || self.in_flight.is_some() {
            return Err("The previous tool round is unresolved.".into());
        }
        // Validate all IDs before mutating state
        let mut round_set = HashSet::new();
        for id in ids {
            if self.seen_calls.contains(id) || !round_set.insert(id) {
                return Err("The gateway repeated a tool-call ID. The call was not rerun.".into());
            }
        }
        // All checks passed, now insert
        for id in ids {
            self.seen_calls.insert(id.clone());
        }
        self.pending = ids.to_vec();
        self.messages.push(assistant);
        self.rounds += 1;
        Ok(())
    }

    pub(crate) fn settle(&mut self, id: &str, output: &str) -> Result<(), String> {
        if self.pending.first().is_none_or(|next| next != id)
            || self.in_flight.as_ref().is_some_and(|current|current.id != id) {
            return Err("The result does not match the saved tool call.".into());
        }
        self.messages.push(tool_result(id, output));
        self.pending.remove(0);
        self.in_flight = None;
        Ok(())
    }

    pub(crate) fn skip_pending(&mut self) {
        for id in self.pending.drain(..) {
            self.messages.push(tool_result(&id, r#"{"error":"This queued action did not run before the pause. Use the verified results to decide what is still needed."}"#));
        }
    }

    pub(crate) fn needs_workspace(&self) -> bool {
        if self.root.is_some() || self.workspace_access != (false, false)
            || self.in_flight.is_some() || !self.pending.is_empty() || !self.verified_edits.is_empty() {
            return false;
        }
        if self.waiting_for_workspace && self.verified_effects.is_empty() {
            return true;
        }

        // Older builds only recorded the denial as a normal tool error.
        // Adopt a grant only if the legacy task has no successful or unknown result.
        let mut denied_for_workspace = false;
        for message in self.messages.iter().filter(|message| message["role"] == "tool") {
            let Some(error) = message["content"].as_str()
                .and_then(|text| serde_json::from_str::<Value>(text).ok())
                .and_then(|result| result["error"].as_str().map(str::to_owned)) else {
                return false;
            };
            let is_workspace_denial = error == "no active authorization; grant a root first";
            let rejected_before_dispatch = is_workspace_denial
                || matches!(error.as_str(), "privileged/destructive command requires explicit owner approval" | "project root is not authorized")
                || (error.starts_with("command '") && error.ends_with("' not found in PATH"));
            if !rejected_before_dispatch {
                return false;
            }
            denied_for_workspace |= is_workspace_denial;
        }
        denied_for_workspace && self.verified_effects.is_empty()
    }

    pub(crate) fn accept_workspace(&mut self, root: Option<String>, read: bool, write: bool) -> Result<(), String> {
        if !self.needs_workspace() {
            return Err("This saved task cannot change its workspace.".into());
        }
        let root = root.filter(|_| read).ok_or("Authorize a project folder in Files before continuing.")?;
        self.root = Some(root);
        self.workspace_access = (read, write);
        self.waiting_for_workspace = false;
        Ok(())
    }

    pub(crate) fn completed_edit(&self, edit: &FileEdit) -> bool {
        self.verified_edits.contains(&edit.key())
    }
}

pub(crate) fn tool_result(id: &str, output: &str) -> Value {
    serde_json::json!({ "role": "tool", "tool_call_id": id, "content": output })
}

pub(crate) fn safe_to_interrupt(tool: &str) -> bool {
    matches!(tool, "read_file" | "list_files" | "search_files" | "git_status" | "git_log" | "git_diff" |
        "git_branches" | "git_worktrees" | "linear_get_issue" | crate::workbench_plan::RESEARCH)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Checkpoint {
        Checkpoint::new("turn-1", ModelCandidate {
            id: "fixture".into(), gateway: "test-harness".into(), tools: true, context_bytes: 128_000, coding_tier: 1,
            reasoning_supported: false, reasoning_levels: Vec::new(), vision_supported: false,
        }, Some("C:\\lab".into()), Vec::new())
    }

    #[test]
    fn mismatched_result_never_clears_an_unrelated_flight() {
        let mut task=fixture();
        task.begin_round(serde_json::json!({"role":"assistant"}), &["read".into()]).unwrap();
        task.in_flight=Some(InFlight {id:"different".into(),tool:"write_file".into(),
            relative_path:None,edit:None,approved:true,apply_started:true,effect:None});
        assert!(task.settle("read","ok").is_err());
        assert_eq!(task.pending,["read"]);
        assert!(task.in_flight.is_some());
    }

    #[test]
    #[ignore = "explicit public references only, isolated test profile"]
    fn public_sources_checkpoint_to_reopened_docx() {
        use crate::{ask::AskReceipt,chats::ChatsStore,workbench_plan::{PlanState,RESEARCH}};
        use serde_json::json;
        use std::io::Read;
        let _isolation=crate::secrets::scope_test_config_dir("two_reference_recovery");
        let mut task=fixture();
        let root=task.root.clone().unwrap();
        if std::env::var_os("PAIGE_UNIT_RESUME_REFERENCE_FIXTURE").is_some() {
            // The child inherits a read-only handle to just the fictional
            // chat store. Restore a byte copy into its own fresh SEIR grant.
            let mut data=Vec::new();
            std::io::stdin().take(1_000_001).read_to_end(&mut data).unwrap();
            assert!(data.len()<=1_000_000);
            let dir=crate::secrets::config_dir().unwrap();
            std::fs::write(dir.join("chats.json"),&data).unwrap();
            let chats=crate::chats::chat_list().unwrap().chats;
            assert_eq!(chats.len(),1);
            let chat=chats[0].id.clone();
            let restored=ChatsStore::checkpoint(&chat,true).unwrap().unwrap();
            assert_eq!(restored.turn_id,task.turn_id);
            assert_eq!(restored.root,task.root);
            assert_eq!(restored.model.gateway,"test-harness");
            finish_reference_report(&chat,&root,restored);
            return;
        }
        let chat=ChatsStore::new_build_fixture(&root);
        ChatsStore::begin_checked_turn(Some(&chat), &task.turn_id, "Compare test runners for our demo. PRIVATE_REQUEST_QUOTE".into(),
            false,None,Some(&root)).unwrap();
        let args=json!({"source_id":"by-topic","topic":"Compare Rust and Node test runners"});
        task.begin_round(json!({"role":"assistant","tool_calls":[{"id":"pair","type":"function",
            "function":{"name":RESEARCH,"arguments":args.to_string()}}]}),&["pair".into()]).unwrap();
        let mut plan=PlanState::default();
        let proof=plan.research(&args).unwrap();
        assert!(proof["excerpt"].as_str().unwrap().contains("#[test]"));
        assert!(proof["comparison_source"]["excerpt"].as_str().unwrap().contains("node:test"));
        println!("Read Rust {} and Node {}. Partial flags {}, {}",proof["excerpt_sha256"],
            proof["comparison_source"]["excerpt_sha256"],proof["truncated"],proof["comparison_source"]["truncated"]);
        let mut altered=proof.clone();
        altered["excerpt"]=json!("Changed text");
        assert!(crate::workbench_plan::source_memory(&altered).is_none());
        task.settle("pair",&proof.to_string()).unwrap();
        task.workbench_plan=Some(plan);
        let event=AskReceipt { attempt: None,timestamp:crate::ask::now_ms(),turn_id:task.turn_id.clone(),
            kind:"plan".into(),tool:RESEARCH.into(),gateway:"test-harness".into(),model:"fixture".into(),
            summary:"Official sources read".into(),outcome:"ok".into(),details:proof.to_string(),actor:"agent".into()};
        ChatsStore::record_with_checkpoint(&chat,&event,None,Some(&task)).unwrap();
        drop(task);
        let store=crate::secrets::config_dir().unwrap().join("chats.json");
        let child=std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--ignored","--exact","continuation::tests::public_sources_checkpoint_to_reopened_docx","--nocapture"])
            .env("PAIGE_UNIT_RESUME_REFERENCE_FIXTURE","1")
            .stdin(std::fs::File::open(store).unwrap())
            .output().unwrap();
        assert!(child.status.success(),"{}",String::from_utf8_lossy(&child.stderr));
        let output=String::from_utf8(child.stdout).unwrap();
        let line=output.lines().find(|l|l.contains("Scoped recall OK.")).expect("child did not finish");
        println!("Recovery process completed: {line}");
    }

    fn finish_reference_report(chat:&str,root:&str,mut restored:Checkpoint) {
        use crate::{ask::AskReceipt,chats::{ChatsStore,ChatMessage}};
        use serde_json::json;
        use std::io::Read;
        let event=AskReceipt { attempt: None,timestamp:crate::ask::now_ms(),turn_id:restored.turn_id.clone(),
            kind:"workflow".into(),tool:"final_answer".into(),gateway:"test-harness".into(),model:"fixture".into(),
            summary:"Fictional report checked".into(),outcome:"complete".into(),details:"{}".into(),actor:"agent".into()};
        assert!(restored.begin_round(json!({}),&["pair".into()]).is_err());
        let msg=restored.messages.last().unwrap();
        assert_eq!(msg["tool_call_id"],"pair");
        let evidence:Value=serde_json::from_str(msg["content"].as_str().unwrap()).unwrap();
        assert!(crate::workbench_plan::source_memory(&evidence).is_some());
        assert!(evidence["excerpt"].as_str().unwrap().contains("#[test]"));
        assert!(evidence["comparison_source"]["excerpt"].as_str().unwrap().contains("node:test"));
        let sources=restored.workbench_plan.as_ref().unwrap().sources();
        assert_eq!(sources.len(),2);
        let report=crate::word_report::Report::from_markdown(
            "# Test runners\nRust marks a test with the test attribute [rust-tests].\nNode provides node:test [node-24-tests].",sources).unwrap();
        let dir=crate::secrets::config_dir().unwrap();
        let path=dir.join("test-reference-comparison.docx");
        let bytes=report.to_docx().unwrap();
        std::fs::write(&path,&bytes).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(),bytes);
        let mut zip=zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
        let mut links=String::new();
        zip.by_name("word/_rels/document.xml.rels").unwrap().read_to_string(&mut links).unwrap();
        for reference in sources.values() {assert!(links.contains(&reference.url));}
        drop(zip);
        let answer=ChatMessage{role:"assistant".into(),turn_id:Some(event.turn_id.clone()),
            text:"The example report has both references. PRIVATE_ANSWER_QUOTE #[test] node:test".into(),model:None,model_label:None,
            gateway:Some("test-harness".into()),tool_events:vec![]};
        for _ in 0..2 { ChatsStore::record(&chat,&event,Some(answer.clone())).unwrap(); }
        assert!(ChatsStore::checkpoint(&chat,true).unwrap().is_none());
        assert!(ChatsStore::save_checkpoint(&chat,&restored).is_err());
        let list=crate::chats::chat_list().unwrap();
        assert_eq!(list.chats.iter().find(|c| c.id==chat).unwrap().messages.len(),2);
        let next=ChatsStore::new_build_fixture(&root);
        let memory=json!(ChatsStore::project_memory(&next,&root).unwrap()).to_string();
        assert!(memory.contains("rust-tests") && memory.contains("node-24-tests"));
        assert!(!memory.contains("#[test]") && !memory.contains("node:test"));
        assert!(!memory.contains("PRIVATE_REQUEST") && !memory.contains("PRIVATE_ANSWER"));
        assert!(ChatsStore::project_memory(&next,"other-project").unwrap().is_empty());
        println!("Reopened {} bytes and two citations. Duplicate completion suppressed. Scoped recall OK.",bytes.len());
    }

    #[test]
    fn a_waiting_task_accepts_its_first_authorized_workspace_once() {
        let mut task = fixture();
        assert!(task.accept_workspace(Some(r"C:\other".into()), true, true).is_err());
        task.root = None;
        task.waiting_for_workspace = true;
        assert!(task.accept_workspace(None, false, false).is_err());
        assert!(task.accept_workspace(Some(r"C:\project".into()), false, true).is_err());
        task.accept_workspace(Some(r"C:\project".into()), true, true).unwrap();
        assert_eq!(task.root.as_deref(), Some(r"C:\project"));
        assert_eq!(task.workspace_access, (true, true));
        assert!(task.accept_workspace(Some(r"C:\other".into()), true, true).is_err());
    }

    #[test]
    fn legacy_workspace_denial_can_recover_only_when_settled_without_effects() {
        let mut task = fixture();
        task.root = None;
        task.messages.push(tool_result("legacy", r#"{"error":"no active authorization; grant a root first"}"#));
        assert!(task.needs_workspace());
        task.pending.push("unsettled".into());
        assert!(!task.needs_workspace());
        task.pending.clear();
        task.messages.push(tool_result("old-command", r#"{"error":"failed to wait for process"}"#));
        assert!(!task.needs_workspace());
        task.messages.pop();
        task.messages.push(tool_result("old-command", r#"{"exit_code":0}"#));
        assert!(!task.needs_workspace());
    }

    #[test]
    fn saved_protocol_keeps_verified_results_and_skips_unsent_calls() {
        let mut task = fixture();
        for round in 0..11 {
            let call = round.to_string();
            task.begin_round(serde_json::json!({ "role": "assistant" }), &[call.clone()]).unwrap();
            task.settle(&call, "verified").unwrap();
        }
        task.begin_round(serde_json::json!({ "role": "assistant" }), &["queued".into()]).unwrap();
        let mut restored: Checkpoint = serde_json::from_slice(&serde_json::to_vec(&task).unwrap()).unwrap();
        restored.skip_pending();
        assert_eq!(restored.rounds, 12);
        assert_eq!(restored.messages.iter().filter(|m| m["content"] == "verified").count(), 11);
        assert_eq!(restored.messages.last().unwrap()["tool_call_id"], "queued");
        assert!(restored.begin_round(Value::Null, &["0".into()]).is_err());
    }

    #[test]
    fn verified_file_reference_survives_a_restart_and_windows_path_case() {
        let mut task = fixture();
        let edit = FileEdit { path: "C:\\lab\\example.js".into(), sha256: "approved-bytes".into() };
        task.verified_edits.insert(edit.key());
        let restored: Checkpoint = serde_json::from_slice(&serde_json::to_vec(&task).unwrap()).unwrap();
        assert!(restored.completed_edit(&FileEdit { path: "c:\\LAB\\EXAMPLE.JS".into(), ..edit.clone() }));
        assert!(!restored.completed_edit(&FileEdit { sha256: "different-bytes".into(), ..edit }));
        assert!(!safe_to_interrupt("run_command"));
    }

    #[test]
    fn verified_effect_refuses_workspace_adoption_even_when_waiting() {
        let mut task = fixture();
        task.root = None;
        task.waiting_for_workspace = true;
        task.verified_effects.insert("verified-effect-1".into());
        assert!(!task.needs_workspace());
        assert!(task.accept_workspace(Some(r"C:\project".into()), true, true).is_err());
    }

    #[test]
    fn begin_round_rejects_duplicate_ids_without_polluting_seen_calls() {
        let mut task = fixture();
        task.begin_round(serde_json::json!({ "role": "assistant" }), &["call-1".into()]).unwrap();
        task.settle("call-1", "ok").unwrap();
        let err = task.begin_round(serde_json::json!({ "role": "assistant" }), &["call-2".into(), "call-2".into()]).unwrap_err();
        assert_eq!(err, "The gateway repeated a tool-call ID. The call was not rerun.");
        assert_eq!(task.rounds, 1);
        assert!(task.pending.is_empty());
        assert_eq!(task.seen_calls.len(), 1);
        assert!(task.seen_calls.contains("call-1"));
        assert!(!task.seen_calls.contains("call-2"));
        task.begin_round(serde_json::json!({ "role": "assistant" }), &["call-2".into()]).unwrap();
        assert_eq!(task.rounds, 2);
        assert_eq!(task.pending, vec!["call-2"]);
    }
}

#[cfg(test)]
mod r9_checkpoint_specialist_attempts {
    use super::*;

    const DIGEST: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    fn checkpoint() -> Checkpoint {
        Checkpoint::new("work-turn", crate::gateway::ModelCandidate {
            id: "qwen".into(), gateway: "sovereign".into(), coding_tier: 4, tools: true,
            context_bytes: 128_000, reasoning_supported: false, reasoning_levels: Vec::new(),
            vision_supported: false,
        }, Some("C:/fixture".into()), vec![])
    }

    fn binding(attempt: &str, turn: &str) -> crate::execution::SpecialistAttemptBinding {
        crate::execution::SpecialistAttemptBinding {
            attempt_id: attempt.into(), parent_attempt_id: Some("parent-attempt".into()),
            parent_turn_id: turn.into(), parent_chat_id: "work-chat".into(),
            work_id: "work:work-chat:work-turn".into(), root: "C:/fixture".into(),
            tenant: "local".into(), child_agent_id: "reviewer-instance-1".into(),
            role_id: "reviewer".into(), role_version: "desktop-handoff-v1".into(),
            objective_digest: DIGEST.into(), lease_id: format!("lease-{attempt}"),
            lease_expires_at_ms: 4_000, grant_epoch: "grant-1".into(),
            provider: "fixture".into(), model: "fixture".into(), session: "session-1".into(),
            status: crate::execution::SpecialistAttemptStatus::Registered,
            effect_intents: Vec::new(), verified_effect_receipts: Vec::new(),
            handback_receipt: None, created_at_ms: 1_000, ended_at_ms: None,
        }
    }

    #[test]
    fn specialist_binding_persists_before_dispatch_and_legacy_checkpoint_keeps_empty() {
        let mut saved = checkpoint();
        saved.record_specialist_attempt(binding("child-1", "work-turn")).unwrap();
        assert_eq!(saved.specialist_attempt("child-1").unwrap().parent_turn_id, "work-turn");
        assert!(saved.record_specialist_attempt(binding("child-1", "work-turn")).is_err());
        assert!(saved.record_specialist_attempt(binding("child-2", "other-turn")).is_err());
        let round: Checkpoint = serde_json::from_slice(&serde_json::to_vec(&saved).unwrap()).unwrap();
        assert_eq!(round.specialist_attempts.len(), 1);
        assert_eq!(round.specialist_attempt("child-1").unwrap().root, "C:/fixture");
        // A legacy checkpoint without the field opens with no inferred bindings.
        let mut legacy = serde_json::to_value(&saved).unwrap();
        legacy.as_object_mut().unwrap().remove("specialist_attempts");
        let old: Checkpoint = serde_json::from_value(legacy).unwrap();
        assert!(old.specialist_attempts.is_empty());
        assert!(old.specialist_attempt("child-1").is_none());
    }

    #[test]
    fn specialist_handback_and_retirement_persist_without_creating_a_second_attempt() {
        let mut saved = checkpoint();
        saved.record_specialist_attempt(binding("child-1", "work-turn")).unwrap();
        assert!(saved.mark_specialist_handback("child-1", "premature").is_err());
        let mut dispatched = binding("child-1", "work-turn");
        dispatched.status = crate::execution::SpecialistAttemptStatus::Dispatched;
        saved.mirror_specialist_attempt(&dispatched).unwrap();
        saved.mark_specialist_handback("child-1", "handback:receipt-1").unwrap();
        let handed = saved.specialist_attempt("child-1").unwrap();
        assert_eq!(handed.status, crate::execution::SpecialistAttemptStatus::HandedBack);
        assert_eq!(handed.handback_receipt.as_deref(), Some("handback:receipt-1"));
        assert!(saved.mark_specialist_handback("child-1", "handback:receipt-2").is_err());
        assert!(saved.retire_specialist_handback("child-1", 5_000).is_ok());
        let retired = saved.specialist_attempt("child-1").unwrap();
        assert_eq!(retired.status, crate::execution::SpecialistAttemptStatus::Retired);
        assert_eq!(retired.ended_at_ms, Some(5_000));
        assert_eq!(retired.handback_receipt.as_deref(), Some("handback:receipt-1"));
        assert!(saved.retire_specialist_handback("child-1", 6_000).is_err());
        // The registry's authoritative status can be mirrored into the same binding.
        let mut dispatched = binding("child-1", "work-turn");
        dispatched.status = crate::execution::SpecialistAttemptStatus::Dispatched;
        assert!(saved.mirror_specialist_attempt(&dispatched).is_err());
        assert_eq!(saved.specialist_attempt("child-1").unwrap().status,
            crate::execution::SpecialistAttemptStatus::Retired);
        let mut foreign = binding("child-1", "other-turn");
        foreign.work_id = "work:other:other-turn".into();
        assert!(saved.mirror_specialist_attempt(&foreign).is_err());
        let mut reconciled = binding("child-1", "work-turn");
        reconciled.status = crate::execution::SpecialistAttemptStatus::Reconciled;
        reconciled.ended_at_ms = Some(7_000);
        assert!(saved.mirror_specialist_attempt(&reconciled).is_err());
        let mut fresh = checkpoint();
        fresh.record_specialist_attempt(binding("child-9", "work-turn")).unwrap();
        fresh.supersede_specialist_attempt("child-9", 9_000).unwrap();
        assert_eq!(fresh.specialist_attempt("child-9").unwrap().status,
            crate::execution::SpecialistAttemptStatus::Cancelled);
        assert!(fresh.supersede_specialist_attempt("child-9", 9_001).is_err());
        let mut planned = checkpoint();
        planned.record_specialist_attempt(binding("child-10", "work-turn")).unwrap();
        let mut stale = binding("child-10", "work-turn");
        stale.status = crate::execution::SpecialistAttemptStatus::Dispatched;
        stale.effect_intents = vec![DIGEST.into()];
        planned.mirror_specialist_attempt(&stale).unwrap();
        assert!(planned.mark_specialist_handback("child-10", "answer-only").is_err());
        assert!(planned.retire_specialist_handback("child-10", 9_500).is_err());
    }
}

#[cfg(test)]
mod r9_producer_attempt_exchange {
    use super::*;

    fn event(attempt: Option<&str>) -> crate::chats::ExecutionEvent {
        crate::chats::ExecutionEvent {
            timestamp: 1, kind: "model_turn".into(), tool: "model_round".into(),
            gateway: "fixture".into(), model: "fixture".into(), summary: String::new(),
            outcome: "answered".into(), details: "{}".into(), actor: "agent".into(),
            turn_id: Some("saved-turn".into()), attempt: attempt.map(str::to_string),
        }
    }

    #[test]
    fn fresh_exchange_requires_one_producer_attempt_while_legacy_stays_valid() {
        let same = [event(Some("attempt-1")), event(Some("attempt-1"))];
        let refs: Vec<_> = same.iter().collect();
        assert!(same_producer_attempt(&refs));
        let mixed = [event(Some("attempt-1")), event(Some("attempt-2"))];
        let refs: Vec<_> = mixed.iter().collect();
        assert!(!same_producer_attempt(&refs));
        let partial = [event(Some("attempt-1")), event(None)];
        let refs: Vec<_> = partial.iter().collect();
        assert!(!same_producer_attempt(&refs));
        let legacy = [event(None), event(None)];
        let refs: Vec<_> = legacy.iter().collect();
        assert!(same_producer_attempt(&refs));
        let blank = [event(Some(" ")), event(Some(" "))];
        let refs: Vec<_> = blank.iter().collect();
        assert!(!same_producer_attempt(&refs));
    }
}
