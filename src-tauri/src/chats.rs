//! Durable Direct Chat history with owner-visible execution evidence.
//!
//! Chats and their messages/execution events are persisted to
//! `chats.json` under the app config directory (see `secrets::config_dir`),
//! so conversations survive closing and reopening PAIGE Desktop. Nothing
//! here spawns turns or mutates source files; it is display-oriented record
//! keeping. Commands are thin, typed wrappers over [`ChatsStore`].

use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::Path;

pub(crate) mod review_draft;
use crate::ask::AskReceipt;

#[tauri::command(async)]
pub(crate) fn chat_review_draft(app: AppHandle, chat_id: String, request: review_draft::Request) -> Result<review_draft::Snapshot,String> {
    review_draft::access_native(app, chat_id, request)
}

#[tauri::command(async)]
pub(crate) fn chat_composer_draft(
    app: AppHandle, chat_id: Option<String>, request: review_draft::ComposerRequest,
) -> Result<review_draft::ComposerSnapshot,String> {
    review_draft::composer_native(app, chat_id, request)
}

use crate::broker::{self, BrokerState};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager};
use crate::continuation::Checkpoint;
use crate::secrets::config_dir;
use crate::team::{Member, Team};
use crate::workflows::{research_artifact, ResearchArtifact, WorkflowRequest, WorkflowRun, WorkflowTemplate};
use std::collections::HashMap;

pub const STORE_VERSION: u32 = 1;

pub(crate) const REVIEW_CHANGED: &str =
    "The saved task or file proposal changed. Check the current task and review the change again.";

// Called under the existing chat-store lock before advancing the plan-bound file
// review. The broker still owns authorization, scope, cancellation and commit.
fn check_write_review(
    chat: &Chat, prior: Option<&Checkpoint>, candidate: Option<&Checkpoint>, receipt: &AskReceipt,
) -> Result<(), String> {
    if receipt.tool != "write_file" || !matches!(receipt.kind.as_str(), "tool_start" | "approval")
        || ![prior, candidate].iter().flatten().any(|s| s.workbench_plan.is_some()) {
        return Ok(());
    }
    let (Some(old), Some(next)) = (prior, candidate) else { return Err(REVIEW_CHANGED.into()) };
    let id = receipt.turn_id.as_str();
    if id.is_empty() || old.turn_id != id || next.turn_id != id || chat.archived
        || chat.recorded_turn_ids.contains(&receipt.turn_id)
        || chat.messages.iter().filter(|m| m.role == "user" && m.turn_id.as_deref() == Some(id)).count() != 1
        || old.root != next.root || old.workspace_access != next.workspace_access || chat.no_project
        || (!chat.project_roots.is_empty() && !matches!(chat.project_roots.as_slice(), [p] if Some(p) == old.root.as_ref()))
        || old.model != next.model || old.messages != next.messages || old.pending != next.pending
        || old.rounds != next.rounds || old.seen_calls != next.seen_calls
        || old.verified_edits != next.verified_edits || old.verified_effects != next.verified_effects
        || old.waiting_for_workspace != next.waiting_for_workspace
        || old.provider_registrations != next.provider_registrations
        || serde_json::to_value((&old.restart_test, &old.specialist)).map_err(|_| REVIEW_CHANGED)?
            != serde_json::to_value((&next.restart_test, &next.specialist)).map_err(|_| REVIEW_CHANGED)?
        || old.blocked.is_some() || next.blocked.is_some() || old.workbench_plan != next.workbench_plan {
        return Err(REVIEW_CHANGED.into());
    }
    let mut runs = chat.workflow_runs.iter().filter(|r| r.turn_id == id);
    let flow = runs.next().map(|r| &r.request);
    if runs.next().is_some() || flow.is_some_and(|f| Some(&f.workspace_root) != old.root.as_ref()
        || (f.worktree.is_some() && chat.project_roots.len() != 1)) {
        return Err(REVIEW_CHANGED.into());
    }
    // Only the private engineering path stores the original user text
    // without prompt enrichment. Other routes may add scoped context.
    if old.model.gateway == "sovereign" {
        let text = chat.messages.iter().find(|m| m.role == "user" && m.turn_id.as_deref() == Some(id))
            .ok_or(REVIEW_CHANGED)?.text.as_str();
        let user = old.messages.get(1).ok_or(REVIEW_CHANGED)?;
        if !flow.is_some_and(|f| f.template == WorkflowTemplate::EngineeringV1 && f.worktree.is_some()
            && !f.restart_before_tests && f.file_scope.is_none() && f.visual.is_none() && !f.word_report)
            || user["role"] != "user" || user["content"].as_str() != Some(text) {
            return Err(REVIEW_CHANGED.into());
        }
    }
    let details: serde_json::Value = serde_json::from_str(&receipt.details).map_err(|_| REVIEW_CHANGED)?;
    // A failed file preparation can have no edit. Never replace an open call.
    if receipt.kind == "tool_start" {
        let call = next.in_flight.as_ref().ok_or(REVIEW_CHANGED)?;
        if old.in_flight.is_some() || call.tool != "write_file" || call.approved || call.apply_started
            || next.pending.first() != Some(&call.id) || call.id.is_empty()
            || details["call_id"].as_str() != Some(call.id.as_str()) || receipt.outcome != "started" {
            return Err(REVIEW_CHANGED.into());
        }
        return Ok(());
    }
    let (Some(a), Some(b)) = (old.in_flight.as_ref(), next.in_flight.as_ref())
        else { return Err(REVIEW_CHANGED.into()) };
    let Some(edit) = a.edit.as_ref() else { return Err(REVIEW_CHANGED.into()) };
    if a.tool != "write_file" || a.tool != b.tool || a.id.is_empty() || a.id != b.id
        || next.pending.first() != Some(&a.id) || a.relative_path != b.relative_path
        || a.edit != b.edit || a.apply_started != (receipt.outcome == "cancelled_before_apply") {
        return Err(REVIEW_CHANGED.into());
    }
    let proposal = details["proposal_id"].as_str().filter(|s| !s.is_empty()).ok_or(REVIEW_CHANGED)?;
    if details["call_id"].as_str() != Some(a.id.as_str())
        || details["path"].as_str() != Some(edit.path.as_str()) {
        return Err(REVIEW_CHANGED.into());
    }
    // Only events from this exact turn can advance the review. Side turns
    // are independent, even if they were the last activity in this chat.
    let last = chat.execution.iter().rev().find(|e| e.turn_id.as_deref() == Some(id)).ok_or(REVIEW_CHANGED)?;
    let previous: serde_json::Value = serde_json::from_str(&last.details).map_err(|_| REVIEW_CHANGED)?;
    let stage = match (last.kind.as_str(), last.outcome.as_str(), receipt.outcome.as_str()) {
        ("tool_start", "started", "awaiting_review") => !a.approved && !b.approved && !b.apply_started,
        ("tool_start", "started", "test_bypass") => !a.approved && b.approved && !b.apply_started,
        ("approval", "awaiting_review", "awaiting_confirmation") => !a.approved && !b.approved && !b.apply_started,
        ("approval", "awaiting_confirmation", "confirmed") => !a.approved && b.approved && !b.apply_started,
        ("approval", "confirmed" | "test_bypass", "applying") => a.approved && b.approved && b.apply_started,
        ("approval", "applying", "cancelled_before_apply") => a.approved && b.approved && !b.apply_started,
        (_, _, "declined" | "failed" | "review_closed") => !a.approved && !b.approved && !b.apply_started,
        _ => false,
    };
    if !stage || last.tool != a.tool || previous["call_id"] != details["call_id"]
        || (last.kind == "approval" && previous["proposal_id"].as_str() != Some(proposal)) {
        return Err(REVIEW_CHANGED.into());
    }
    Ok(())
}

fn can_retry_openrouter_free(chat: &Chat, saved: &Checkpoint) -> bool {
    if chat.archived || saved.blocked.is_some() || saved.root.is_none() || !saved.workspace_access.0
        || !crate::gateway::is_retired_gateway_key(&saved.model.gateway)
        || saved.rounds != 0 || !saved.seen_calls.is_empty() || !saved.pending.is_empty()
        || saved.in_flight.is_some() || !saved.verified_edits.is_empty() || !saved.verified_effects.is_empty() {
        return false;
    }

    let events = || chat.execution.iter().filter(|event| event.turn_id.as_deref() == Some(&saved.turn_id));
    events().all(|event| event.kind == "model_turn"
        || (event.kind == "context" && event.tool == "project_memory" && event.outcome == "applied"))
        && events().next_back().is_some_and(|event|
            event.tool == "task_paused" && event.outcome == "paused"
                && event.gateway == saved.model.gateway && event.model == saved.model.id
                && event.summary == crate::ask::GATEWAY_STREAM_ERROR)
        && events().any(|event|
            event.tool == "select_model" && event.outcome == "selected"
                && event.gateway == saved.model.gateway && event.model == saved.model.id
                && serde_json::from_str::<serde_json::Value>(&event.details).ok().is_some_and(|details|
                    details["manual_pin_honored"].as_bool() == Some(false)))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn id_number(id: &str) -> Option<u64> {
    id.rsplit('-').next().and_then(|s| s.parse().ok())
}

// ---------------------------------------------------------------------------
// Persisted types
// ---------------------------------------------------------------------------

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
pub struct ChatToolEvent {
    pub tool: String,
    pub ok: bool,
    pub summary: String,
    pub timestamp: u64,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
pub struct ChatMessage {
    pub role: String, // "user" | "assistant"
    pub text: String,
    #[serde(default)]
    pub tool_events: Vec<ChatToolEvent>,
    #[serde(default)]
    pub model_label: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub gateway: Option<String>,
    #[serde(default)]
    pub turn_id: Option<String>,
}

/// One durable execution event ("What PAIGE did") for a turn/tool step.
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
pub struct ExecutionEvent {
    pub timestamp: u64,
    pub kind: String, // "model_turn" | "tool"
    pub tool: String,
    pub gateway: String,
    pub model: String,
    pub summary: String,
    pub outcome: String,
    pub details: String, // compact JSON with rich detail (paths, diffs, bytes, …)
    pub actor: String,   // "human" | "agent" | "unknown"
    #[serde(default)]
    pub turn_id: Option<String>,
    /// Producing execution attempt recorded at the original emitter.
    /// Legacy rows stay `None`; display must never infer an attempt.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attempt: Option<String>,
}

// Historical ownership is a half-open message interval. It never authorizes
// the project, and never extends the contiguous context for a new request.
#[derive(Clone, Serialize, Deserialize, Debug)]
struct ProjectInterval {
    root: String,
    start: usize,
    end: usize,
    #[serde(default)]
    legacy: bool,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Chat {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    automatic_title: Option<bool>,
    pub created_at: u64,
    pub updated_at: u64,
    pub archived: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<Team>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub specialists: Vec<Member>,
    #[serde(default)]
    pub project_roots: Vec<String>,
    // Display history only. project_roots remains the singleton active target.
    #[serde(default)]
    pub project_connections: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    project_intervals: Vec<ProjectInterval>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    project_bound_from: Option<usize>,
    #[serde(default)]
    pub no_project: bool,
    #[serde(default)]
    pub messages: Vec<ChatMessage>,
    #[serde(default)]
    pub execution: Vec<ExecutionEvent>,
    #[serde(default)]
    pub recorded_turn_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub workflow_runs: Vec<WorkflowRun>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume: Option<ResumeStatus>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ResumeStatus {
    pub turn_id: String,
    pub rounds: usize,
    pub root: Option<String>,
    pub blocked: Option<String>,
    #[serde(default)]
    pub waiting_for_workspace: bool,
    #[serde(default)]
    pub restart_ready: bool,
    #[serde(default)]
    pub restart_waiting: bool,
    #[serde(default)]
    pub can_retry_openrouter_free: bool,
    /// Which route this saved task currently continues on (transparency for
    /// the owner's same-conversation model choice, Owner directive 2026-12-28).
    #[serde(default)]
    pub model_gateway: String,
    #[serde(default)]
    pub model_id: String,
    pub read: bool,
    pub write: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ChatsFile {
    pub version: u32,
    pub chats: Vec<Chat>,
    #[serde(default)]
    pub active_id: Option<String>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    checkpoints: HashMap<String, Checkpoint>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    review_drafts: HashMap<String, String>,
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

pub struct ChatsStore {
    pub chats: Vec<Chat>,
    pub active_id: Option<String>,
    next_id: u64,
    checkpoints: HashMap<String, Checkpoint>,
    review_drafts: HashMap<String, String>,
}

#[derive(Serialize)]
pub(crate) struct ProjectMemoryEntry {
    pub(crate) chat_id: String,
    pub(crate) title: String,
    pub(crate) turn_id: String,
    request: String,
    reported_result: Option<String>,
    verified_steps: Vec<String>,
}

/// Re-entrant turn lock (F-1, RC22c). A model-dispatched tool runs INSIDE the active
/// turn while the guard taken by `ask_send`/`ask_resume` is still alive on the turn's
/// thread; re-acquisition by that owning thread must succeed, or the remedy deadlocks
/// by construction ("Could not acquire the active turn lock: ... would block", the
/// same class already fixed once for `provision_worktree`, see project.rs). The OS
/// advisory lock stays bound to the original handle, and every other thread still
/// sees would-block, so turn serialization against UI commands and other instances
/// of the app is unchanged.
#[derive(Debug)]
pub(crate) struct TurnLock {
    file: Option<fs::File>,
    key: Option<String>,
    owns_entry: bool,
}

enum TurnLockOwner { Idle, Held(std::thread::ThreadId), HandingOff }

static TURN_LOCK_OWNERS: std::sync::OnceLock<Mutex<HashMap<String, TurnLockOwner>>> = std::sync::OnceLock::new();

fn turn_lock_owners() -> &'static Mutex<HashMap<String, TurnLockOwner>> {
    TURN_LOCK_OWNERS.get_or_init(|| Mutex::new(HashMap::new()))
}

impl TurnLock {
    fn set_owner(&self, owner: TurnLockOwner) {
        if self.owns_entry {
            if let Some(key) = &self.key {
                turn_lock_owners().lock().unwrap_or_else(|error| error.into_inner()).insert(key.clone(), owner);
            }
        }
    }

    /// Called on the command thread immediately before the guard moves to the turn
    /// thread. While handed off, no thread may re-enter, so a second concurrent send
    /// cannot ride along on the in-flight lock.
    pub(crate) fn handoff(&self) {
        if self.file.is_some() {
            self.set_owner(TurnLockOwner::HandingOff);
        }
    }

    /// Called as the turn thread's first action. Tools dispatched from there
    /// (attach_project -> chat pin / broker grant) then re-enter their own turn lock.
    pub(crate) fn adopt(&self) {
        if self.file.is_some() {
            self.set_owner(TurnLockOwner::Held(std::thread::current().id()));
        }
    }

    fn acquire(file_name: &str, key: &str) -> Result<TurnLock, String> {
        let lock = OpenOptions::new().create(true).read(true).write(true).truncate(false)
            .open(config_dir()?.join(file_name))
            .map_err(|e| format!("Could not open the active turn lock: {e}"))?;
        let me = std::thread::current().id();
        match lock.try_lock() {
            Ok(()) => {
                turn_lock_owners().lock().unwrap_or_else(|error| error.into_inner())
                    .insert(key.to_string(), TurnLockOwner::Held(me));
                Ok(TurnLock { file: Some(lock), key: Some(key.to_string()), owns_entry: true })
            }
            Err(error) => {
                let reentrant = matches!(turn_lock_owners().lock().unwrap_or_else(|e| e.into_inner()).get(key),
                    Some(TurnLockOwner::Held(owner)) if *owner == me);
                if reentrant {
                    // This handle closes unlocked; the real guard keeps holding the OS lock.
                    Ok(TurnLock { file: None, key: None, owns_entry: false })
                } else {
                    Err(format!("Could not acquire the active turn lock: {error}"))
                }
            }
        }
    }
}

impl Drop for TurnLock {
    fn drop(&mut self) {
        if self.owns_entry
            && let Some(key) = &self.key {
            turn_lock_owners().lock().unwrap_or_else(|error| error.into_inner()).remove(key);
        }
    }
}

impl ChatsStore {
    pub fn lock_turn() -> Result<TurnLock, String> {
        TurnLock::acquire("chats-turn.lock", "global")
    }

    /// Per-conversation turn guard for independently executed conversations.
    /// The global `lock_turn` remains the short store/serialization guard; a turn
    /// holds only its own conversation key so a different conversation can execute.
    #[allow(dead_code)]
    pub(crate) fn lock_conversation_turn(chat_id: &str) -> Result<TurnLock, String> {
        if chat_id.trim().is_empty() {
            return Err("Conversation identity is required for the turn lock.".into());
        }
        let digest = {
            use sha2::{Digest, Sha256};
            let mut h = Sha256::new();
            h.update(b"paige/chat-turn-lock/v1\0");
            h.update(chat_id.as_bytes());
            hex::encode(h.finalize())
        };
        let short = &digest[..16];
        TurnLock::acquire(&format!("chats-turn-{short}.lock"), &format!("chat:{digest}"))
    }

    fn load(path: &Path) -> Result<Self, String> {
        let mut store = ChatsStore { chats: Vec::new(), active_id: None, next_id: 1, checkpoints: HashMap::new(), review_drafts: HashMap::new() };
        match fs::read(path) {
            Ok(bytes) => {
                let file: ChatsFile = serde_json::from_slice(&bytes)
                    .map_err(|_| "Chat history cannot be read. The original chats.json was preserved for recovery.".to_string())?;
                if file.version != STORE_VERSION {
                    return Err("Chat history uses an unsupported version. The original chats.json was preserved.".into());
                }
                store.chats = file.chats;
                for chat in &mut store.chats {
                    if let [root] = chat.project_roots.as_slice()
                        && !chat.project_connections.contains(root) {
                        chat.project_connections.push(root.clone());
                    }
                }
                store.active_id = file.active_id;
                store.checkpoints = file.checkpoints;
                store.review_drafts = file.review_drafts;
            }
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Could not open chat history: {error}")),
        }
        if !store.chats.iter().any(|c| Some(c.id.as_str()) == store.active_id.as_deref()) {
            store.active_id = None;
        }
        store.next_id = store.chats.iter().filter_map(|c| id_number(&c.id)).max().unwrap_or(0) + 1;
        Ok(store)
    }

    fn save(&self, path: &Path) -> Result<(), String> {
        let body = ChatsFile {
            version: STORE_VERSION,
            chats: self.chats.clone(),
            active_id: self.active_id.clone(),
            checkpoints: self.checkpoints.clone(),
            review_drafts: self.review_drafts.clone(),
        };
        let json = serde_json::to_vec(&body)
            .map_err(|e| format!("serialize chats: {e}"))?;
        let tmp = path.with_extension("pending");
        (|| -> std::io::Result<()> {
            let mut file = fs::File::create(&tmp)?;
            file.write_all(&json)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&tmp, path)
        })().map_err(|e| format!("Could not save chat history: {e}"))
    }

    fn access<R>(write: bool, f: impl FnOnce(&mut Self) -> Result<R, String>) -> Result<R, String> {
        Self::locked(|store,path| {
            let result = f(store)?;
            if write { store.save(path)?; }
            Ok(result)
        })
    }

    fn locked<R>(f: impl FnOnce(&mut Self, &Path) -> Result<R,String>) -> Result<R,String> {
        let dir = config_dir()?;
        let lock = OpenOptions::new().create(true).read(true).write(true).truncate(false)
            .open(dir.join("chats.lock")).map_err(|e| format!("Could not open chat history lock: {e}"))?;
        lock.lock().map_err(|e| format!("Could not lock chat history: {e}"))?;
        let path = dir.join("chats.json");
        let mut store = Self::load(&path)?;
        f(&mut store, &path)
    }

    pub fn find(&self, id: &str) -> Option<&Chat> {
        self.chats.iter().find(|c| c.id == id)
    }

    pub fn find_mut(&mut self, id: &str) -> Option<&mut Chat> {
        self.chats.iter_mut().find(|c| c.id == id)
    }

    #[cfg(test)]
    fn touch(&mut self, id: &str, at: u64) {
        if let Some(c) = self.find_mut(id) {
            c.updated_at = at;
        }
    }

    pub fn new_chat(&mut self, project_roots: Vec<String>, at: u64) -> Chat {
        let id = format!("chat-{at:x}-{}", self.next_id);
        self.next_id += 1;
        let chat = Chat {
            id: id.clone(),
            title: "New chat".to_string(),
            automatic_title: Some(true),
            created_at: at,
            updated_at: at,
            archived: false,
            team: None,
            specialists: Vec::new(),
            project_bound_from: (!project_roots.is_empty()).then_some(0),
            project_connections: project_roots.clone(),
            project_intervals: Vec::new(),
            project_roots,
            no_project: false,
            messages: Vec::new(),
            execution: Vec::new(),
            recorded_turn_ids: Vec::new(),
            workflow_runs: Vec::new(),
            resume: None,
        };
        self.chats.insert(0, chat.clone());
        self.active_id = Some(id.clone());
        chat
    }

    pub fn rename(&mut self, id: &str, title: &str, at: u64) -> Result<(), String> {
        let title = title.trim();
        if title.is_empty() {
            return Err("chat title must not be empty".to_string());
        }
        let c = self.find_mut(id).ok_or_else(|| format!("chat not found: {id}"))?;
        c.title = title.to_string();
        c.automatic_title = Some(false);
        c.updated_at = at;
        Ok(())
    }

    pub fn set_archived(&mut self, id: &str, archived: bool, at: u64) -> Result<(), String> {
        let c = self.find_mut(id).ok_or_else(|| format!("chat not found: {id}"))?;
        c.archived = archived;
        c.updated_at = at;
        Ok(())
    }

    pub fn delete(&mut self, id: &str) -> Result<(), String> {
        let pos = self.chats.iter().position(|c| c.id == id)
            .ok_or_else(|| format!("chat not found: {id}"))?;
        self.chats.remove(pos);
        review_draft::erase(&mut self.review_drafts, id);
        self.checkpoints.remove(id);
        if self.active_id.as_deref() == Some(id) {
            self.active_id = self.chats.first().map(|c| c.id.clone());
        }
        Ok(())
    }

    pub fn list_sorted(&self) -> Vec<Chat> {
        let mut chats = self.chats.clone();
        for chat in &mut chats {
            for message in &mut chat.messages {
                if message.role == "assistant" && let Some(single) = crate::ask::repeated_answer(&message.text) {
                    message.text = single.to_owned();
                }
            }
            show_saved_linear_results(chat);
            chat.resume = self.checkpoints.get(&chat.id).map(|checkpoint| ResumeStatus {
                turn_id: checkpoint.turn_id.clone(), rounds: checkpoint.rounds, root: checkpoint.root.clone(),
                blocked: checkpoint.blocked.clone().or_else(|| checkpoint.restart_test.as_ref()
                    .filter(|test| test.started)
                    .map(|_| "Restart verification was already started. Check its receipts before running any new test.".into())),
                waiting_for_workspace: checkpoint.needs_workspace(),
                restart_ready: checkpoint.restart_test.as_ref().is_some_and(|test| test.ready() && checkpoint.blocked.is_none()),
                restart_waiting: checkpoint.restart_test.as_ref().is_some_and(|test| !test.started),
                can_retry_openrouter_free: can_retry_openrouter_free(chat, checkpoint),
                read: checkpoint.workspace_access.0, write: checkpoint.workspace_access.1,
                model_gateway: checkpoint.model.gateway.clone(), model_id: checkpoint.model.id.clone(),
            });
        }
        chats.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| a.id.cmp(&b.id)));
        chats
    }

    /// Client-visible search: matches title and message text.
    pub fn search(&self, query: &str) -> Vec<Chat> {
        let q = query.trim().to_lowercase();
        self.list_sorted().into_iter().filter(|c| {
            q.is_empty()
                || c.title.to_lowercase().contains(&q)
                || c.team.as_ref().is_some_and(|team| team.members.iter().any(|member|
                    member.name.to_lowercase().contains(&q) || member.slug.to_lowercase().contains(&q)))
                || c.specialists.iter().any(|m| m.name.to_lowercase().contains(&q) || m.slug.contains(&q))
                || c.messages.iter().any(|m| m.text.to_lowercase().contains(&q))
        }).collect()
    }

    #[cfg(test)]
    fn append_messages(&mut self, id: &str, messages: Vec<ChatMessage>, at: u64) -> Result<(), String> {
        let c = self.find_mut(id).ok_or_else(|| format!("chat not found: {id}"))?;
        c.messages.extend(messages);
        c.updated_at = at;
        Ok(())
    }

    /// Only native Ask code can add work evidence. The renderer can read it.
    pub fn record(
        id: &str,
        receipt: &AskReceipt,
        message: Option<ChatMessage>,
    ) -> Result<(), String> {
        Self::record_with_checkpoint(id, receipt, message, None)
    }

    pub(crate) fn record_with_checkpoint(
        id: &str,
        receipt: &AskReceipt,
        message: Option<ChatMessage>,
        checkpoint: Option<&Checkpoint>,
    ) -> Result<(), String> {
        Self::access(true, |store| Self::record_locked(store,id,receipt,message,checkpoint))
    }

    fn record_locked(
        store: &mut Self, id: &str, receipt: &AskReceipt,
        message: Option<ChatMessage>, checkpoint: Option<&Checkpoint>,
    ) -> Result<(), String> {
            {
                let chat = store.find(id).ok_or("Conversation was not found.")?;
                check_write_review(chat, store.checkpoints.get(id), checkpoint, receipt)?;
                if chat.recorded_turn_ids.contains(&receipt.turn_id) {
                    return Ok(());
                }
            }
            if let Some(checkpoint) = checkpoint {
                if checkpoint.turn_id != receipt.turn_id {
                    return Err("The receipt does not belong to the saved task.".into());
                }
                store.put_checkpoint(id, checkpoint)?;
            }
            let side_turn = store.checkpoints.get(id).is_some_and(|s| s.turn_id != receipt.turn_id);
            let chat = store.find_mut(id).ok_or("Conversation was not found.")?;
            let r = receipt;
            if !side_turn { chat.update_linear_title(r); }
            chat.execution.push(ExecutionEvent {
                timestamp: r.timestamp,
                kind: r.kind.clone(),
                tool: r.tool.clone(),
                gateway: r.gateway.clone(),
                model: r.model.clone(),
                summary: r.summary.clone(),
                outcome: r.outcome.clone(),
                details: r.details.clone(),
                actor: r.actor.clone(),
                turn_id: Some(r.turn_id.clone()),
                attempt: r.attempt.clone(),
            });
            let terminal = message.is_some() || matches!(r.outcome.as_str(), "cancelled" | "failed") && r.tool == "turn_ended";
            if let Some(message) = message {
                chat.messages.push(message);
                chat.recorded_turn_ids.push(r.turn_id.clone());
            } else if matches!(r.outcome.as_str(), "cancelled" | "failed") && r.tool == "turn_ended" {
                chat.recorded_turn_ids.push(r.turn_id.clone());
            }
            chat.updated_at = now_ms();
            if terminal && store.checkpoints.get(id).is_some_and(|saved| saved.turn_id == r.turn_id) {
                store.checkpoints.remove(id);
            }
            Ok(())
    }

    fn put_checkpoint(&mut self, id: &str, checkpoint: &Checkpoint) -> Result<(), String> {
        let chat = self.find(id).ok_or("Conversation was not found.")?;
        if chat.recorded_turn_ids.contains(&checkpoint.turn_id)
            || !chat.messages.iter().any(|message| message.role == "user" && message.turn_id.as_deref() == Some(&checkpoint.turn_id))
            || self.checkpoints.get(id).is_some_and(|saved| saved.turn_id != checkpoint.turn_id) {
            return Err("The saved coding task no longer belongs to this conversation.".into());
        }
        let mut next = checkpoint.clone();
        if self.checkpoints.get(id).is_some_and(|prior| prior.blocked.as_deref() == Some(ATTACH_SETTLING)) {
            next.blocked = Some(ATTACH_SETTLING.into());
        }
        self.checkpoints.insert(id.into(), next);
        Ok(())
    }

    pub(crate) fn save_checkpoint(id: &str, checkpoint: &Checkpoint) -> Result<(), String> {
        Self::access(true, |store| store.put_checkpoint(id, checkpoint))
    }

    pub(crate) fn checkpoint(id: &str, require_open: bool) -> Result<Option<Checkpoint>, String> {
        Self::access(false, |store| {
            let chat = store.find(id).ok_or("Conversation was not found.")?;
            if require_open && chat.archived {
                return Err("Unarchive the conversation before resuming the task.".into());
            }
            Ok(store.checkpoints.get(id).cloned())
        })
    }

    pub(crate) fn is_active(id: &str) -> Result<bool, String> {
        Self::access(false, |store| Ok(store.active_id.as_deref() == Some(id)))
    }

    pub(crate) fn can_retry_openrouter_free(id: &str, checkpoint: &Checkpoint) -> Result<bool, String> {
        Self::access(false, |store| {
            let chat = store.find(id).ok_or("Conversation was not found.")?;
            Ok(can_retry_openrouter_free(chat, checkpoint))
        })
    }

    pub fn team(id: &str) -> Result<Option<Team>, String> {
        Self::access(false, |store| {
            Ok(store.find(id).ok_or("Conversation was not found.")?.team.clone())
        })
    }

    pub(crate) fn specialists(id: &str) -> Result<Vec<Member>, String> {
        Self::access(false, |store| {
            Ok(store.find(id).ok_or("Conversation was not found.")?.specialists.clone())
        })
    }

    pub(crate) fn add_specialist(id: &str, member: Member) -> Result<Chat, String> {
        let _turn = Self::lock_turn()?;
        Self::access(true, |store| {
            let chat = store.find_mut(id).ok_or("Conversation was not found.")?;
            if chat.archived || chat.no_project || chat.project_roots.is_empty() {
                return Err("Open a chat with a pinned project before adding a specialist.".into());
            }
            if chat.specialists.iter().chain(chat.team.iter().flat_map(|team| &team.members))
                .any(|saved| saved.slug.eq_ignore_ascii_case(&member.slug)) {
                return Err(format!("This chat already has a specialist with the handle @{}.", member.slug));
            }
            if chat.specialists.len() >= 6 {
                return Err("This chat already has six named specialists.".into());
            }
            chat.specialists.push(member);
            chat.updated_at = now_ms();
            Ok(chat.clone())
        })
    }

    pub fn save_team(chat_id: Option<&str>, team: Team) -> Result<Chat, String> {
        let _turn = Self::lock_turn()?;
        Self::access(true, |store| {
            let id = chat_id.map(str::to_owned).unwrap_or_else(|| store.new_chat(vec![], now_ms()).id);
            let chat = store.find_mut(&id).ok_or("Conversation was not found.")?;
            if chat.archived {
                return Err("Unarchive the chat before adding specialists.".into());
            }
            if team.members.iter().any(|member| chat.specialists.iter()
                .any(|saved| saved.slug.eq_ignore_ascii_case(&member.slug))) {
                return Err("One of these handles already belongs to a specialist in this chat.".into());
            }
            if chat_id.is_none() { chat.no_project = true; }
            chat.team = Some(team);
            Ok(chat.clone())
        })
    }

    fn unique_chat(&self, id: &str) -> Result<&Chat, String> {
        let mut rows = self.chats.iter().filter(|chat| chat.id == id);
        let chat = rows.next().ok_or("Conversation was not found.")?;
        if rows.next().is_some() { return Err(PROJECT_CHANGED.into()); }
        Ok(chat)
    }

    fn select_checked(&mut self, requested: Option<String>) -> Result<(), String> {
        if let Some(key) = requested.as_deref().or(self.active_id.as_deref()) {
            self.unique_chat(key)?.verified_target()?;
        }
        if let Some(key) = requested { self.active_id = Some(key); }
        Ok(())
    }

    pub(crate) fn workspace(id: &str) -> Result<(Option<String>, bool), String> {
        Self::access(false, |store| store.unique_chat(id)?.verified_target())
    }

    fn output_chat(&self, id: &str) -> Result<&Chat, String> {
        self.find(id).filter(|chat| !chat.archived && self.active_id.as_deref() == Some(id))
            .ok_or_else(|| "Open this conversation to review its outputs.".into())
    }

    pub(crate) fn read_outputs<R>(id: &str, read: impl FnOnce(&Chat) -> Result<R, String>) -> Result<R, String> {
        Self::access(false, |store| read(store.output_chat(id)?))
    }

    pub(crate) fn record_output_decision(
        id: &str, revalidate: impl FnOnce(&Chat) -> Result<ExecutionEvent, String>,
    ) -> Result<(), String> {
        Self::access(true, |store| {
            // The active chat can change even while a native prompt holds the turn lock.
            let mut event = revalidate(store.output_chat(id)?)?;
            let chat = store.find_mut(id).ok_or("The conversation is unavailable.")?;
            event.timestamp = now_ms();
            chat.updated_at = event.timestamp;
            chat.execution.push(event);
            Ok(())
        })
    }

    pub(crate) fn image_receipt(id: &str, turn_id: &str) -> Result<crate::visual_qa::Image, String> {
        Self::access(false, |store| {
            let chat = store.find(id).ok_or("Conversation was not found.")?;
            let event = chat.execution.iter().rev().find(|event| event.kind == "tool"
                && event.gateway == crate::chat_images::ROUTE && event.tool == crate::chat_images::RECEIPT
                && event.outcome == "verified" && event.turn_id.as_deref() == Some(turn_id))
                .ok_or("No verified image was saved for this turn.")?;
            let details: serde_json::Value = serde_json::from_str(&event.details)
                .map_err(|_| "The image receipt could not be read.")?;
            serde_json::from_value(details["image"].clone()).map_err(|_| "The image receipt is invalid.".into())
        })
    }

    pub(crate) fn last_listed_png(id: &str) -> Result<Option<String>, String> {
        Self::access(false, |store| {
            let chat = store.find(id).ok_or("Conversation was not found.")?;
            let first = chat.switched_project_boundary().or(chat.project_bound_from).unwrap_or(0);
            let bound_messages = &chat.messages[first.min(chat.messages.len())..];
            let Some(event) = chat.execution.iter().rev().find(|event| event.tool == "list_files"
                && event.kind == "tool" && event.outcome == "ok"
                && bound_messages.iter().any(|msg| msg.role == "user" && msg.turn_id.is_some() && msg.turn_id == event.turn_id))
                else { return Ok(None); };
            let details: serde_json::Value = serde_json::from_str(&event.details)
                .map_err(|_| "The previous file list could not be read.")?;
            let mut names = details["files"].as_array().into_iter().flatten()
                .filter_map(|entry| entry["rel_path"].as_str())
                .filter_map(|path| crate::visual_qa::screenshot_path(path).ok())
                .collect::<Vec<_>>();
            names.sort_unstable();
            names.dedup();
            if names.len() == 1 { return Ok(names.pop()); }
            Ok(None)
        })
    }

    pub(crate) fn workflow_request(id: &str, turn_id: &str) -> Result<Option<WorkflowRequest>, String> {
        Self::access(false, |store| {
            let chat = store.find(id).ok_or("Conversation was not found.")?;
            chat.check_workflow_project(turn_id)?;
            Ok(chat.workflow_runs.iter().find(|run| run.turn_id == turn_id)
                .map(|run| run.request.clone()))
        })
    }

    /// CJ-01 revision journey: the latest committed, verified Word report in
    /// this chat from a DIFFERENT turn, taken from its durable receipt.
    pub(crate) fn previous_word_report(id: &str, exclude_turn: &str) -> Result<Option<serde_json::Value>, String> {
        Self::access(false, |store| {
            let chat = store.find(id).ok_or("Conversation was not found.")?;
            Ok(chat.execution.iter().rev()
                .filter(|event| event.kind == "tool"
                    && event.tool == crate::word_report::CREATE
                    && (chat.project_intervals.is_empty()
                        || event.turn_id.as_deref().is_some_and(|id| chat.turn_bound_to_active_project(id)))
                    && matches!(event.outcome.as_str(), "committed_verified" | "target_verified")
                    && event.turn_id.as_deref().unwrap_or("") != exclude_turn)
                .find_map(|event| {
                    let details: serde_json::Value = serde_json::from_str(&event.details).ok()?;
                    let report = details.get("report")?;
                    report.get("blocks").and_then(|b| b.as_array()).map(|_| report.clone())
                }))
        })
    }

    pub(crate) fn visual_run(id: &str, turn_id: &str) -> Result<(WorkflowRun, Vec<ExecutionEvent>), String> {
        Self::access(false, |store| {
            let chat = store.find(id).ok_or("Conversation was not found.")?;
            chat.check_workflow_project(turn_id)?;
            let run = chat.workflow_runs.iter().find(|run| run.turn_id == turn_id
                && run.request.template == WorkflowTemplate::VisualQaV1 && run.request.visual.is_some())
                .ok_or("The Visual QA run was not found.")?;
            let events = chat.execution.iter().filter(|event| event.turn_id.as_deref() == Some(turn_id))
                .cloned().collect();
            Ok((run.clone(), events))
        })
    }

    pub(crate) fn word_report_for_open(id: &str, turn_id: &str) -> Result<(WorkflowRun, ResearchArtifact), String> {
        Self::access(false, |store| {
            let chat = store.find(id).ok_or("Conversation was not found.")?;
            chat.check_workflow_project(turn_id)?;
            let run = chat.workflow_runs.iter().find(|run| run.turn_id == turn_id && run.request.word_report())
                .ok_or("The Word report run was not found.")?;
            let artifact = research_artifact(chat, turn_id).ok_or("The Word report is not verified.")?;
            Ok((run.clone(), artifact))
        })
    }

    pub(crate) fn pending_research_artifact(id: &str, turn_id: &str) -> Result<Option<(WorkflowRun, ResearchArtifact)>, String> {
        Self::access(false, |store| {
            let chat = store.find(id).ok_or("Conversation was not found.")?;
            if chat.archived {
                return Err("Unarchive this conversation before accepting its artifact.".into());
            }
            chat.check_workflow_project(turn_id)?;
            let run = chat.workflow_runs.iter().find(|run| run.turn_id == turn_id
                && run.request.template == WorkflowTemplate::ResearchV1)
                .ok_or("The research run was not found.")?;
            if chat.execution.iter().any(|event| event.turn_id.as_deref() == Some(turn_id)
                && event.tool == "workflow_acceptance" && event.outcome == "accepted") {
                return Ok(None);
            }
            if !chat.execution.iter().any(|event| event.turn_id.as_deref() == Some(turn_id)
                && event.tool == "final_answer" && event.outcome == "complete") {
                return Err("Wait for the workflow to finish before reviewing the artifact.".into());
            }
            let artifact = research_artifact(chat, turn_id).ok_or("This run has no verified artifact preview.")?;
            if crate::outputs::already_decided(chat, turn_id, &artifact.path, &artifact.sha256) {
                return Err("This version already has a decision in Outputs.".into());
            }
            Ok(Some((run.clone(), artifact)))
        })
    }

    pub(crate) fn record_workflow_decision(id: &str, turn_id: &str, mut event: ExecutionEvent) -> Result<(), String> {
        Self::access(true, |store| {
            let chat = store.find_mut(id).ok_or("Conversation was not found.")?;
            chat.check_workflow_project(turn_id)?;
            if chat.archived || !chat.workflow_runs.iter().any(|run| run.turn_id == turn_id) {
                return Err("The workflow conversation changed during confirmation.".into());
            }
            event.timestamp = now_ms();
            chat.updated_at = event.timestamp;
            chat.execution.push(event);
            Ok(())
        })
    }

    pub fn begin_turn(
        id: Option<&str>, turn_id: &str, text: String, may_send_while_paused: bool,
        workflow: Option<WorkflowRequest>,
    ) -> Result<(String, Vec<serde_json::Value>), String> {
        Self::begin_checked_turn(id, turn_id, text, may_send_while_paused, workflow, None)
    }

    #[cfg(test)]
    pub(crate) fn new_build_fixture(root: &str) -> String {
        Self::access(true, |store| Ok(store.new_chat(vec![root.into()],1).id)).unwrap()
    }

    pub(crate) fn begin_checked_turn(
        id: Option<&str>, turn_id: &str, text: String, may_send_while_paused: bool,
        workflow: Option<WorkflowRequest>, checked_root: Option<&str>,
    ) -> Result<(String, Vec<serde_json::Value>), String> {
        Self::begin_with_draft(id,turn_id,text,may_send_while_paused,workflow,checked_root,None)
            .map(|(id, history, _)| (id, history))
    }

    pub(crate) fn begin_with_draft(
        id: Option<&str>, turn_id: &str, text: String, may_send_while_paused: bool,
        workflow: Option<WorkflowRequest>, checked_root: Option<&str>,
        submission: Option<review_draft::Submission<'_>>,
    ) -> Result<(String, Vec<serde_json::Value>, Option<String>), String> {
        Self::access(true, |store| {
            // A model probe can outlast a workspace switch. Never reactivate
            // the earlier conversation or apply a stale approval on completion.
            if let Some(root) = checked_root {
                let id = id.ok_or("Reopen the project conversation before sending.")?;
                let chat = store.output_chat(id)?;
                if root.is_empty() || chat.no_project || !matches!(chat.project_roots.as_slice(), [p] if p == root)
                    // A saved local role has no execution authority. A connected team
                    // and an unfinished checkpoint still require their own route.
                    || chat.team.is_some() || store.checkpoints.contains_key(id)
                    || workflow.as_ref().is_some_and(|flow| {
                        flow.template != crate::workflows::WorkflowTemplate::EngineeringV1
                            || flow.workspace_root!=root || flow.worktree.is_none()
                            || flow.restart_before_tests || flow.file_scope.is_some()
                            || flow.word_report || flow.visual.is_some()
                    }) || may_send_while_paused {
                    return Err("This paused task was saved against a different project or workflow, so it was \
not sent. Resume the task to continue it as saved, or send a new instruction to start fresh. Your draft \
is still here.".into());
                }
            }
            let at = now_ms();
            let original_chat = id;
            let id = match id {
                Some(id) => id.to_string(),
                None => store.new_chat(vec![], at).id,
            };
            // Existing side routes keep their separate turn. They cannot
            // reuse a saved task ID, replace its workflow or replay its history.
            let side_turn = store.checkpoints.contains_key(&id);
            if side_turn && may_send_while_paused {
                let chat = store.find(&id).ok_or("Conversation was not found.")?;
                if workflow.is_some() || turn_id.is_empty()
                    || store.checkpoints[&id].turn_id == turn_id
                    || chat.messages.iter().any(|m| m.turn_id.as_deref() == Some(turn_id))
                    || chat.recorded_turn_ids.iter().any(|t| t == turn_id) {
                    return Err("This side request needs a separate turn without a workflow.".into());
                }
            }
            if side_turn && !may_send_while_paused {
                return Err("This task is paused. You can check workspace access, look up a Linear or GitHub issue, or read the selected Notion page here. To start other work in this conversation, resume or end the saved task first.".into());
            }
            let chat = store.find_mut(&id).ok_or("Conversation was not found.")?;
            if chat.archived {
                return Err("Unarchive the conversation before sending a message.".into());
            }
            if submission.is_some() && (turn_id.is_empty()
                || chat.messages.iter().any(|m| m.turn_id.as_deref() == Some(turn_id))
                || chat.execution.iter().any(|r| r.turn_id.as_deref() == Some(turn_id))
                || chat.recorded_turn_ids.iter().any(|id| id == turn_id)
                || chat.workflow_runs.iter().any(|run| run.turn_id == turn_id)) {
                return Err("This message already has a saved turn. Check the conversation.".into());
            }
            let failed: std::collections::HashSet<_> = chat.execution.iter()
                .filter(|event| event.tool == "turn_ended" && event.outcome == "failed")
                .filter_map(|event| event.turn_id.as_deref())
                .collect();
            let completed: std::collections::HashSet<_> = chat.messages.iter()
                .filter(|m| m.role == "assistant")
                .filter_map(|m| m.turn_id.as_deref())
                .filter(|turn| !failed.contains(turn))
                .collect();
            let local_or_handoff_turns: std::collections::HashSet<_> = chat.execution.iter()
                .filter(|event| matches!(event.gateway.as_str(), "notion-mcp" | "github-mcp" | "git-sync" | crate::web_search::ROUTE | crate::web_search::LEGACY_SEARCH_ROUTE | crate::web_search::READ_ROUTE) || event.kind == "team_turn"
                    || (event.kind == "handoff" && event.tool != crate::team::DESKTOP_DELEGATE))
                .filter_map(|event| event.turn_id.as_deref())
                .collect();
            // After switching projects, do not replay earlier roots' responses
            // as model context, including the tail of a turn that switched.
            let current = chat.switched_project_boundary().unwrap_or(0);
            let history = chat.messages[current..].iter()
                .skip_while(|m| current != 0 && m.role != "user")
                .filter(|_| !side_turn)
                .filter(|m| !m.turn_id.as_deref().is_some_and(|turn| local_or_handoff_turns.contains(turn)))
                .filter(|m| matches!(m.role.as_str(), "user" | "assistant"))
                .filter(|m| m.turn_id.as_deref().is_none_or(|turn| completed.contains(turn)))
                .map(|m| {
                    let text = if m.role == "assistant" {
                        crate::ask::repeated_answer(&m.text).unwrap_or(&m.text)
                    } else { &m.text };
                    serde_json::json!({ "role": m.role, "content": text })
                })
                .collect();
            if !side_turn { chat.title_from_request(&text); }
            if let Some(request) = workflow {
                chat.workflow_runs.push(WorkflowRun {
                    turn_id: turn_id.into(), requested_at: at, request,
                });
            }
            chat.messages.push(ChatMessage {
                role: "user".into(), text, tool_events: vec![], model_label: None,
                model: None, gateway: None, turn_id: Some(turn_id.into()),
            });
            chat.updated_at = at;
            // One locked replacement publishes the user turn, initial native
            // receipts and empty marker. A failed write keeps the old draft.
            let revision = if let Some(submitted) = submission {
                let sent = chat.messages.last().ok_or("Missing submitted text.")?.text.clone();
                for receipt in submitted.receipts {
                    if receipt.turn_id != turn_id || !matches!(receipt.tool.as_str(),"select_model" | "workflow_selected") {
                        return Err("The saved request does not match this turn.".into());
                    }
                    Self::record_locked(store,&id,receipt,None,None)?;
                }
                Some(review_draft::consume(store, original_chat, &sent, &submitted)?)
            } else { None };
            store.active_id = Some(id.clone());
            Ok((id, history, revision))
        })
    }
    // The caller checks the live read grant. Recheck the persisted chat
    // binding under the store lock before inspecting any conversation.
    pub(crate) fn project_memory(id: &str, root: &str) -> Result<Vec<ProjectMemoryEntry>, String> {
        Self::access(false, |store| Ok(store.recent_project_memory(id, root)))
    }

    fn recent_project_memory(&self, id: &str, root: &str) -> Vec<ProjectMemoryEntry> {
        let belongs = |chat: &Chat| {
            !chat.no_project && !chat.archived
                && matches!(chat.project_roots.as_slice(), [pinned] if pinned == root)
        };
        if !self.find(id).is_some_and(belongs) {
            return Vec::new();
        }
        let mut other_chats: Vec<_> = self.chats.iter()
            .filter(|chat| chat.id != id && belongs(chat)).collect();
        other_chats.sort_by_key(|chat| std::cmp::Reverse(chat.updated_at));
        other_chats.into_iter().filter_map(|chat| chat.latest_project_memory(root)).take(3).collect()
    }
}

fn show_saved_linear_results(chat: &mut Chat) {
    let existing_replies: std::collections::HashSet<_> = chat.messages.iter()
        .filter(|message| message.role == "assistant")
        .filter_map(|message| message.turn_id.as_deref())
        .collect();
    let readbacks: Vec<_> = chat.messages.iter().enumerate().filter_map(|(index, message)| {
        let turn = message.turn_id.as_deref()?;
        if message.role != "user" || existing_replies.contains(turn)
            || !chat.execution.iter().any(|event| event.turn_id.as_deref() == Some(turn)
                && event.tool == "turn_ended" && event.outcome == "failed") {
            return None;
        }
        let identifier = crate::linear_lookup::requested_issue(&message.text).ok().flatten()?;
        let issue = chat.execution.iter().rev()
            .filter(|event| event.turn_id.as_deref() == Some(turn) && event.kind == "tool"
                && event.tool == "linear_get_issue" && event.outcome == "ok")
            .find_map(|event| {
                let result = serde_json::from_str(&event.details).ok()?;
                crate::linear_lookup::Issue::from_tool_result(&identifier, &result).ok()
            })?;
        let text = format!("Linear previously returned {} as “{}”. The issue is titled “{}”.",
            issue.identifier, issue.status, issue.title);
        Some((index + 1, ChatMessage {
            role: "assistant".into(), text, tool_events: vec![],
            model_label: Some("From the saved Linear receipt".into()), model: None,
            gateway: Some("linear-mcp".into()), turn_id: Some(turn.into()),
        }))
    }).collect();
    for (index, message) in readbacks.into_iter().rev() {
        chat.messages.insert(index, message);
    }
}

fn bounded_text(title: &str, limit: usize) -> String {
    let mut chars = title.chars();
    let prefix: String = chars.by_ref().take(limit).collect();
    if chars.next().is_some() {
        format!("{}…", prefix.trim_end())
    } else {
        prefix
    }
}

fn initial_title(message: &str) -> Option<String> {
    if let Ok(Some(issue)) = crate::linear_lookup::requested_issue(message) {
        return Some(format!("Linear {issue}"));
    }
    let title = crate::ask::unfenced_lines(message).flat_map(|line| line.split(". ")).find_map(|line| {
        let line = line.trim().trim_start_matches('#').trim_start();
        let mut title = line.split_whitespace().collect::<Vec<_>>().join(" ");
        for prefixes in [
            &["hey paige,", "hi paige,", "okay paige,", "paige,", "paige:"][..],
            &["please ", "could you ", "can you ", "would you ", "go ahead and "][..],
            &["please "][..],
        ] {
            let lower = title.to_ascii_lowercase();
            if let Some(prefix) = prefixes.iter().copied().find(|prefix| lower.starts_with(*prefix)) {
                title = title[prefix.len()..].trim_start().to_owned();
            }
        }
        let subject = title.trim_end_matches(['.', '?', '!']);
        (!subject.is_empty() && !crate::ask::is_greeting(subject)).then(|| subject.to_owned())
    })?;
    let mut chars = title.chars();
    let first = chars.next()?;
    let title = if title.starts_with('/') { title }
        else { format!("{}{}", first.to_uppercase(), chars.as_str()) };
    Some(bounded_text(&title, 72))
}

impl Chat {
    fn verified_target(&self) -> Result<(Option<String>, bool), String> {
        match self.project_roots.as_slice() {
            [] => Ok((None, self.no_project)),
            [root] if !self.no_project && !root.trim().is_empty() => Ok((Some(root.clone()), false)),
            _ => Err(PROJECT_CHANGED.into()),
        }
    }

    pub(crate) fn bound_at(&self, index: usize) -> bool {
        self.switched_project_boundary().or(self.project_bound_from).is_some_and(|first| first<=index)
            && !self.no_project && self.project_roots.len()==1
    }

    pub(crate) fn switched_project_boundary(&self) -> Option<usize> {
        let last = self.project_intervals.last()?;
        let limit = self.messages.len();
        let mut end = 0;
        for interval in &self.project_intervals {
            if interval.start < end || interval.end < interval.start || interval.end > limit {
                return Some(limit);
            }
            end = interval.end;
        }
        // An unused pin can be disconnected only with no intervening messages.
        // Keep subsequent project-free exchanges rather than moving the boundary.
        if self.no_project && self.project_roots.is_empty() { return Some(last.end); }
        Some(self.project_bound_from.filter(|first| *first >= end && *first <= limit).unwrap_or(limit))
    }
    // Only for encrypted review drafts. Access is still bound separately to
    // the current account, chat, selected root and verified folder identity.
    fn review_epoch(&self) -> Option<usize> {
        if let [root] = self.project_roots.as_slice()
            && let Some(interval) = self.project_intervals.iter().find(|i| &i.root == root) {
            return (!interval.legacy).then_some(interval.start);
        }
        self.project_bound_from
    }

    pub(crate) fn turn_bound_to_active_project(&self, turn: &str) -> bool {
        let [active] = self.project_roots.as_slice() else { return false };
        if self.no_project || active.is_empty() || turn.is_empty() { return false; }
        // Legacy single-root receipts retain the old output checks (some
        // records predate turn-tagged messages). Never infer across a switch.
        if self.project_intervals.is_empty() && self.project_bound_from.is_none() { return true; }
        let Some(current) = self.project_bound_from.filter(|n| *n <= self.messages.len()) else { return false };
        let mut users = self.messages.iter().enumerate().filter(|(_,m)|
            m.role == "user" && m.turn_id.as_deref() == Some(turn));
        let Some((index,_)) = users.next() else { return false };
        if users.next().is_some() { return false; }
        let mut end = 0;
        let mut same = index >= current;
        for interval in &self.project_intervals {
            if interval.start < end || interval.end < interval.start || interval.end > current {
                return false;
            }
            end = interval.end;
            if interval.start <= index && index < end { same = &interval.root == active; }
        }
        same
    }

    fn bind_project(&mut self, root: String) -> Result<(), String> {
        if root.is_empty() || self.project_roots.len() > 1 { return Err(PROJECT_CHANGED.into()); }
        if let Some(saved) = self.project_roots.first() {
            if self.no_project { return Err(PROJECT_CHANGED.into()); }
            if saved == &root { return Ok(()); }
            let end = self.messages.len();
            // A legacy pin with no known boundary cannot own earlier messages.
            let start = self.project_bound_from.unwrap_or(end);
            if start > end || self.project_intervals.last().is_some_and(|i| i.end > start) {
                return Err(PROJECT_CHANGED.into());
            }
            self.project_intervals.push(ProjectInterval {
                root: saved.clone(), start, end, legacy: self.project_bound_from.is_none(),
            });
            if !self.project_connections.contains(saved) { self.project_connections.push(saved.clone()); }
        }
        if !self.project_connections.contains(&root) { self.project_connections.push(root.clone()); }
        self.project_bound_from = Some(self.messages.len());
        self.project_roots = vec![root];
        self.no_project = false;
        Ok(())
    }

    fn check_workflow_project(&self, turn: &str) -> Result<(), String> {
        if !self.project_intervals.is_empty()
            && (!self.turn_bound_to_active_project(turn)
                || self.workflow_runs.iter().any(|run| run.turn_id == turn
                    && self.project_roots.first() != Some(&run.request.workspace_root))) {
            return Err("Switch back to the project that owns this task first.".into());
        }
        Ok(())
    }

    fn title_from_request(&mut self, text: &str) {
        if !self.automatic_title.unwrap_or(self.messages.is_empty())
            || !matches!(self.title.as_str(), "New chat" | "New team chat") {
            return;
        }
        self.automatic_title = Some(true);
        if let Some(title) = initial_title(text) {
            self.title = title;
        }
    }

    fn update_linear_title(&mut self, receipt: &AskReceipt) {
        if self.automatic_title != Some(true) || receipt.kind != "tool"
            || receipt.tool != "linear_get_issue" || receipt.gateway != "linear-mcp" || receipt.outcome != "ok" {
            return;
        }
        let Ok(details) = serde_json::from_str::<serde_json::Value>(&receipt.details) else { return };
        let Some(issue) = details.pointer("/result/identifier").and_then(serde_json::Value::as_str)
            .and_then(crate::linear_lookup::issue_identifier) else { return };
        if self.title != format!("Linear {issue}") {
            return;
        }
        if let Some(title) = details.pointer("/result/title").and_then(serde_json::Value::as_str) {
            let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
            if !title.is_empty() {
                self.title = bounded_text(&format!("{issue} · {title}"), 72);
            }
        }
    }

    fn latest_project_memory(&self, root: &str) -> Option<ProjectMemoryEntry> {
        let from_research = |e: &ExecutionEvent| matches!(e.tool.as_str(),
            crate::workbench_plan::RESEARCH | crate::web_search::READ_TOOL
                | crate::web_search::SEARCH_TOOL | "web_search");
        // A title may have been generated from the first prompt even when a
        // later, unrelated command is the most recent verified step.
        let hide_title = self.execution.iter().any(from_research);
        let first = self.switched_project_boundary().or(self.project_bound_from).unwrap_or(0);
        let mut entries = self.messages.iter().skip(first)
            .rev().filter(|message| message.role == "user").filter_map(|user| {
            let turn = user.turn_id.as_deref()?;
            let events = self.execution.iter().filter(|event| event.turn_id.as_deref() == Some(turn));
            let research = events.clone().any(from_research);
            // Neither pasted source quotes nor generated excerpts should
            // reappear as implicit instructions in another conversation.
            let request = if research { "Review saved research sources".to_owned() }
                else { memory_excerpt(&user.text, 420)? };
            // Old saved conversations do not say which messages preceded the
            // pin. Include only turns with durable evidence of this project.
            if self.project_bound_from.is_none()
                && !self.workflow_runs.iter().any(|run| run.turn_id == turn && run.request.workspace_root == root)
                && !events.clone().any(|event| event.kind == "tool" && event.tool == "run_command"
                    && serde_json::from_str::<serde_json::Value>(&event.details).ok().is_some_and(|details|
                        details["exit_code"].as_i64().is_some() && details["cwd"].as_str() == Some(root))) {
                return None;
            }
            let completed = events.clone().any(|event| event.tool == "final_answer" && event.outcome == "complete"
                && matches!(event.kind.as_str(), "model_turn" | "workflow"));
            let mut verified_steps: Vec<_> = events.rev().filter_map(memory_step).take(4).collect();
            if !completed && verified_steps.is_empty() {
                return None;
            }
            verified_steps.reverse();
            let reported_result = if completed && !research {
                self.messages.iter().rev().find(|message|
                    message.role == "assistant" && message.turn_id.as_deref() == Some(turn)
                ).and_then(|message| memory_excerpt(&message.text, 620))
            } else {
                None
            };
            Some(ProjectMemoryEntry {
                chat_id: self.id.clone(), title: if hide_title { "Project research".into() }
                    else if !self.project_intervals.is_empty() { "Project conversation".into() }
                    else { bounded_text(&self.title, 72) }, turn_id: turn.to_owned(),
                request, reported_result, verified_steps,
            })
        });
        let latest = entries.next()?;
        if !latest.verified_steps.is_empty() {
            return Some(latest);
        }
        // A later acknowledgment should not displace the work it followed.
        entries.find(|entry| !entry.verified_steps.is_empty()).or(Some(latest))
    }
}

fn memory_step(event: &ExecutionEvent) -> Option<String> {
    let label = match (event.kind.as_str(), event.tool.as_str(), event.outcome.as_str()) {
        ("plan", crate::workbench_plan::RESEARCH, "ok") => {
            let details = serde_json::from_str(&event.details).ok()?;
            return crate::workbench_plan::source_memory(&details);
        }
        ("plan", "submit_workbench_plan", "ok") => "Workbench plan saved",
        ("tool", "write_file", "committed_verified" | "target_verified") => "File change verified by readback",
        ("tool", "run_command", "ok" | "error") => {
            let details: serde_json::Value = serde_json::from_str(&event.details).ok()?;
            if details["cancelled"] == true { "Command stopped before completion" }
            else if details["timed_out"] == true { "Command timed out" }
            else if details["output_complete"] == false || details["output_redacted"] == true {
                "Command output was incomplete. Recheck evidence before relying on it."
            }
            else if details["exit_code"].as_i64()? == 0 { "Command exited successfully" }
            else { "Command exited with an error" }
        }
        _ => return None,
    };
    Some(label.to_owned())
}

fn memory_excerpt(text: &str, limit: usize) -> Option<String> {
    if crate::ask::is_greeting(text) || text.trim().starts_with('/') { return None; }
    let mut prose = String::new();
    for line in crate::ask::unfenced_lines(text).map(str::trim) {
        // File bodies, command output and connector payloads stay in receipts.
        if line.is_empty() || line.starts_with(['>', '{', '[']) { continue; }
        if !prose.is_empty() { prose.push(' '); }
        prose.extend(line.chars().take(limit + 1));
        if prose.chars().count() > limit { break; }
    }
    (!prose.is_empty()).then(|| bounded_text(&prose, limit))
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[derive(Serialize)]
pub struct ChatListResult {
    pub chats: Vec<Chat>,
    pub active_id: Option<String>,
}

#[tauri::command]
pub(crate) fn chat_read_image(chat_id: String, turn_id: String) -> Result<tauri::ipc::Response, String> {
    let image = ChatsStore::image_receipt(&chat_id, &turn_id)?;
    let bytes = crate::visual_qa::saved_png(&chat_id, &turn_id, &image.sha256)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command(async)]
pub fn chat_list() -> Result<ChatListResult, String> {
    ChatsStore::access(false, |store| Ok(ChatListResult {
        chats: store.list_sorted(),
        active_id: store.active_id.clone(),
    }))
}

#[tauri::command(async)]
pub fn chat_search(query: String) -> Result<Vec<Chat>, String> {
    ChatsStore::access(false, |store| Ok(store.search(&query)))
}

#[tauri::command]
pub fn chat_new(app: AppHandle, no_project: Option<bool>) -> Result<Chat, String> {
    let _turn = ChatsStore::lock_turn()?;
    let no_project = no_project.unwrap_or(false);
    if no_project {
        broker::suspend_session_project(app.state::<Mutex<BrokerState>>())?;
    }
    ChatsStore::access(true, |store| {
        let id = store.new_chat(vec![], now_ms()).id;
        let chat = store.find_mut(&id).ok_or("Conversation was not found.")?;
        chat.no_project = no_project;
        Ok(chat.clone())
    })
}

#[tauri::command(async)]
pub fn chat_select(app: AppHandle, id: Option<String>) -> Result<(), String> {
    // A view may still change during a running turn. Restore the workspace only
    // while the turn lock is held and inside the same chat-store transaction.
    let turn = ChatsStore::lock_turn().ok();
    ChatsStore::access(id.is_some(), |store| {
        // Includes startup (no explicit id). Validate before either the active id
        // or a parked grant can be changed, even during read-only navigation.
        store.select_checked(id)?;
        if turn.is_some() {
            if let Some(chat) = store.active_id.as_deref().and_then(|id| store.find(id))
                .filter(|chat| !chat.archived) {
                let broker_state = app.state::<Mutex<BrokerState>>();
                if let [root] = chat.project_roots.as_slice() {
                    let restored = broker::select_session_project(&app, broker_state, root, false)?;
                    // Re-register the pinned git root as a session-scoped
                    // workflow folder so read-only Git tools work on it after a
                    // restart — but only when the broker actually authorized
                    // the folder for this session. Mutating Git commands keep
                    // the stricter owner-granted boundary; this entry is never
                    // persisted and never un-revokes a revoked grant.
                    if restored && let Some(canon) = std::fs::canonicalize(root).ok().filter(|p| p.is_dir()) {
                        crate::project::register_open_folder(&app, &canon, root);
                    }
                } else if chat.no_project {
                    broker::suspend_session_project(broker_state)?;
                }
            }
        }
        Ok(())
    })
}

const PROJECT_CHANGED: &str = "This conversation or project changed. Open it again and review the folder.";
const ATTACH_SETTLING: &str = "The project changed before this request finished. Review the selected project and start a new request.";
const KEEP_WORK: &str = "This chat has project work. Keep it connected and start a separate chat without a project.";

// A folder picked by mistake is reversible. Project tools, paused tasks,
// reviews, checkpointed or completed workflows must retain their binding.
fn detachable(chat: &Chat, expected: &str, has_checkpoint: bool) -> Result<(), String> {
    if expected.is_empty() || chat.archived || chat.no_project
        || !matches!(chat.project_roots.as_slice(), [root] if root == expected) {
        return Err(PROJECT_CHANGED.into());
    }
    if chat.project_bound_from != Some(chat.messages.len())
        || has_checkpoint || chat.resume.is_some() || !chat.workflow_runs.is_empty()
        || chat.team.is_some() || !chat.specialists.is_empty()
        || chat.messages.iter().any(|m| !m.tool_events.is_empty())
        || chat.execution.iter().any(|e| !matches!((e.kind.as_str(), e.tool.as_str()),
            ("model_turn", "select_model" | "model_round" | "final_answer" | "turn_ended" | "model_recovery")
            | ("conversation", "final_answer"))) {
        return Err(KEEP_WORK.into());
    }
    Ok(())
}

impl ChatsStore {
    /// Advance only the HEAD of the workflow that just committed on its bound
    /// root. Missing run (auto-attached turn) is a no-op; any mismatch fails closed.
    pub(crate) fn refresh_workflow_binding(
        id: &str, turn_id: &str, root: &str, old_head: &str,
        new_identity: &crate::project::WorktreeIdentity,
    ) -> Result<(), String> {
        Self::access(true, |store| {
            let chat = store.find_mut(id).ok_or("Conversation was not found.")?;
            let Some(run) = chat.workflow_runs.iter_mut().find(|run| run.turn_id == turn_id) else {
                return Ok(());
            };
            if chat.archived || run.request.workspace_root != root {
                return Err("The workflow conversation changed before the commit could be recorded.".into());
            }
            let bound = run.request.worktree.as_mut()
                .ok_or("The saved workflow has no worktree binding.")?;
            if bound.head() != old_head || !bound.same_worktree(new_identity) {
                return Err("The saved workflow binding changed before the commit could be recorded.".into());
            }
            *bound = new_identity.clone();
            Ok(())
        })
    }

    fn detach_project(&mut self, id: &str, root: &str) -> Result<Chat,String> {
        let chat = self.output_chat(id)?;
        detachable(chat, root, self.checkpoints.contains_key(id))?;
        let chat = self.find_mut(id).ok_or(PROJECT_CHANGED)?;
        chat.project_roots.clear();
        chat.project_connections.retain(|path| path != root);
        chat.project_bound_from = None;
        chat.no_project = true;
        chat.updated_at = now_ms();
        Ok(chat.clone())
    }
}

fn confirm_project_binding(
    id: &str, root: &str, detach: bool, confirm: impl FnOnce(&str,&str) -> bool,
) -> Result<(), String> {
    if id.is_empty() || root.is_empty() || [id, root].iter().any(|s| s.chars().any(|c|
        c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))) {
        return Err(PROJECT_CHANGED.into());
    }
    let (title, action, note) = if detach {
        ("Ask PAIGE · No project", "Disconnect this folder from the open conversation?",
         "Messages, files, folder permissions and other conversations will stay intact.")
    } else {
        ("Ask PAIGE · Connect project", "Connect this folder to the open conversation?",
         "Future requests in this conversation can use this project's authorized files. Choosing No keeps the conversation separate.")
    };
    let message = format!("{action}\n\n{root}\n\nConversation: {id}\n\n{note}");
    if !confirm(&message,title) {
        return Err("Project selection cancelled. The conversation is unchanged.".into());
    }
    Ok(())
}

#[derive(Clone, Copy)]
struct AttachCall<'a> { turn: &'a str, call: &'a str, write: bool, cancel: &'a AtomicBool }

fn check_attach_cancelled(call: Option<AttachCall<'_>>) -> Result<(),String> {
    if call.is_some_and(|request| request.cancel.load(Ordering::Acquire)) {
        return Err("cancelled".into());
    }
    Ok(())
}

fn expected_project(chat: &Chat, expected: Option<&str>, target: &str) -> Result<bool,String> {
    if target.is_empty() || chat.archived { return Err(PROJECT_CHANGED.into()); }
    match chat.project_roots.as_slice() {
        [] if expected.is_none() => Ok(false),
        [old] if !old.is_empty() && !chat.no_project
            && (expected == Some(old.as_str()) || (old == target && expected.is_none())) => Ok(old == target),
        _ => Err(PROJECT_CHANGED.into()),
    }
}

// A native attach call may finish its own exact, final pending request. A
// renderer cannot supply this exception or use it to redirect paused work.
fn matching_attach(saved: &Checkpoint, request: AttachCall<'_>, current: Option<&str>) -> bool {
    saved.turn_id == request.turn && saved.root.as_deref() == current
        && matches!(saved.pending.as_slice(), [id] if id == request.call)
        && saved.in_flight.as_ref().is_some_and(|f|
            f.tool == "attach_project" && f.id == request.call && f.edit.is_none() && f.relative_path.is_none()
            && !f.approved && !f.apply_started && f.effect.is_none())
        && saved.verified_edits.is_empty() && saved.verified_effects.is_empty()
        && saved.blocked.is_none() && saved.specialist.is_none()
        // Pinned Build creates a default plan before any tools run. Only
        // that pristine placeholder may settle with the attachment.
        && saved.workbench_plan.as_ref().is_none_or(|plan| plan == &crate::workbench_plan::PlanState::default())
        && !saved.waiting_for_workspace && saved.engineering_state.is_none() && saved.restart_test.is_none()
}

fn check_chat_binding(
    store: &ChatsStore, id: &str, expected: Option<&str>, root: &str, call: Option<AttachCall<'_>>,
) -> Result<(u64,u64,usize,usize,bool),String> {
    check_attach_cancelled(call)?;
    let chat = store.output_chat(id)?;
    let same = expected_project(chat,expected,root)?;
    if chat.resume.is_some() || store.chats.iter().filter(|c| c.id == id).count() != 1 {
        return Err(PROJECT_CHANGED.into());
    }
    if let Some(req) = call {
        if req.turn.trim().is_empty() || req.call.trim().is_empty()
            || chat.recorded_turn_ids.iter().any(|id| id == req.turn)
            || chat.workflow_runs.iter().any(|run| run.turn_id == req.turn)
            || !chat.messages.last().is_some_and(|m| m.role == "user" && m.turn_id.as_deref() == Some(req.turn))
            || !chat.execution.last().is_some_and(|e|
                e.turn_id.as_deref() == Some(req.turn) && e.kind == "tool_start" && e.actor == "agent"
                && e.tool == "attach_project" && e.outcome == "started"
                && serde_json::from_str::<serde_json::Value>(&e.details).is_ok_and(|v| v["call_id"] == req.call)) {
            return Err(PROJECT_CHANGED.into());
        }
    }
    if let Some(saved) = store.checkpoints.get(id) {
        let allowed = match call {
            Some(req) => matching_attach(saved,req,chat.project_roots.first().map(String::as_str)),
            None => match saved.root.as_deref() {
                Some(workspace) => workspace == root && (chat.project_roots.is_empty() || same),
                None => chat.project_roots.is_empty() && saved.needs_workspace(),
            },
        };
        if !allowed { return Err("Resume or end the paused task in its original project first.".into()); }
    }
    if chat.execution.iter().rev().find(|e| e.kind == "approval").is_some_and(|e|
        matches!(e.outcome.as_str(), "awaiting_review" | "awaiting_confirmation" | "applying" | "confirmed")
        && !e.turn_id.as_ref().is_some_and(|turn| chat.recorded_turn_ids.contains(turn))) {
        return Err("Resolve the pending approval before changing projects.".into());
    }
    Ok((chat.created_at,chat.updated_at,chat.messages.len(),chat.execution.len(),same))
}

fn confirm_target(
    id: &str, old: Option<&str>, root: &str, read_only: bool,
    confirm: impl FnOnce(&str,&str) -> bool,
) -> Result<(),String> {
    if old.is_none() && !read_only { return confirm_project_binding(id,root,false,confirm); }
    if [id,old.unwrap_or("No project"),root].iter().any(|s| s.is_empty() || s.chars().any(|c|
        c.is_control() || matches!(c,'\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))) {
        return Err(PROJECT_CHANGED.into());
    }
    let before = old.unwrap_or("No project");
    let permission = if read_only {
        "Allow reading this project for this session. Existing permissions are unchanged."
    } else {
        "Future requests use the selected folder's existing permissions. File changes still require approval."
    };
    let message = format!("Change the active project for this conversation?\n\nConversation: {id}\nFrom: {before}\nTo: {root}\n\n{permission}\nPrevious messages and files stay intact.");
    if !confirm(&message,"Ask PAIGE · Change project") {
        return Err("Project selection cancelled. The conversation is unchanged.".into());
    }
    Ok(())
}

#[tauri::command(async)]
pub fn chat_pin_workspace(
    app:AppHandle, window:tauri::WebviewWindow, id:Option<String>, root:String,
    detach:Option<bool>, open_folder:Option<bool>, expected_root:Option<String>,
) -> Result<Chat,String> {
    pin_workspace_controlled(app, window, id, root, detach, open_folder, expected_root, None)
}

// A model-requested binding in a Go turn must recheck its round authority
// before the project association is written.
#[allow(dead_code)]
pub(crate) fn chat_pin_workspace_for_turn(
    app: AppHandle, window: tauri::WebviewWindow, id: Option<String>, root: String,
    detach: Option<bool>, open_folder: Option<bool>,
    authorize_effect: &dyn Fn() -> Result<(), String>,
) -> Result<Chat, String> {
    pin_workspace_controlled(app, window, id, root, detach, open_folder, None, Some(authorize_effect))
}

fn pin_workspace_controlled(
    app: AppHandle, window: tauri::WebviewWindow, id: Option<String>, root: String,
    detach: Option<bool>, open_folder: Option<bool>, expected_root: Option<String>,
    authorize_effect: Option<&dyn Fn() -> Result<(), String>>,
) -> Result<Chat,String> {
    let _turn=ChatsStore::lock_turn()?;
    let state=app.state::<Mutex<BrokerState>>();
    let open=open_folder.unwrap_or(false);
    if detach.unwrap_or(false) {
        let id=id.as_deref().filter(|_| !open && expected_root.as_deref()==Some(root.as_str())).ok_or(PROJECT_CHANGED)?;
        ChatsStore::access(false, |store| {
            detachable(store.output_chat(id)?, &root,store.checkpoints.contains_key(id))
        })?;
        let previous=broker::preflight_chat_binding(state.inner())?;
        confirm_project_binding(id,&root,true,broker::native_confirm)?;
        if let Some(authorize) = authorize_effect { authorize()?; }
        return ChatsStore::locked(|store,file| {
            broker::park_chat_binding(state.inner(),&root,previous.as_ref(),|| {
                let detached = store.detach_project(id,&root)?;
                store.save(file)?;
                Ok(detached)
            })
        });
    }
    bind_target(&app,&window,id.as_deref(),&root,expected_root.as_deref(),open,None,authorize_effect)
}

pub(crate) fn attach_for_turn(
    app: AppHandle, window: tauri::WebviewWindow, id: &str, root: String,
    expected_root: Option<String>, turn_id: &str, call_id: &str, write: bool, cancel: &AtomicBool,
    authorize_effect: &dyn Fn() -> Result<(), String>,
) -> Result<Chat,String> {
    let _turn = ChatsStore::lock_turn()?;
    bind_target(&app,&window,Some(id),&root,expected_root.as_deref(),true,
        Some(AttachCall { turn:turn_id, call:call_id, write, cancel }), Some(authorize_effect))
}

fn bind_target(
    app: &AppHandle, window: &tauri::WebviewWindow, id: Option<&str>, root: &str,
    expected: Option<&str>, open: bool, call: Option<AttachCall<'_>>,
    authorize_effect: Option<&dyn Fn() -> Result<(), String>>,
) -> Result<Chat,String> {
    check_attach_cancelled(call)?;
    let state = app.state::<Mutex<BrokerState>>();
    let (canonical,path,folder) = crate::project::chat_folder(root)?;
    let read_only = call.is_some_and(|req| !req.write);
    let checked = broker::prepare_chat_binding(state.inner(),&canonical,&folder,call.is_some_and(|req| req.write))?;
    let Some(id) = id else {
        // A draft is created on first send only, against its exact, already
        // authorized target. A bookmark or parked grant cannot start a chat.
        if open || expected.is_some() || path != root || !checked.active() {
            return Err("Authorize the project before pinning it to this chat.".into());
        }
        return ChatsStore::locked(|store,file| {
            let chat = store.new_chat(vec![path],now_ms());
            broker::activate_chat_binding(state.inner(),checked,canonical,folder,None,false,||store.save(file))?;
            Ok(chat)
        });
    };
    let check = |store: &mut ChatsStore| check_chat_binding(store,id,expected,&path,call);
    let before = ChatsStore::access(false,check)?;
    if !open && checked.needs_access() { return Err("Authorize this project first.".into()); }
    // A picker-initiated fresh connection shows both decisions in one
    // native dialog. Model-initiated actions retain their separate approvals.
    let combined = call.is_none() && open && checked.needs_access();
    if !combined && (!before.4 || !checked.active()) {
        check_attach_cancelled(call)?;
        confirm_target(id,expected,&path,read_only,broker::native_confirm)?;
    }
    let remember = if checked.needs_access() {
        check_attach_cancelled(call)?;
        // A model's read request never creates a durable write-capable grant.
        Some(if read_only { false } else { crate::project::chat_folder_access(window,&path,combined.then_some((id,expected)))? })
    } else { None };
    let chat = ChatsStore::locked(|store,file| {
        if check(store)? != before { return Err(PROJECT_CHANGED.into()); }
        let chat = store.find_mut(id).ok_or(PROJECT_CHANGED)?;
        if let Some(authorize) = authorize_effect { authorize()?; }
        chat.bind_project(path.clone())?;
        if !before.4 { chat.updated_at = now_ms(); }
        let result = chat.clone();
        // An interrupted switch cannot resume its old tool queue under a
        // different grant. Normal terminal publication removes this checkpoint.
        if call.is_some() && !before.4 && let Some(saved) = store.checkpoints.get_mut(id) {
            saved.blocked = Some(ATTACH_SETTLING.into());
        }
        broker::activate_chat_binding(state.inner(),checked,canonical.clone(),folder,remember,read_only,
            || {
                check_attach_cancelled(call)?;
                if before.4 { Ok(()) } else { store.save(file) }
            })?;
        Ok(result)
    })?;
    crate::project::register_open_folder(app,&canonical,&path);
    Ok(chat)
}

#[tauri::command]
pub fn chat_rename(id: String, title: String) -> Result<Chat, String> {
    ChatsStore::access(true, |s| {
        s.rename(&id, &title, now_ms())?;
        Ok(s.find(&id).cloned().ok_or_else(|| format!("chat not found: {id}"))?)
    })
}

#[tauri::command]
pub fn chat_archive(id: String, archived: bool) -> Result<Chat, String> {
    ChatsStore::access(true, |s| {
        s.set_archived(&id, archived, now_ms())?;
        Ok(s.find(&id).cloned().ok_or_else(|| format!("chat not found: {id}"))?)
    })
}

#[tauri::command]
pub fn chat_delete(id: String) -> Result<(), String> {
    let _turn_guard = ChatsStore::lock_turn()?;
    ChatsStore::access(true, |s| s.delete(&id))?;
    crate::visual_qa::delete_chat_captures(&id)
        .map_err(|error| format!("The chat was deleted. {error}"))
}

#[tauri::command(async)]
pub fn chat_export(id: String) -> Result<String, String> {
    ChatsStore::access(false, |store| {
        let chat = store.find(&id).ok_or("Conversation was not found.")?;
        serde_json::to_string_pretty(chat).map_err(|e| e.to_string())
    })
}

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    #[test]
    fn project_append_rechecks_the_active_conversation_under_the_lock() {
        let _scope = crate::secrets::scope_test_config_dir("history28_switch");
        let first = super::ChatsStore::access(true, |s| Ok(s.new_chat(vec!["work".into()], 1).id)).unwrap();
        let second = super::ChatsStore::access(true, |s| Ok(s.new_chat(vec!["work".into()], 2).id)).unwrap();
        let send = |id: &str, root: &str| super::ChatsStore::begin_checked_turn(
            Some(id), "follow", "hello".into(), false, None, Some(root));
        assert!(send(&first, "work").is_err());
        assert!(send(&second, "wrong").is_err());
        super::ChatsStore::access(false, |s| {
            assert_eq!(s.active_id.as_ref(), Some(&second));
            assert!(s.chats.iter().all(|chat| chat.messages.is_empty()));
            Ok(())
        }).unwrap();
        super::ChatsStore::add_specialist(&second, crate::team::Member {
            name:"Analyst".into(),slug:"analyst".into(),description:None
        }).unwrap();
        assert!(send(&second, "wrong").is_err());
        assert_eq!(send(&second, "work").unwrap().0, second);
    }

    /// RC22c F-1 red fixture: a model-dispatched tool (attach_project → chat pin /
    /// broker grant) runs INSIDE the active turn while the guard taken by `ask_send`
    /// is still held on the turn's own thread. Re-acquisition by that same turn must
    /// succeed, or the remedy deadlocks by construction. Live receipt: "Could not
    /// acquire the active turn lock: lock acquisition failed because the operation
    /// would block" (chat-139, turn-18f6257fc39c7e40-138312-1, 2026-12-30T21:44:23.885Z).
    #[test]
    fn active_turn_lock_is_reentrant_for_tools_inside_the_holding_turn() {
        let _scope = crate::secrets::scope_test_config_dir("turnlock_reentry");
        let held = super::ChatsStore::lock_turn().expect("first acquisition");
        let again = super::ChatsStore::lock_turn();
        assert!(again.is_ok(),
            "in-turn tool could not re-acquire the turn lock its own turn already holds: {}",
            again.unwrap_err());
        drop(again);
        drop(held);
    }

    #[test]
    fn conversation_locks_allow_different_chats_and_keep_same_chat_reentrant() {
        let _scope = crate::secrets::scope_test_config_dir("concurrent_turns");
        let global = super::ChatsStore::lock_turn().expect("brief store guard");
        let a = super::ChatsStore::lock_conversation_turn("test-concurrent-chat-a").expect("first chat lock");
        let b = super::ChatsStore::lock_conversation_turn("test-concurrent-chat-b").expect("second chat lock must overlap");
        let a_again = super::ChatsStore::lock_conversation_turn("test-concurrent-chat-a").expect("same-thread tool re-entry");
        drop(a_again);
        drop(b);
        drop(a);
        let again = super::ChatsStore::lock_conversation_turn("test-concurrent-chat-a").expect("released lock reacquires");
        drop(again);
        drop(global);
    }

    use super::*;

    #[test]
    fn titles_use_the_task_and_truncate_unicode_safely() {
        assert_eq!(initial_title("Hey PAIGE, could you fix the Git preview?\nMore detail").as_deref(), Some("Fix the Git preview"));
        assert_eq!(initial_title("Hi PAIGE"), None);
        assert_eq!(initial_title("/linear ant-174").as_deref(), Some("Linear ANT-174"));
        assert_eq!(initial_title(&"日".repeat(80)).unwrap().chars().count(), 73);
    }

    #[test]
    fn verified_issue_title_never_overwrites_a_manual_title() {
        let mut store = fresh_store();
        let id = store.active_id.clone().unwrap();
        let receipt = AskReceipt { attempt: None,
            timestamp: 1, turn_id: "linear-turn".into(), kind: "tool".into(),
            tool: "linear_get_issue".into(), gateway: "linear-mcp".into(),
            model: String::new(), summary: "Linear returned ANT-174".into(), outcome: "ok".into(),
            details: r#"{"result":{"identifier":"ANT-174","title":"Git diff previews"}}"#.into(),
            actor: "agent".into(),
        };
        let chat = store.find_mut(&id).unwrap();
        chat.title_from_request("/linear ANT-174");
        chat.update_linear_title(&receipt);
        assert_eq!(chat.title, "ANT-174 · Git diff previews");
        store.rename(&id, "Linear ANT-174", 3100).unwrap();
        let chat = store.find_mut(&id).unwrap();
        chat.update_linear_title(&receipt);
        assert_eq!(chat.title, "Linear ANT-174");
        store.rename(&id, "New chat", 3200).unwrap();
        let chat = store.find_mut(&id).unwrap();
        chat.title_from_request("Change the default");
        assert_eq!(chat.title, "New chat");
    }

    fn fresh_store() -> ChatsStore {
        let mut s = ChatsStore { chats: Vec::new(), active_id: None, next_id: 1, checkpoints: HashMap::new(), review_drafts: HashMap::new() };
        let a = s.new_chat(vec!["C:\\repo".into()], 1_000);
        let b = s.new_chat(vec![], 2_000);
        assert_eq!(a.id != b.id, true);
        assert_eq!(s.active_id.as_deref(), Some(b.id.as_str()));
        s
    }

    #[test]
    fn receipt_producer_attempt_is_persisted_without_inferring_for_legacy_rows() {
        let mut store = fresh_store();
        let id = store.active_id.clone().unwrap();
        let receipt = |attempt: Option<&str>, turn: &str, timestamp: u64| AskReceipt {
            timestamp, turn_id: turn.into(), kind: "model_turn".into(),
            tool: "model_round".into(), gateway: "fixture".into(), model: "fixture".into(),
            summary: String::new(), outcome: "answered".into(), details: "{}".into(),
            actor: "agent".into(), attempt: attempt.map(str::to_string),
        };
        ChatsStore::record_locked(&mut store, &id, &receipt(Some("attempt-one"), "turn-a", 1), None, None).unwrap();
        ChatsStore::record_locked(&mut store, &id, &receipt(Some("attempt-two"), "turn-a", 2), None, None).unwrap();
        let attempts: Vec<_> = store.find(&id).unwrap().execution.iter()
            .map(|event| event.attempt.as_deref().map(str::to_string)).collect();
        assert_eq!(attempts, vec![Some("attempt-one".into()), Some("attempt-two".into())]);
        let stamped = serde_json::to_string(&store.find(&id).unwrap().execution[0]).unwrap();
        assert!(stamped.contains("\"attempt\":\"attempt-one\""));

        // A legacy row and receipt carry no producer attempt and none is inferred.
        ChatsStore::record_locked(&mut store, &id, &receipt(None, "turn-legacy", 3), None, None).unwrap();
        let legacy = store.find(&id).unwrap().execution.last().unwrap().clone();
        assert_eq!(legacy.attempt, None);
        let serialized = serde_json::to_string(&legacy).unwrap();
        assert!(!serialized.contains("\"attempt\""));
        let old: ExecutionEvent = serde_json::from_str(
            r#"{"timestamp":1,"kind":"model_turn","tool":"final_answer","gateway":"g","model":"m","summary":"s","outcome":"complete","details":"{}","actor":"agent","turn_id":"t"}"#,
        ).unwrap();
        assert_eq!(old.attempt, None);
        let reopened: ExecutionEvent = serde_json::from_str(&stamped).unwrap();
        assert_eq!(reopened.attempt.as_deref(), Some("attempt-one"));
    }


    #[test]
    fn invalid_selection_does_not_activate_or_restore_any_folder() {
        let mut s = fresh_store();
        let active = s.active_id.clone();
        let id = s.chats.iter().find(|c| !c.project_roots.is_empty()).unwrap().id.clone();
        s.find_mut(&id).unwrap().project_roots.push("second".into());
        assert!(s.select_checked(Some(id.clone())).is_err());
        assert_eq!(s.active_id,active);
        s.active_id=Some(id.clone());
        assert!(s.select_checked(None).is_err());
        let c = s.find_mut(&id).unwrap();
        c.project_roots.pop();
        c.no_project=true;
        assert!(s.select_checked(None).is_err());
        s.find_mut(&id).unwrap().no_project=false;
        assert!(s.select_checked(None).is_ok());
        s.chats.push(s.find(&id).unwrap().clone());
        assert!(s.select_checked(None).is_err());
    }

    #[test]
    fn upgrade_legacy_chat_and_reopen_with_two_projects() {
        let dir = std::env::temp_dir().join(format!("paige-switch-v1-{}-{}", std::process::id(), now_ms()));
        fs::create_dir(&dir).unwrap();
        let file = dir.join("chats.json");
        let mut source = fresh_store();
        source.review_drafts.insert("fixture".into(),"opaque-draft".into());
        source.save(&file).unwrap();
        let mut old: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        for row in old["chats"].as_array_mut().unwrap() {
            row.as_object_mut().unwrap().remove("project_connections");
        }
        fs::write(&file,serde_json::to_vec(&old).unwrap()).unwrap();
        let mut migrated = ChatsStore::load(&file).unwrap();
        let chat = migrated.chats.iter_mut().find(|c| !c.project_roots.is_empty()).unwrap();
        let first = chat.project_roots[0].clone();
        let id = chat.id.clone();
        assert_eq!(chat.project_connections, [first.clone()]);
        chat.bind_project("B".into()).unwrap();
        migrated.save(&file).unwrap();
        let after = ChatsStore::load(&file).unwrap();
        assert_eq!(after.review_drafts, source.review_drafts);
        assert_eq!(after.active_id, source.active_id);
        let mut reopened = after.find(&id).unwrap().clone();
        assert_eq!(reopened.project_connections,[first.clone(), "B".to_owned()]);
        assert_eq!(reopened.verified_target().unwrap(),(Some("B".into()),false));
        reopened.no_project = true;
        assert!(reopened.verified_target().is_err());
        reopened.no_project = false;
        reopened.project_roots.push(first);
        assert!(reopened.verified_target().is_err());
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn project_history_round_trips_without_crossing_message_partitions() {
        let mut store = fresh_store();
        let id = store.active_id.clone().unwrap();
        let chat = store.find_mut(&id).unwrap();
        for (target,turn) in [("A","before"),("B","middle"),("A","after")] {
            chat.bind_project(target.into()).unwrap();
            for role in ["user","assistant"] {
                chat.messages.push(serde_json::from_value(serde_json::json!({
                    "turn_id": turn, "role": role, "text": turn
                })).unwrap());
            }
        }
        let reloaded: Chat = serde_json::from_slice(&serde_json::to_vec(chat).unwrap()).unwrap();
        assert_eq!(reloaded.project_connections, ["A","B"]);
        assert_eq!(reloaded.project_roots, ["A"]);
        assert_eq!(reloaded.messages, chat.messages);
        assert_eq!(reloaded.switched_project_boundary(),Some(4));
        assert_eq!(reloaded.review_epoch(),Some(0));
        assert!(reloaded.turn_bound_to_active_project("before"));
        assert!(!reloaded.turn_bound_to_active_project("middle"));
        assert!(reloaded.turn_bound_to_active_project("after"));
        assert!(!reloaded.bound_at(0));
        assert!(reloaded.bound_at(4));
    }

    #[test]
    fn model_switch_requires_the_saved_user_turn_and_native_call() {
        let mut store = fresh_store();
        let id = store.active_id.clone().unwrap();
        let chat = store.find_mut(&id).unwrap();
        chat.bind_project("A".into()).unwrap();
        chat.messages.push(serde_json::from_value(serde_json::json!({
            "turn_id":"one","role":"user","text":"Connect B"
        })).unwrap());
        chat.execution.push(serde_json::from_value(serde_json::json!({
            "timestamp":1,"turn_id":"one","kind":"tool_start","tool":"attach_project",
            "gateway":"sovereign","model":"fixture","summary":"Tool request recorded",
            "outcome":"started","actor":"agent","details":"{\"call_id\":\"fixture\"}"
        })).unwrap());
        let cancel = AtomicBool::new(false);
        let call = AttachCall { turn:"one", call:"fixture", write:false, cancel:&cancel };
        let valid = |store:&ChatsStore| check_chat_binding(store,&id,Some("A"),"B",Some(call)).is_ok();
        assert!(valid(&store));
        cancel.store(true,Ordering::Release);
        assert!(!valid(&store));
        cancel.store(false,Ordering::Release);
        assert!(check_chat_binding(&store,&id,Some("A"),"B",Some(AttachCall { call:"other", ..call })).is_err());
        let mut saved = Checkpoint::new("one", crate::gateway::ModelCandidate {
            id:"auto/best-free".into(),gateway:"magnitude".into(),coding_tier:4,tools:true,
            context_bytes:128_000,reasoning_supported:false,reasoning_levels:Vec::new(),vision_supported:false,
        },Some("A".into()),vec![]);
        saved.pending.push("fixture".into());
        saved.workbench_plan = Some(Default::default());
        saved.in_flight = Some(crate::continuation::InFlight {
            id:"fixture".into(), tool:"attach_project".into(), relative_path:None,
            edit:None, approved:false, apply_started:false, effect:None,
        });
        store.checkpoints.insert(id.clone(), saved);
        assert!(valid(&store));
        store.checkpoints.get_mut(&id).unwrap().workbench_plan.as_mut().unwrap()
            .record_read("A",&serde_json::json!({"path":"file.txt","sha256":"a".repeat(64)}));
        assert!(!valid(&store));
        store.checkpoints.remove(&id);
        store.find_mut(&id).unwrap().execution[0].actor = "@other".into();
        assert!(!valid(&store));
        store.find_mut(&id).unwrap().execution[0].actor = "agent".into();
        store.find_mut(&id).unwrap().recorded_turn_ids.push("one".into());
        assert!(!valid(&store));
        store.active_id = None;
        assert!(check_chat_binding(&store,&id,Some("A"),"B",None).is_err());
    }

    #[test]
    fn detach_only_active_expected_project_and_preserve_every_message() {
        let mut store=fresh_store();
        let other=store.chats[1].clone();
        let id=store.active_id.clone().unwrap();
        let root=r"C:\work";
        let chat=store.find_mut(&id).unwrap();
        chat.messages.push(serde_json::from_value(serde_json::json!({
            "role":"assistant","turn_id":"saved","text":"Keep my 480 minute brief."
        })).unwrap());
        chat.recorded_turn_ids.push("saved".into());
        chat.bind_project(root.into()).unwrap();
        let before=chat.clone();
        assert!(store.detach_project(&other.id,r"C:\repo").is_err());
        assert!(store.detach_project(&id,r"C:\wrong").is_err());
        assert_eq!(store.find(&id).unwrap().project_roots,before.project_roots);
        let detached=store.detach_project(&id,root).unwrap();
        assert_eq!(detached.id,id);
        assert_eq!(detached.recorded_turn_ids,before.recorded_turn_ids);
        assert_eq!(detached.messages,before.messages);
        assert_eq!(detached.execution,before.execution);
        assert!(detached.project_roots.is_empty() && detached.no_project && detached.project_bound_from.is_none());
        assert_eq!(serde_json::to_value(&other).unwrap(),serde_json::to_value(store.find(&other.id).unwrap()).unwrap());
        assert!(store.detach_project(&id,root).is_err());
        let reloaded: Chat=serde_json::from_slice(&serde_json::to_vec(&detached).unwrap()).unwrap();
        assert_eq!(reloaded.messages,before.messages);
        assert!(reloaded.no_project && reloaded.project_roots.is_empty());
    }

    #[test]
    fn reject_detach_of_saved_work_and_project_activity() {
        let mut store=fresh_store();
        let root=r"C:\work";
        let id=store.active_id.clone().unwrap();
        store.find_mut(&id).unwrap().bind_project(root.into()).unwrap();
        let checkpoint = Checkpoint::new("pending", crate::gateway::ModelCandidate {
            id:"auto/best-free".into(),gateway:"magnitude".into(),coding_tier:4,tools:true,
            context_bytes:128_000,reasoning_supported:false,reasoning_levels:Vec::new(),vision_supported:false,
        },Some(root.into()),vec![]);
        store.checkpoints.insert(id.clone(),checkpoint);
        assert!(check_chat_binding(&store,&id,Some(root),r"C:\other",None).is_err());
        assert!(store.detach_project(&id,root).is_err());
        assert!(store.checkpoints.remove(&id).is_some());
        let mut chat = store.find(&id).unwrap().clone();
        chat.execution.push(ExecutionEvent { attempt: None,
            timestamp:1,kind:"model_turn".into(),tool:"final_answer".into(),gateway:"sovereign".into(),
            model:"test".into(),summary:"Done".into(),outcome:"complete".into(),details:String::new(),
            actor:"agent".into(),turn_id:Some("t".into()),
        });
        assert!(detachable(&chat,root,false).is_ok());
        let mut post_pin = chat.clone();
        post_pin.messages.push(serde_json::from_value(serde_json::json!({"role":"user","text":"After pin"})).unwrap());
        assert!(detachable(&post_pin,root,false).is_err());
        let mut legacy=chat.clone();
        legacy.project_bound_from=None;
        assert!(detachable(&legacy,root,false).is_err());
        for (kind,tool) in [("tool","read_file"),("context","project_memory"),("approval","write_file"),
            ("workflow","final_answer"),("tool_start","run_command")] {
            let mut used=chat.clone();
            used.execution[0].kind=kind.into();
            used.execution[0].tool=tool.into();
            assert!(detachable(&used,root,false).is_err());
        }
        chat.archived=true;
        assert!(detachable(&chat,root,false).is_err());
    }

    #[test]
    fn exact_folder_approval_can_be_declined_without_changing_scope() {
        for detach in [false,true] {
            let root=r"C:\work\Saturday";
            assert!(confirm_project_binding("chat-1",root,detach,|msg,_|{
                assert!(msg.contains(root) && msg.contains("chat-1"));
                assert_eq!(msg.contains("Disconnect"),detach);
                false
            }).is_err());
            assert!(confirm_project_binding("chat-1",root,detach,|_,_|true).is_ok());
            assert!(confirm_project_binding("chat-1","wrong\nroot",detach,|_,_|panic!()).is_err());
        }
    }

    #[test]
    fn outputs_require_an_active_unarchived_conversation() {
        let mut store = fresh_store();
        let current = store.active_id.clone().unwrap();
        assert!(store.output_chat(&current).is_ok());
        let other = store.chats.iter().find(|chat| chat.id != current).unwrap();
        assert!(store.output_chat(&other.id).is_err());
        store.find_mut(&current).unwrap().archived = true;
        assert!(store.output_chat(&current).is_err());
        store.active_id = None;
        assert!(store.output_chat(&current).is_err());
    }

    #[test]
    fn project_memory_survives_reopen_and_only_reads_the_exact_active_project() {
        let mut store = fresh_store();
        let root = r"C:\Desktop";
        let source = store.new_chat(vec![root.into()], 3_000);
        let sibling = store.new_chat(vec![r"C:\Desktop-other".into()], 4_000);
        let archived = store.new_chat(vec![root.into()], 5_000);
        let destination = store.new_chat(vec![root.into()], 6_000);
        let unpinned = store.new_chat(vec![], 6_100);
        for (chat, text) in [(&source, "Keep the preview limit at 2,000 characters."),
            (&sibling, "Unrelated project content"), (&archived, "Archived discussion"),
            (&unpinned, "Conversation from before the project was selected")] {
            let chat = store.find_mut(&chat.id).unwrap();
            chat.messages.push(ChatMessage {
                role: "user".into(), text: text.into(), tool_events: vec![],
                model_label: None, model: None, gateway: None, turn_id: Some("task".into()),
            });
            chat.execution.push(ExecutionEvent { attempt: None,
                timestamp: 1, kind: "tool".into(), tool: "run_command".into(),
                gateway: "test".into(), model: String::new(), summary: "Test".into(),
                outcome: "ok".into(), details: serde_json::json!({
                    "exit_code":0, "stdout":"unshared command output", "cwd":root,
                }).to_string(),
                actor: "agent".into(), turn_id: Some("task".into()),
            });
        }
        store.find_mut(&unpinned.id).unwrap().bind_project(root.into()).unwrap();
        store.set_archived(&archived.id, true, 7_000).unwrap();
        let source_chat = store.find_mut(&source.id).unwrap();
        source_chat.messages.push(ChatMessage {
            role: "user".into(), text: "Thanks for the fix.".into(), tool_events: vec![],
            model_label: None, model: None, gateway: None, turn_id: Some("thanks".into()),
        });
        source_chat.execution.push(ExecutionEvent { attempt: None,
            timestamp: 2, kind: "model_turn".into(), tool: "final_answer".into(),
            gateway: "test".into(), model: String::new(), summary: "Done".into(),
            outcome: "complete".into(), details: "{}".into(), actor: "agent".into(), turn_id: Some("thanks".into()),
        });
        let dir = std::env::temp_dir().join(format!("paige-project-memory-{}-{}", std::process::id(), now_ms()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("chats.json");
        store.save(&path).unwrap();
        let mut reopened = ChatsStore::load(&path).unwrap();
        let memory = reopened.recent_project_memory(&destination.id, root);
        assert_eq!(memory.len(), 1);
        assert_eq!(memory[0].chat_id, source.id);
        assert_eq!(memory[0].request, "Keep the preview limit at 2,000 characters.");
        assert_eq!(memory[0].verified_steps, ["Command exited successfully"]);
        assert!(!serde_json::to_string(&memory).unwrap().contains("unshared command output"));
        let mut mixed = reopened.find(&source.id).unwrap().clone();
        mixed.title="PRIVATE_TITLE_FROM_FIRST_SOURCE".into();
        let mut previous = mixed.execution[0].clone();
        previous.turn_id=Some("earlier".into());
        previous.tool=crate::web_search::READ_TOOL.into();
        mixed.execution.insert(0,previous);
        let later=mixed.latest_project_memory(root).unwrap();
        assert_eq!(later.verified_steps,["Command exited successfully"]);
        assert!(!serde_json::to_string(&later).unwrap().contains("PRIVATE_TITLE"));
        mixed.execution[0].tool=crate::web_search::SEARCH_TOOL.into();
        let searched=mixed.latest_project_memory(root).unwrap();
        assert_eq!(searched.verified_steps,["Command exited successfully"]);
        assert!(!serde_json::to_string(&searched).unwrap().contains("PRIVATE_TITLE"));
        assert!(reopened.recent_project_memory(&destination.id, r"C:\Desktop-other").is_empty());
        // A legacy chat can provide exact worktree evidence from a native
        // command receipt, but a legacy prose-only turn cannot prove scope.
        reopened.find_mut(&source.id).unwrap().project_bound_from = None;
        let legacy = reopened.recent_project_memory(&destination.id, root);
        assert_eq!(legacy.len(), 1);
        assert_eq!(legacy[0].turn_id, "task");
        assert_eq!(memory_excerpt("Discuss the plan.\n```\nquoted code\n```", 80).as_deref(), Some("Discuss the plan."));
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn openrouter_retry_requires_a_failed_auto_attempt_without_tool_activity() {
        let mut store = fresh_store();
        let id = store.active_id.clone().unwrap();
        let chat = store.find_mut(&id).unwrap();
        let mut saved = Checkpoint::new("turn", crate::gateway::ModelCandidate {
            id: "auto/best-free".into(), gateway: "magnitude".into(), coding_tier: 4,
            tools: true, context_bytes: 128_000,
            reasoning_supported: false, reasoning_levels: Vec::new(), vision_supported: false,
        }, Some("C:\\repo".into()), vec![]);
        saved.workspace_access = (true, true);
        let selected = ExecutionEvent { attempt: None,
            timestamp: 1, kind: "model_turn".into(), tool: "select_model".into(),
            gateway: saved.model.gateway.clone(), model: saved.model.id.clone(),
            outcome: "selected".into(), summary: "Selected".into(), actor: "agent".into(),
            details: r#"{"manual_pin_honored":false}"#.into(), turn_id: Some(saved.turn_id.clone()),
        };
        chat.execution.push(selected.clone());
        assert!(!can_retry_openrouter_free(chat, &saved));
        let paused = ExecutionEvent { attempt: None,
            tool: "task_paused".into(), outcome: "paused".into(), summary: crate::ask::GATEWAY_STREAM_ERROR.into(),
            ..selected.clone()
        };
        chat.execution.push(ExecutionEvent { attempt: None, turn_id: Some("other turn".into()), ..paused.clone() });
        assert!(!can_retry_openrouter_free(chat, &saved));
        chat.execution.push(paused.clone());
        assert!(can_retry_openrouter_free(chat, &saved));
        chat.execution.insert(1, ExecutionEvent { attempt: None,
            kind: "context".into(), tool: "project_memory".into(), outcome: "applied".into(),
            ..selected.clone()
        });
        assert!(can_retry_openrouter_free(chat, &saved));

        chat.execution[0].details = r#"{"manual_pin_honored":true}"#.into();
        assert!(!can_retry_openrouter_free(chat, &saved));
        chat.execution[0] = selected;
        saved.verified_effects.insert("verified".into());
        assert!(!can_retry_openrouter_free(chat, &saved));
        saved.verified_effects.clear();
        chat.execution.insert(1, ExecutionEvent { attempt: None, kind: "tool".into(), ..paused });
        assert!(!can_retry_openrouter_free(chat, &saved));
    }

    #[test]
    fn reads_back_a_failed_linear_turn_without_changing_its_saved_messages() {
        let mut store = fresh_store();
        let id = store.active_id.clone().unwrap();
        let chat = store.find_mut(&id).unwrap();
        chat.messages.push(ChatMessage {
            role: "user".into(), text: "Look up ANT-171 in Linear and show me the tool receipt.”".into(),
            tool_events: vec![], model_label: None, model: None, gateway: None, turn_id: Some("turn".into()),
        });
        let issue = serde_json::json!({ "id": "ANT-171", "title": "A verified issue", "status": "In Progress" });
        let result = serde_json::json!({ "content": [{ "type": "text", "text": issue.to_string() }] });
        let received = ExecutionEvent { attempt: None,
            timestamp: 1, kind: "tool".into(), tool: "linear_get_issue".into(), gateway: "openrouter-direct".into(),
            model: String::new(), summary: "Linear read".into(), outcome: "ok".into(),
            details: result.to_string(), actor: "agent".into(), turn_id: Some("turn".into()),
        };
        chat.execution.push(received.clone());
        assert_eq!(store.list_sorted()[0].messages.len(), 1);
        store.find_mut(&id).unwrap().execution.push(ExecutionEvent { attempt: None,
            tool: "turn_ended".into(), outcome: "failed".into(), kind: "model_turn".into(), ..received
        });
        let visible = store.list_sorted();
        assert_eq!(visible[0].messages[1].model_label.as_deref(), Some("From the saved Linear receipt"));
        assert!(visible[0].messages[1].text.contains("A verified issue"));
        assert_eq!(store.find(&id).unwrap().messages.len(), 1);
        store.find_mut(&id).unwrap().messages[0].text = "Look up ANT-172 in Linear".into();
        assert_eq!(store.list_sorted()[0].messages.len(), 1);
    }

    #[test]
    fn list_is_sorted_by_updated_at_desc() {
        let mut s = fresh_store();
        let ids: Vec<String> = s.list_sorted().iter().map(|c| c.id.clone()).collect();
        s.touch(&ids[1], 9_000);
        let a = s.list_sorted();
        assert_eq!(a[0].id, ids[1]);
    }

    #[test]
    fn search_matches_title_and_messages() {
        let mut s = fresh_store();
        let c = s.new_chat(vec![], 3_000);
        s.rename(&c.id, "Billing chat", 3_100).unwrap();
        s.append_messages(&c.id, vec![ChatMessage {
            role: "user".into(),
            text: "Fix the invoice processor".into(),
            tool_events: vec![],
            model_label: None, model: None, gateway: None, turn_id: Some("t1".into()),
        }], 3_200).unwrap();
        assert_eq!(s.search("billing").len(), 1);
        assert_eq!(s.search("INVOICE").len(), 1);
        assert_eq!(s.search("nope").len(), 0);
    }

    #[test]
    fn archive_and_delete_update_store() {
        let mut s = fresh_store();
        let id = s.list_sorted()[0].id.clone();
        s.set_archived(&id, true, 4_000).unwrap();
        assert!(s.find(&id).unwrap().archived);
        s.delete(&id).unwrap();
        assert!(s.find(&id).is_none());
    }

    #[test]
    fn save_replaces_the_store_and_corruption_is_reported_without_overwrite() {
        let dir = std::env::temp_dir().join(format!("paige-chats-test-{}-{}", std::process::id(), now_ms()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("chats.json");
        let mut store = fresh_store();
        store.save(&path).unwrap();
        let id = store.active_id.clone().unwrap();
        store.rename(&id, "Persisted", 3_000).unwrap();
        store.save(&path).unwrap();
        assert_eq!(ChatsStore::load(&path).unwrap().find(&id).unwrap().title, "Persisted");
        fs::write(&path, b"{invalid").unwrap();
        assert!(ChatsStore::load(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"{invalid");
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
