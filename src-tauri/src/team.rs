//! Specialists use the existing Ask turn and receipt lifecycle. Saved chat
//! specialists run in Desktop. Hosted members belong to the PAIGE MCP roster.
use std::sync::{
    Mutex,
    atomic::{AtomicBool, Ordering},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

use crate::{
    ask::{AskReceipt, publish_receipt},
    chats::ChatsStore,
    gateway::ModelCandidate,
    mcp::{
        McpCallResult, McpCallToolRequest, McpServerStatus, McpState, call_approved_team_tool,
        mcp_call_bound, mcp_status, team_registration,
    },
};

const ROSTER_TOOL: &str = "list_subagents";
const DELEGATE_TOOL: &str = "delegate_to_subagent";
const MAX_MEMBERS: usize = 6;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Member {
    pub slug: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Team {
    pub connection_id: String,
    registration: String,
    pub members: Vec<Member>,
}

pub(crate) const DESKTOP_DELEGATE: &str = "delegate_specialist";

pub(crate) fn announces_delegate(reply: &str) -> bool {
    let text = reply.trim_start().to_lowercase().replace('’', "'");
    ["i'll ", "i will ", "let me ", "i'm going to ", "i am going to ", "i'm ", "i am "].iter()
        .filter_map(|prefix| text.strip_prefix(prefix))
        .any(|action| ["delegate ", "delegating ", "call delegate_specialist", "ask a supporting specialist",
            "bring in a specialist", "bring in another specialist", "bring in a supporting specialist",
            "bring in another agent"].iter().any(|action_prefix| action.starts_with(action_prefix)))
}

// Only an imperative addressed to a known lead obliges a delegate call. A
// mention elsewhere in a question or a discussion of delegation does not.
pub(crate) fn requests_delegate(message: &str) -> bool {
    let Some((address, instruction)) = message.trim().split_once(char::is_whitespace) else { return false; };
    if mentioned_slugs(address).next().is_none() {
        return false;
    }
    let instruction = instruction.trim_start().to_lowercase();
    let instruction = instruction.strip_prefix("please ").unwrap_or(&instruction);
    (instruction.starts_with("delegate ") && [" to a supporting specialist", " to another specialist",
        " to a temporary specialist", " to another agent", " to a supporting agent"].iter().any(|target| instruction.contains(target)))
        || ["call delegate_specialist", "call the native delegate_specialist", "use delegate_specialist",
            "bring in a specialist", "bring in a supporting specialist", "bring in another specialist",
            "bring in another agent"].iter().any(|prefix| instruction.starts_with(prefix))
}

pub(crate) struct SupportingReadRequest {
    pub(crate) path: Option<String>,
}

pub(crate) fn requested_supporting_read(message: &str) -> Result<Option<SupportingReadRequest>, String> {
    let mut quoted = false;
    let clauses = message.split(|ch| {
        if ch == '"' {
            quoted = !quoted;
        }
        !quoted && matches!(ch, '.' | ';' | '\n')
    });
    for clause in clauses.map(str::trim_start) {
        let lower = clause.to_ascii_lowercase();
        let Some(prefix) = ["have them call ", "ask them to call ", "their task is to call "]
            .into_iter().find(|prefix| lower.starts_with(prefix)) else { continue; };
        let tool = &lower[prefix.len()..];
        let token = if tool.starts_with("`read_file`") { "`read_file`" } else { "read_file" };
        let Some(tail) = tool.strip_prefix(token) else { continue; };
        if !tail.is_empty() && !tail.starts_with(char::is_whitespace) {
            continue;
        }
        let tail = clause[prefix.len() + token.len()..].trim_start();
        let path = if tail.get(..9).is_some_and(|value| value.eq_ignore_ascii_case("with path")) {
            let path = tail[9..].trim_start().strip_prefix('"')
                .and_then(|rest| rest.split_once('"').map(|(path, _)| path))
                .filter(|path| !path.trim().is_empty())
                .ok_or("Use a quoted relative path after 'with path' for a supporting read.")?;
            Some(path.to_owned())
        } else {
            None
        };
        return Ok(Some(SupportingReadRequest { path }));
    }
    Ok(None)
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub(crate) enum SupportingRead { Required, RetrySent, Verified }

/// Evidence for the completed read only. Never a grant or review verdict.
/// Join to the same turn's actor, final tool_start and covered read receipt.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct SupportingReadLink {
    actor: String,
    #[serde(skip)]
    specialist_instance_id: Option<String>,
    sha256: String,
    total_bytes: u64,
    call_id_sha256: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct DesktopHandoff {
    pub(crate) lead: Member,
    pub(crate) assistant: Option<Member>,
    pub(crate) assistant_used: bool,
    // One local specialist registration for this handoff. The native runtime
    // assigns a distinct identity to each admitted execution attempt.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    specialist_instance_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    supporting_read_instance_id: Option<String>,
    #[serde(default)]
    pub(crate) handoff_retry_sent: bool,
    #[serde(default)]
    pub(crate) handoff_requested: bool,
    #[serde(default)]
    pub(crate) supporting_read: Option<SupportingRead>,
    #[serde(default)]
    pub(crate) supporting_read_path: Option<String>,
    #[serde(default,rename="supporting_windows_v1",skip_serializing_if="Option::is_none")]
    supporting_progress: Option<crate::broker::discovery::ReadProgress>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    lead_progress: Option<crate::broker::discovery::ReadProgress>,
    // Previous checkpoints could set Verified on the last page alone.
    #[serde(default,skip_serializing_if="Option::is_none")]
    coverage_version: Option<u8>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    supporting_read_link: Option<SupportingReadLink>,
}

/// Pending or future-status prose is not a usable supporting deliverable. The
/// check works on complete clauses (not a length cutoff or an unscoped keyword):
/// a completed report may legitimately describe exceptions such as incomplete
/// entries, while a promise to send/provide work later must keep the
/// assignment unresolved for review.
fn pending_support_reply(lower: &str) -> bool {
    const PENDING_PHRASES: &[&str] = &[
        "still checking", "still working", "still in progress", "still reviewing",
        "still looking", "still analyzing", "still analysing", "currently checking",
        "currently working", "currently reviewing", "working on it",
        "not done yet", "not ready yet", "not finished yet",
        "no deliverable yet", "no result yet",
        "will send", "will provide", "will share", "will deliver", "will finish",
        "will complete", "will return", "will report", "will update", "will follow up",
        "will get back", "will prepare", "will check", "will review", "will investigate",
        "going to send", "going to provide", "going to complete", "going to finish",
        "going to review", "going to check",
        "unable to complete", "cannot complete", "can't complete", "could not complete",
        "couldn't complete", "have not completed", "haven't completed", "have not finished",
        "haven't finished", "did not finish", "didn't finish", "did not complete",
    ];
    let clauses: Vec<String> = lower
        .split(|c: char| matches!(c, '.' | '!' | '?' | '\n' | ';'))
        .map(|clause| clause.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|clause| !clause.is_empty())
        .collect();
    if clauses.is_empty() {
        return true;
    }
    clauses.iter().any(|clause| {
        let clause = clause.as_str();
        if PENDING_PHRASES.iter().any(|phrase| clause.contains(phrase)) {
            return true;
        }
        let self_unfinished = clause.starts_with("i have not ")
            || clause.starts_with("i haven't ")
            || clause.starts_with("i did not ")
            || clause.starts_with("i didn't ")
            || clause.starts_with("i cannot ")
            || clause.starts_with("i can't ")
            || clause.starts_with("i could not ")
            || clause.starts_with("i couldn't ")
            || clause.starts_with("i was unable ")
            || clause.starts_with("i am unable ");
        if !self_unfinished {
            return false;
        }
        // "I did not find any errors in the 18 entries" is a completed
        // negative finding; "I did not finish the review" is pending.
        const RESULT_VERBS: &[&str] = &[
            "find", "found", "see", "saw", "observe", "observed", "detect", "detected",
            "identify", "identified", "notice", "noticed", "locate", "located",
        ];
        const PENDING_VERBS: &[&str] = &[
            "finish", "finished", "complete", "completed", "return", "returned",
            "produce", "produced", "send", "sent", "provide", "provided", "prepare",
            "prepared", "review", "reviewed", "check", "checked", "start", "started",
            "do", "done", "have", "deliver", "delivered", "write", "written",
        ];
        if clause.split_whitespace().any(|word| RESULT_VERBS.contains(&word)) {
            return false;
        }
        PENDING_VERBS.iter().any(|verb| clause.split_whitespace().any(|word| word == *verb))
    })
}

impl DesktopHandoff {
    pub(crate) fn new(lead: Member, handoff_requested: bool) -> Self {
        Self { lead, assistant: None, assistant_used: false, specialist_instance_id: None,
            supporting_read_instance_id: None, handoff_retry_sent: false,
            handoff_requested, supporting_read: None, supporting_read_path: None, supporting_progress: None,
            coverage_version: None, lead_progress: None, supporting_read_link: None }
    }

    pub(crate) fn requires_supporting_read(&self) -> bool {
        self.assistant.is_some() && self.supporting_read.is_some() && !self.read_verified()
    }

    pub(crate) fn read_verified(&self) -> bool {
        self.supporting_read == Some(SupportingRead::Verified)
            && self.coverage_version == Some(1)
            && self.supporting_read_instance_id == self.specialist_instance_id
            && (self.specialist_instance_id.is_none() || self.supporting_read_link.is_some())
    }

    pub(crate) fn matches_supporting_read_path(&self, workspace: Option<&str>, actual: &str) -> bool {
        let Some(path) = &self.supporting_read_path else { return true; };
        let Some(root) = workspace.filter(|s| std::path::Path::new(s).is_absolute()) else { return false; };
        let Ok(relative) = crate::workbench_plan::relative_key(path) else { return false; };
        // Called only for a successful broker read against the turn's bound root.
        // Plain project reads return a relative path, older workflows an absolute one.
        let actual = actual.replace('\\', "/");
        actual == relative || std::path::Path::new(root).join(relative)
            .to_string_lossy().replace('\\', "/") == actual
    }

    // A raw EOF flag cannot mint a link. Bind only the native page which
    // closed this actor's contiguous read of the requested source.
    pub(crate) fn record_coverage(&mut self, root: &str, value: &mut Value, call_id: &str) -> Option<SupportingReadLink> {
        use sha2::{Digest, Sha256};
        let cursor = if self.assistant.is_some() { &mut self.supporting_progress } else { &mut self.lead_progress };
        crate::broker::discovery::record_coverage(cursor,root,value);
        if !self.requires_supporting_read() || value["complete"] != true || call_id.trim().is_empty()
            || !self.matches_supporting_read_path(Some(root),value["path"].as_str()?) {
            return None;
        }
        Some(SupportingReadLink {
            actor:format!("@{}",self.assistant.as_ref()?.slug),
            specialist_instance_id: self.specialist_instance_id.clone(),
            sha256:value["sha256"].as_str()?.to_owned(),
            total_bytes:value["total_bytes"].as_u64()?,
            call_id_sha256:hex::encode(Sha256::digest(call_id.as_bytes())),
        })
    }

    pub(crate) fn confirm_supporting_read(&mut self, link:SupportingReadLink) {
        if !self.requires_supporting_read()
            || link.actor.strip_prefix('@') != Some(self.active().slug.as_str())
            || link.specialist_instance_id != self.specialist_instance_id
        {
            return;
        }
        self.supporting_read_instance_id = link.specialist_instance_id.clone();
        self.supporting_read_link=Some(link);
        self.supporting_read=Some(SupportingRead::Verified);
        self.coverage_version=Some(1);
    }

    pub(crate) fn read_link(&self, child:&Member) -> Option<&SupportingReadLink> {
        self.supporting_read_link.as_ref().filter(|link|
            self.read_verified() && link.actor.strip_prefix('@')==Some(child.slug.as_str()))
    }

    pub(crate) fn finish_support(&mut self, answer: &str) -> Result<Option<Member>, String> {
        let lower = answer.trim().to_ascii_lowercase();
        if self.assistant.is_some() && (self.requires_supporting_read() || answer.trim().is_empty()
            || pending_support_reply(&lower)) {
            return Err("The supporting specialist has not returned the required evidence.".into());
        }
        Ok(self.assistant.take())
    }

    pub(crate) fn active(&self) -> &Member {
        self.assistant.as_ref().unwrap_or(&self.lead)
    }

    pub(crate) fn specialist_instance_id(&self) -> Option<&str> {
        self.specialist_instance_id.as_deref()
    }

    pub(crate) fn assign(&mut self, args: Value) -> Result<Member, String> {
        if self.assistant_used {
            return Err("This task has already used its one supporting specialist.".into());
        }
        let member = named_member(
            args["name"].as_str().unwrap_or_default(),
            args["assignment"].as_str().unwrap_or_default(),
        )?;
        if member.slug == self.lead.slug {
            return Err("Give the supporting specialist a different name.".into());
        }
        let mut instance = [0u8; 16];
        crate::broker::os_random_bytes(&mut instance)?;
        self.specialist_instance_id = Some(hex::encode(instance));
        self.assistant_used = true;
        self.assistant = Some(member.clone());
        Ok(member)
    }
}

fn named_member(name: &str, description: &str) -> Result<Member, String> {
    let name = name.trim();
    let description = description.trim();
    let valid_text = |text: &str, max| {
        !text.is_empty() && text.chars().count() <= max
            && !text.chars().any(|ch| ch.is_control() || matches!(ch,
                '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
    };
    if !valid_text(name, 48) || !valid_text(description, 500) {
        return Err("Enter a name of up to 48 characters and a role of up to 500 characters.".into());
    }
    let slug = name.split(|ch: char| !ch.is_ascii_alphanumeric()).filter(|part| !part.is_empty())
        .collect::<Vec<_>>().join("-").to_ascii_lowercase();
    if slug.is_empty() || slug == "paige" {
        return Err("Choose a name with Latin letters or numbers that is different from PAIGE.".into());
    }
    Ok(Member { slug, name: name.into(), description: Some(description.into()) })
}

// Select a chat-local lead for a direct request for team help. A saved role
// describes expertise, never an authorization or an independent reviewer.
pub(crate) fn team_task(message: &str) -> Option<String> {
    if Team::is_addressed(message) { return None; }
    let lower = message.trim().to_lowercase().replace('’', "'");
    let instruction = lower.strip_prefix("please ").unwrap_or(&lower);
    ["have the team ", "ask the team to ", "have my team ",
        "ask my team to ", "get the team to "].iter().find_map(|p|instruction.strip_prefix(p))
        .map(str::to_owned)
}

pub(crate) fn outcome_lead(members: &[Member], message: &str) -> Result<Option<Member>, String> {
    let Some(task) = team_task(message) else { return Ok(None); };
    if members.is_empty() { return Ok(None); }
    let words = |s: &str| format!(" {} ",s.split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" "));
    let task = words(&task);
    let has = |s: &str, terms: &[&str]| terms.iter().any(|t| s.contains(&format!(" {t} ")));
    if has(&task,&["not","never","don t","without","no","avoid","instead","independent","independently","approve","approval","sign off","signoff","authorize","authorise"]) {
        return Ok(None);
    }
    let disciplines: &[(&[&str], &[&str])] = &[
        (&["crashes","crash","broken","fails","why it failed","debug","error"], &["debug","debugging","diagnostics","troubleshooting"]),
        (&["compare sources","compare the sources","verify sources","fact check","research","find evidence",
            "verify citations","verify the citations","compare supplier quotes","compare the supplier quotes"], &["research","researcher","source verification","fact checking"]),
        (&["check totals","check the totals","verify totals","verify the totals",
            "check the workbook formulas","verify the workbook formulas","reconcile invoices"],
            &["financial analysis","financial analyst","accounting","spreadsheet review"]),
        (&["mobile","keyboard","screen reader","accessibility","clipped","layout"], &["accessibility","visual qa","ux","wcag"]),
        (&["dependencies","permissions","security","privacy","exposed"], &["security","privacy","dependency review"]),
        (&["review the diff","review this patch","review the code"], &["code review","code reviewer"]),
    ];
    let mut matches = disciplines.iter().filter(|(terms,_)|has(&task, terms));
    let Some((_, roles)) = matches.next() else { return Ok(None); };
    let ambiguous = "More than one specialty fits. Choose a lead with @ in this chat.";
    if matches.next().is_some() { return Err(ambiguous.into()); }
    let mut candidates = members.iter().filter(|m| {
        let profile = format!("{} {}", m.name, m.description.as_deref().unwrap_or_default()).to_lowercase();
        let words = words(&profile);
        !has(&words,&["no","not","never","unqualified","without","avoid","don t","doesn t",
            "won t","cannot","can t","isn t","aren t","doesnt","dont","cant","except","excluding"])
            && has(&words,roles)
    });
    let lead = candidates.next();
    if candidates.next().is_some() { return Err(ambiguous.into()); }
    Ok(lead.cloned())
}

pub(crate) fn desktop_target(members: &[Member], message: &str) -> Result<Option<Member>, String> {
    let Some(first) = mentioned_slugs(message).find_map(|slug| members.iter()
        .find(|member| member.slug.eq_ignore_ascii_case(slug))) else { return Ok(None); };
    if mentioned_slugs(message).any(|slug| !first.slug.eq_ignore_ascii_case(slug)) {
        return Err("Choose one lead specialist in your message. They can bring in help during the task.".into());
    }
    Ok(Some(first.clone()))
}

#[tauri::command]
pub fn team_name_specialist(chat_id: String, name: String, role: String) -> Result<crate::chats::Chat, String> {
    ChatsStore::add_specialist(&chat_id, named_member(&name, &role)?)
}

impl Team {
    pub(crate) fn is_addressed(message: &str) -> bool {
        mentioned_slugs(message).next().is_some()
    }

    pub fn targets(&self, message: &str) -> Result<Vec<Member>, String> {
        if message.chars().count() > 2_000
            || message.chars().any(|c| {
                (c.is_control() && !matches!(c, '\n' | '\t' | '\r'))
                    || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            })
        {
            return Err("Use up to 2,000 characters in a Team Chat message.".into());
        }
        let mut targets: Vec<Member> = Vec::new();
        for slug in mentioned_slugs(message) {
            let member = self
                .members
                .iter()
                .find(|member| member.slug.eq_ignore_ascii_case(slug))
                .ok_or_else(|| format!("@{slug} is not a member of this team."))?;
            if !targets.iter().any(|target| target.slug == member.slug) {
                targets.push(member.clone());
            }
        }
        if targets.is_empty() {
            return Err("Address a team member with @ to send a handoff.".into());
        }
        Ok(targets)
    }
}

fn mentioned_slugs(message: &str) -> impl Iterator<Item = &str> {
    message.split_whitespace().filter_map(|word| word.strip_prefix('@'))
        .map(|word| word.trim_end_matches(|c: char| c.is_ascii_punctuation() && c != '-' && c != '_'))
        .filter(|slug| !slug.is_empty() && slug.bytes().all(|ch|
            ch.is_ascii_alphanumeric() || matches!(ch, b'-' | b'_')))
}

pub(crate) fn accepts_model_route(schema: &Value) -> bool {
    let route = &schema["properties"]["model_route"];
    route["type"] == "object"
        && route["properties"]["gateway"]["type"] == "string"
        && route["properties"]["model"]["type"] == "string"
}

fn model_route(model: &ModelCandidate) -> Value {
    json!({ "gateway": model.gateway, "model": model.id })
}

fn confirms_model_route(reply: &Value, requested: &Value) -> bool {
    let route = &reply["model_route"];
    route["gateway"] == requested["gateway"] && route["model"] == requested["model"]
        && route["gateway"].is_string() && route["model"].is_string()
}

fn connection(app: &AppHandle, id: &str) -> Result<McpServerStatus, String> {
    mcp_status(app.state::<Mutex<McpState>>()).servers.into_iter().find(|server| {
        server.id == id && server.state == "ready"
            && server.capabilities.tools.iter().any(|tool| tool.name == ROSTER_TOOL)
    }).ok_or_else(|| "Reconnect the PAIGE orchestration connection in Models & Connections.".into())
}

fn routing_connection(app: &AppHandle, id: &str) -> Result<String, String> {
    let server = connection(app, id)?;
    let compatible = server.capabilities.tools.iter().any(|tool|
        tool.name == DELEGATE_TOOL && accepts_model_route(&tool.input_schema));
    if !compatible {
        return Err("This orchestration connection does not support the chat's model route.".into());
    }
    Ok(server.name.chars().filter(|c| !c.is_control()
        && !matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .take(120).collect())
}

fn call(
    app: &AppHandle,
    id: &str,
    registration: &str,
    tool: &str,
    arguments: Value,
) -> Result<McpCallResult, String> {
    mcp_call_bound(
        app.clone(),
        app.state::<Mutex<McpState>>(),
        McpCallToolRequest {
            connection_id: id.into(),
            tool: tool.into(),
            arguments,
        },
        Some(registration),
    )
}

fn body(result: &McpCallResult) -> Option<Value> {
    result
        .content
        .iter()
        .filter_map(|item| item.get("text").and_then(Value::as_str))
        .find_map(|text| {
            serde_json::from_str::<Value>(text)
                .ok()
                .filter(Value::is_object)
        })
        .and_then(|value| {
            if result.is_error {
                value["error"]
                    .as_str()
                    .and_then(|body| serde_json::from_str::<Value>(body).ok())
                    .or(Some(value))
            } else {
                Some(value)
            }
        })
}

fn handoff_reply(result: &McpCallResult) -> Option<Value> {
    if result.is_error {
        return body(result);
    }
    let structured = result.structured_content.iter().filter(|value| value.is_object()).cloned();
    let text = result.content.iter().filter(|item| item["type"] == "text")
        .filter_map(|item| item["text"].as_str())
        .filter_map(|text| serde_json::from_str::<Value>(text).ok())
        .filter(Value::is_object);
    let mut replies = structured.chain(text);
    let reply = replies.next()?;
    replies.all(|other| other == reply).then_some(reply)
}

fn roster(app: &AppHandle, id: &str, registration: &str) -> Result<Vec<Member>, String> {
    connection(app, id)?;
    let result = call(app, id, registration, ROSTER_TOOL, json!({}))?;
    let body = body(&result)
        .filter(|body| body["ok"] == true && !result.is_error)
        .ok_or("The connection did not return an available PAIGE roster.")?;
    let rows = body["matches"]
        .as_array()
        .ok_or("The PAIGE roster response was incomplete.")?;
    let mut members = Vec::new();
    for row in rows.iter().filter(|row| row["runtime"] == "soft") {
        let Ok(member) = serde_json::from_value::<Member>(row.clone()) else {
            continue;
        };
        if !member.slug.is_empty()
            && member.slug.len() <= 96
            && member
                .slug
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
            && !member.name.trim().is_empty()
            && member.name.chars().count() <= 120
            && !member.name.chars().any(char::is_control)
        {
            if !members
                .iter()
                .any(|existing: &Member| existing.slug.eq_ignore_ascii_case(&member.slug))
            {
                members.push(member);
            }
        }
    }
    Ok(members)
}

#[tauri::command]
pub async fn team_roster(app: AppHandle, connection_id: String) -> Result<Vec<Member>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let registration = team_registration(&app.state::<Mutex<McpState>>(), &connection_id)?;
        roster(&app, &connection_id, &registration)
    })
    .await
    .map_err(|_| "The roster request was interrupted.".to_string())?
}

#[tauri::command]
pub async fn team_create(
    app: AppHandle,
    connection_id: String,
    slugs: Vec<String>,
    chat_id: Option<String>,
) -> Result<crate::chats::Chat, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !(2..=MAX_MEMBERS).contains(&slugs.len())
            || slugs.iter().collect::<std::collections::HashSet<_>>().len() != slugs.len()
        {
            return Err("Choose two to six different specialists.".into());
        }
        let registration = team_registration(&app.state::<Mutex<McpState>>(), &connection_id)?;
        let roster = roster(&app, &connection_id, &registration)?;
        let members = slugs
            .iter()
            .map(|slug| {
                roster
                    .iter()
                    .find(|member| &member.slug == slug)
                    .cloned()
                    .ok_or_else(|| format!("@{slug} is no longer available on this connection."))
            })
            .collect::<Result<Vec<_>, _>>()?;
        ChatsStore::save_team(chat_id.as_deref(), Team {
            connection_id,
            registration,
            members,
        })
    })
    .await
    .map_err(|_| "Team creation was interrupted.".to_string())?
}

pub(crate) fn validate_connection(app: &AppHandle, team: &Team) -> Result<(), String> {
    if team_registration(&app.state::<Mutex<McpState>>(), &team.connection_id)? != team.registration
    {
        return Err(
            "This team's connection was replaced. Create a team with the new connection.".into(),
        );
    }
    routing_connection(app, &team.connection_id).map(|_| ())
}

pub(crate) fn run(
    app: &AppHandle,
    team: &Team,
    targets: Vec<Member>,
    chat_id: &str,
    turn_id: &str,
    message: &str,
    model: &ModelCandidate,
    cancel: &AtomicBool,
) -> Result<String, String> {
    let connection_name = routing_connection(app, &team.connection_id)?;
    if model.id.len() > 240 || model.id.chars().any(|ch| ch.is_control()
        || matches!(ch, '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
    {
        return Err("The selected model cannot be displayed safely in the approval dialog.".into());
    }
    let requested_route = model_route(model);
    // Recheck eligibility. A roster entry may have been disabled or changed
    // runtime since the team was saved.
    let current = roster(app, &team.connection_id, &team.registration)?;
    let mut outcomes = Vec::new();
    let mut remaining = targets.into_iter();
    while let Some(member) = remaining.next() {
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelled".into());
        }
        let record = |kind: &str, outcome: &str, summary: &str, detail: Value, actor: &str| {
            publish_receipt(
                app,
                Some(chat_id),
                AskReceipt { attempt: None,
                    timestamp: crate::ask::now_ms(),
                    turn_id: turn_id.into(),
                    kind: kind.into(),
                    tool: DELEGATE_TOOL.into(),
                    gateway: connection_name.clone(),
                    model: if outcome == "completed" { model.id.clone() } else { String::new() },
                    summary: summary.into(),
                    outcome: outcome.into(),
                    details: detail.to_string(),
                    actor: actor.into(),
                },
                None,
            )
        };
        let base = json!({
            "slug": member.slug, "name": member.name, "connection_id": team.connection_id,
            "requested_model_route": requested_route,
        });
        if !current
            .iter()
            .any(|entry| entry.slug == member.slug && entry.name == member.name)
        {
            record(
                "handoff",
                "unavailable",
                "Specialist is unavailable on this connection.",
                base,
                "agent",
            )?;
            outcomes.push(format!("@{} unavailable", member.slug));
            continue;
        }
        record(
            "handoff",
            "requested",
            "PAIGE prepared a handoff.",
            base.clone(),
            "agent",
        )?;
        let request_id = crate::ask::next_review_id();
        let review = crate::ask::await_review(app, turn_id, &request_id, cancel, || record(
            "approval", "awaiting_review", "Review this specialist handoff.", json!({
                "slug": member.slug, "name": member.name, "review_id": request_id,
                "path": connection_name, "arguments": { "message": message, "model_route": requested_route },
            }), "unknown",
        ));
        if let Err(error) = review {
            record("approval", "review_closed", &error, base.clone(), "unknown")?;
            return Err(error);
        }
        record(
            "approval", "awaiting_confirmation", "Confirm the specialist handoff in Windows.",
            base.clone(), "unknown",
        )?;
        let approved = crate::broker::native_confirm(
            &format!(
                "Send this message to @{} through {}?\n\nModel: {} via {}\n\n{}",
                member.slug, connection_name, model.id, model.gateway, message
            ),
            "Ask PAIGE - Approve team handoff",
        );
        if !approved || cancel.load(Ordering::Relaxed) {
            let outcome = if approved { "cancelled" } else { "declined" };
            record(
                "approval",
                outcome,
                "The handoff was not sent.",
                base,
                "unknown",
            )?;
            outcomes.push(format!("@{} {outcome}", member.slug));
            continue;
        }
        record(
            "approval",
            "confirmed",
            "Native confirmation returned Yes. Identity unverified.",
            base.clone(),
            "unknown",
        )?;
        let eligible = roster(app, &team.connection_id, &team.registration).is_ok_and(|roster| {
            roster
                .iter()
                .any(|entry| entry.slug == member.slug && entry.name == member.name)
        });
        if !eligible || cancel.load(Ordering::Relaxed) {
            record(
                "handoff",
                "unavailable",
                "The specialist could not be reverified. The handoff was not sent.",
                base,
                "agent",
            )?;
            outcomes.push(format!("@{} not sent", member.slug));
            continue;
        }
        record(
            "handoff",
            "dispatching",
            "PAIGE is sending the approved message.",
            base.clone(),
            "agent",
        )?;
        let response = call_approved_team_tool(
            app.clone(),
            McpCallToolRequest {
                connection_id: team.connection_id.clone(), tool: DELEGATE_TOOL.into(),
                arguments: json!({
                    "slug": member.slug, "input": { "message": message }, "model_route": requested_route,
                }),
            },
            &team.registration,
        );
        let reply = response.as_ref().ok().and_then(handoff_reply);
        let matched = reply
            .as_ref()
            .filter(|reply| reply["subagent"] == member.slug && reply["runtime"] == "soft");
        let completed = matched
            .filter(|reply| {
                reply["ok"] == true && response.as_ref().is_ok_and(|result| !result.is_error)
                    && confirms_model_route(reply, &requested_route)
            })
            .and_then(|reply| {
                let invocation = reply["invocation_id"]
                    .as_str()
                    .filter(|id| !id.is_empty())?;
                let answer = reply["result"]["answer"]
                    .as_str()
                    .filter(|answer| !answer.trim().is_empty())?;
                Some((invocation, answer))
            });
        if let Some((invocation, answer)) = completed {
            record(
                "handoff",
                "completed",
                "Specialist returned a reply.",
                json!({
                    "slug": member.slug, "name": member.name,
                    "connection_id": team.connection_id, "invocation_id": invocation, "answer": answer,
                    "model_route": requested_route,
                }),
                "agent",
            )?;
            outcomes.push(format!("@{} replied", member.slug));
        } else {
            let failed = matched.is_some_and(|reply| reply["ok"] == false);
            let outcome = if failed { "failed" } else { "unverified" };
            record(
                "handoff",
                outcome,
                if failed {
                    "The orchestrator reported a failure."
                } else {
                    "The orchestrator did not confirm the handoff and its model route. Check the invocation before trying again."
                },
                base,
                "agent",
            )?;
            outcomes.push(format!("@{} {outcome}", member.slug));
            if !failed {
                // The current dispatch is uncertain. Only the untouched
                // suffix is known not to have been sent by this turn.
                for untouched in remaining.by_ref() {
                    record(
                        "handoff",
                        "not_sent",
                        "The handoff was not sent because an earlier handoff could not be verified.",
                        json!({
                            "slug": untouched.slug, "name": untouched.name,
                            "connection_id": team.connection_id,
                            "requested_model_route": requested_route,
                            "reason": "prior_handoff_unverified",
                        }),
                        "agent",
                    )?;
                    outcomes.push(format!("@{} not sent", untouched.slug));
                }
                break;
            }
        }
    }
    Ok(outcomes.join(" · "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn promised_handoff_is_distinct_from_a_result() {
        assert!(announces_delegate("I’ll delegate the file check."));
        assert!(announces_delegate("I am delegating the task to the specialist."));
        assert!(requests_delegate("@reviewer Please delegate the test to a supporting specialist."));
        assert!(requests_delegate("@reviewer Use delegate_specialist to verify the file."));
        assert!(!requests_delegate("@reviewer Explain how to delegate to another specialist."));
        assert!(!requests_delegate("@reviewer Do not delegate this task."));
        assert!(!requests_delegate("@reviewer Delegate the agent deployment to me."));
        let mut run = DesktopHandoff::new(named_member("Reviewer", "verify").unwrap(), true);
        let read = requested_supporting_read("Delegate the check. Have them call `read_file` with path \".gitignore\".").unwrap().unwrap();
        assert_eq!(read.path.as_deref(), Some(".gitignore"));
        run.supporting_read_path = read.path;
        assert!(run.matches_supporting_read_path(Some(r"C:\work"), r"C:\work\.gitignore"));
        assert!(run.matches_supporting_read_path(Some(r"C:\work"), ".gitignore"));
        assert!(!run.matches_supporting_read_path(None, ".gitignore"));
        assert!(!run.matches_supporting_read_path(Some(r"C:\work"), "../.gitignore"));
        assert!(!run.matches_supporting_read_path(Some(r"C:\work"), r"C:\work\README.md"));
        assert!(!run.matches_supporting_read_path(Some(r"C:\work"), r"C:\else\.gitignore"));
        assert!(!run.matches_supporting_read_path(Some(r"C:\work"), r"C:\work\.GITIGNORE"));
        let dotted = requested_supporting_read("Have them call read_file with path \"notes. final.md\".").unwrap().unwrap();
        assert_eq!(dotted.path.as_deref(), Some("notes. final.md"));
        assert!(requested_supporting_read("Have them call read_file with path \"unfinished").is_err());
        assert!(requested_supporting_read("Do not have them call read_file.").unwrap().is_none());
        assert!(requested_supporting_read("Have them call read_file_metadata instead.").unwrap().is_none());
        assert!(announces_delegate("Let me bring in a specialist."));
        assert!(!announces_delegate("I delegated the file check and got the result."));
        assert!(!announces_delegate("I’ll explain how to delegate the file check."));
        assert!(!announces_delegate("I’ll bring in the latest test results."));
    }

    #[test]
    fn matches_requested_evidence_or_business_review_to_one_saved_specialist() {
        let roster = ["Source verification", "Financial analysis"].map(|role|
            Member { name: role.into(), slug: "local".into(), description: Some(role.into()) });
        let pick = |request| outcome_lead(&roster,request).unwrap().map(|m| m.name);
        assert_eq!(pick("Please ask my team to compare the supplier quotes.").as_deref(), Some("Source verification"));
        assert_eq!(pick("Have the team check the workbook formulas.").as_deref(), Some("Financial analysis"));
        assert!(outcome_lead(&roster,"Ask my team to check the totals and verify citations").is_err());
        for text in ["Compare supplier quotes", "Ask my team to approve the totals",
            "Ask my team to check the totals without delegation", "Have the team @joe check totals",
            "Please ask my team to sign off on and check the totals",
            "Have the team independently verify totals",
            "Have the team check totals and give final signoff",
            "Ask my team to check the totals and give final approval"] {
            assert!(pick(text).is_none(), "{text}");
        }
        let request = "Have the team check the totals";
        assert!(outcome_lead(&roster[..1],request).unwrap().is_none());
        for description in ["I don’t do accounting", "Can't perform financial analysis",
            "Not a financial analyst", "Research except accounting"] {
            let unrelated = Member {name:"June".into(), slug:"june".into(),
                description:Some(description.into())};
            assert!(outcome_lead(std::slice::from_ref(&unrelated),request).unwrap().is_none());
            let mixed = [unrelated, roster[1].clone()];
            assert_eq!(outcome_lead(&mixed,request).unwrap().unwrap().name,"Financial analysis");
        }
    }

    #[test]
    fn natural_team_request_uses_one_saved_role_and_keeps_the_proof_obligation() {
        let mut roster = vec![named_member("Sam", "Debugging and diagnostics").unwrap(),
            named_member("June", "Research").unwrap(), named_member("Kai", "Visual QA").unwrap()];
        let pick = |s| outcome_lead(&roster,s).unwrap().map(|m|m.slug);
        assert_eq!(pick("Please have the team find out why checkout crashes.").as_deref(), Some("sam"));
        assert_eq!(pick("Ask my team to compare the sources.").as_deref(), Some("june"));
        assert_eq!(pick("Have the team check this on mobile.").as_deref(), Some("kai"));
        for text in ["Why does it crash?", "Ask the team to not debug it", "Ask my team to approve the layout",
            "@Sam have the team debug", "/web ask the team to debug", "Have the team check permissions"] {
            assert!(pick(text).is_none());
        }
        assert!(outcome_lead(&roster,"Have the team debug the mobile crash").is_err());
        let lead = outcome_lead(&roster,"Have the team debug checkout").unwrap().unwrap();
        roster.push(named_member("Pat","Troubleshooting").unwrap());
        assert!(outcome_lead(&roster,"Have the team debug checkout").is_err());
        let mut run = DesktopHandoff::new(lead,true);
        run.assign(json!({"name":"Verifier","assignment":"Inspect src/checkout.rs"})).unwrap();
        run.supporting_read = Some(SupportingRead::Required);
        run.supporting_read_path = Some("src/checkout.rs".into());
        let mut saved: DesktopHandoff = serde_json::from_value(serde_json::to_value(&run).unwrap()).unwrap();
        assert!(saved.finish_support("I checked").is_err());
        assert!(saved.matches_supporting_read_path(Some(r"C:\work"),r"src\checkout.rs"));
        let page=|start:u64,hash:&str|json!({"path":"src/checkout.rs","sha256":hash.repeat(64),
            "content":"test","offset_bytes":start,"size":8,"total_bytes":8,"delivered_bytes":4,
            "next_offset_bytes":if start==0{Some(4)}else{None},"complete":start==4});
        let root=r"C:\work";
        assert!(saved.record_coverage(root,&mut page(4,"a"),"read").is_none());
        assert!(saved.record_coverage(root,&mut page(0,"a"),"read").is_none());
        assert!(saved.finish_support("I read one page").is_err());
        let mut saved:DesktopHandoff=serde_json::from_value(serde_json::to_value(&saved).unwrap()).unwrap();
        assert!(saved.record_coverage(root,&mut page(4,"b"),"read").is_none());
        let link=saved.record_coverage(root,&mut page(4,"a"),"last-page").unwrap();
        assert!(!saved.read_verified());
        saved.confirm_supporting_read(link);
        assert!(saved.read_link(&saved.lead).is_none());
        let mut legacy=serde_json::to_value(&saved).unwrap();
        legacy.as_object_mut().unwrap().remove("coverage_version");
        legacy["supporting_progress"]=json!(["src/checkout.rs","old-hash",4,8]);
        let mut previous:DesktopHandoff=serde_json::from_value(legacy).unwrap();
        assert!(previous.requires_supporting_read());
        assert!(!previous.read_verified());
        assert!(previous.read_link(previous.active()).is_none());
        assert!(previous.finish_support("Old claim").is_err());
        let mut saved:DesktopHandoff=serde_json::from_value(serde_json::to_value(&saved).unwrap()).unwrap();
        assert!(saved.read_verified());
        assert!(saved.finish_support(" ").is_err());
        assert!(saved.finish_support("I have not completed this assignment.").is_err());
        assert!(saved.finish_support("I am still checking. I will send the deliverable later.").is_err());
        assert!(saved.finish_support("I will provide the analysis tomorrow.").is_err());
        assert!(saved.finish_support(&"I am still checking and will send the deliverable later. ".repeat(9)).is_err());
        let mut negative = saved.clone();
        assert_eq!(negative.finish_support("Compared all 18 ledger entries to their receipts. All amounts match. No findings.").unwrap().unwrap().slug, "verifier");
        let mut exception = saved.clone();
        assert_eq!(exception.finish_support("Reviewed all 18 receipts. Two were incomplete: A14 and A17 lack signatures. The remaining 16 reconcile.").unwrap().unwrap().slug, "verifier");
        let child=saved.finish_support("Read the file").unwrap().unwrap();
        assert_eq!(child.slug,"verifier");
        let link=serde_json::to_value(saved.read_link(&child).unwrap()).unwrap();
        assert_eq!(link["total_bytes"],8);
        assert_eq!(link["sha256"],"a".repeat(64));
        assert_eq!(link["actor"],"@verifier");
        assert!(!link.to_string().contains("last-page") && link.get("content").is_none());
        let mut legacy=serde_json::to_value(&saved).unwrap();
        legacy.as_object_mut().unwrap().remove("supporting_read_link");
        legacy.as_object_mut().unwrap().remove("specialist_instance_id");
        legacy.as_object_mut().unwrap().remove("supporting_read_instance_id");
        let old:DesktopHandoff=serde_json::from_value(legacy).unwrap();
        assert!(old.read_verified() && old.read_link(&child).is_none());
        assert!(saved.finish_support("Second result").unwrap().is_none());
        assert_eq!(saved.active().slug,"sam");
    }


    fn specialist_with_required_read() -> DesktopHandoff {
        let lead = named_member("Reviewer", "Verify the source").unwrap();
        let mut run = DesktopHandoff::new(lead, true);
        run.assign(json!({"name": "Verifier", "assignment": "Read title.txt"}))
            .unwrap();
        run.supporting_read = Some(SupportingRead::Required);
        run.supporting_read_path = Some("title.txt".into());
        run
    }

    fn completed_title_read() -> Value {
        json!({
            "path": "title.txt", "sha256": "a".repeat(64), "content": "test",
            "offset_bytes": 0, "size": 4, "total_bytes": 4, "delivered_bytes": 4,
            "next_offset_bytes": null, "complete": true
        })
    }

    #[test]
    fn supporting_evidence_does_not_cross_same_named_specialists() {
        let root = r"C:\work";
        let mut first = specialist_with_required_read();
        let mut second = specialist_with_required_read();
        let link = first
            .record_coverage(root, &mut completed_title_read(), "first-read")
            .unwrap();
        second.confirm_supporting_read(link);
        assert!(!second.read_verified(), "another specialist confirmed the read");
        assert!(second.finish_support("wrong specialist").is_err());
        let link = second
            .record_coverage(root, &mut completed_title_read(), "second-read")
            .unwrap();
        second.confirm_supporting_read(link);
        assert!(second.read_verified());
        assert!(second.finish_support("read title.txt").unwrap().is_some());
    }

    #[test]
    fn specialist_identity_round_trips_without_changing_handback_json() {
        let run = specialist_with_required_read();
        let checkpoint = serde_json::to_value(run).unwrap();
        let instance = checkpoint["specialist_instance_id"].as_str()
            .expect("assigned specialist has an instance ID");
        assert_eq!(instance.len(), 32);
        assert!(instance.bytes().all(|byte| byte.is_ascii_hexdigit()));

        let mut restored: DesktopHandoff = serde_json::from_value(checkpoint.clone()).unwrap();
        assert!(restored.assign(json!({"name": "Other", "assignment": "Read"})).is_err());
        let link = restored.record_coverage(
            r"C:\work", &mut completed_title_read(), "assigned-read",
        ).unwrap();
        restored.confirm_supporting_read(link);
        let child = restored.finish_support("read title.txt").unwrap().unwrap();
        let receipt = serde_json::to_value(restored.read_link(&child).unwrap()).unwrap();
        use sha2::{Digest, Sha256};
        assert_eq!(receipt, json!({
            "actor": "@verifier", "sha256": "a".repeat(64), "total_bytes": 4,
            "call_id_sha256": hex::encode(Sha256::digest(b"assigned-read")),
        }));
        let completed = serde_json::to_value(restored).unwrap();
        assert_eq!(completed["specialist_instance_id"], instance);
        assert_eq!(completed["supporting_read_instance_id"], instance);
        let reopened: DesktopHandoff = serde_json::from_value(completed).unwrap();
        assert!(reopened.read_verified());
        assert_eq!(serde_json::to_value(reopened.read_link(&child).unwrap()).unwrap(), receipt);
    }

    #[test]
    fn legacy_supporting_checkpoint_preserves_its_written_evidence() {
        let mut run = specialist_with_required_read();
        let link = run.record_coverage(
            r"C:\work", &mut completed_title_read(), "legacy-read",
        ).unwrap();
        run.confirm_supporting_read(link);
        let mut legacy = serde_json::to_value(run).unwrap();
        legacy.as_object_mut().unwrap().remove("specialist_instance_id");

        let inconsistent: DesktopHandoff = serde_json::from_value(legacy.clone()).unwrap();
        assert!(!inconsistent.read_verified(), "restored link has mismatched identity");

        legacy.as_object_mut().unwrap().remove("supporting_read_instance_id");
        let mut restored: DesktopHandoff = serde_json::from_value(legacy).unwrap();
        assert!(restored.read_verified());
        let child = restored.finish_support("read title.txt").unwrap().unwrap();
        let receipt = serde_json::to_value(restored.read_link(&child).unwrap()).unwrap();
        assert!(receipt.get("specialist_instance_id").is_none());
    }

    #[test]
    fn desktop_handoff_keeps_one_child_after_serializing() {
        let lead = named_member("Test Reviewer", "Review the pinned project").unwrap();
        let mut run = DesktopHandoff::new(lead, true);
        assert_eq!(run.active().slug, "test-reviewer");
        assert!(run.assign(json!({"name": "Test Reviewer", "assignment": "Recheck it"})).is_err());
        assert!(run.assign(json!({"name": "Verifier", "assignment": "  "})).is_err());
        assert!(run.assign(json!({"name": "Verifier", "assignment": "Read the fixture"})).is_ok());
        let mut saved: DesktopHandoff = serde_json::from_value(serde_json::to_value(run).unwrap()).unwrap();
        assert_eq!(saved.active().slug, "verifier");
        assert!(saved.assign(json!({"name": "Another", "assignment": "Run a check"})).is_err());
        saved.assistant.take();
        assert_eq!(saved.active().slug, "test-reviewer");
        assert!(saved.assign(json!({"name": "Another", "assignment": "Run a check"})).is_err());
    }

    #[test]
    fn desktop_mentions_use_chat_handles_and_one_lead() {
        let members = [named_member("Test Reviewer", "Review").unwrap(), named_member("Verifier", "Verify").unwrap()];
        assert!(desktop_target(&members, "Read @src/main.rs").unwrap().is_none());
        assert_eq!(desktop_target(&members, "@Test-Reviewer please check @test-reviewer.").unwrap().unwrap().slug,
            "test-reviewer");
        assert!(desktop_target(&members, "@test-reviewer @verifier check this").is_err());
        assert!(desktop_target(&members, "@test-reviewer @unknown check this").is_err());
        assert!(named_member("PAIGE", "Verify").is_err());
    }

    #[test]
    fn handoff_requires_a_declared_and_confirmed_route() {
        let legacy = json!({"properties": {"input": {"type": "object"}}});
        assert!(!accepts_model_route(&legacy));
        let capable = json!({"properties": {"model_route": {"type":"object","properties": {
            "gateway":{"type":"string"}, "model":{"type":"string"}
        }}}});
        assert!(accepts_model_route(&capable));

        let auto = json!({"gateway":"openrouter-direct", "model":"openrouter/free"});
        let pinned = json!({"gateway":"openrouter-direct", "model":"openai/gpt-5.4"});
        for route in [&auto, &pinned] {
            assert!(confirms_model_route(&json!({"model_route": route}), route));
            assert!(!confirms_model_route(&json!({"ok":true}), route));
        }
        assert!(!confirms_model_route(&json!({"model_route": auto}), &pinned));

        let mut result = McpCallResult {
            connection_id: "fixture".into(), tool: DELEGATE_TOOL.into(), content: vec![],
            is_error: false, structured_content: Some(json!({"model_route": auto})),
        };
        assert!(confirms_model_route(&handoff_reply(&result).unwrap(), &auto));
        result.content.push(json!({"type":"text","text":json!({"model_route": pinned}).to_string()}));
        assert!(handoff_reply(&result).is_none());
    }

    #[test]
    fn mentions_only_select_known_members_once_in_message_order() {
        let team = Team {
            connection_id: "fixture".into(),
            registration: "fixture-registration".into(),
            members: ["research", "review"]
                .iter()
                .map(|slug| Member {
                    slug: (*slug).into(),
                    name: (*slug).into(),
                    description: None,
                })
                .collect(),
        };
        assert_eq!(
            team.targets("@Review, please ask @research. @review")
                .unwrap()
                .iter()
                .map(|member| member.slug.as_str())
                .collect::<Vec<_>>(),
            vec!["review", "research"]
        );
        assert!(team.targets("person@review.example").is_err());
        assert!(team.targets("@nobody").is_err());
    }
}
