#![allow(dead_code, unused_imports, unused_variables)]
// Compile the complete native scoped_history decision. Only the model, parser,
// tools, typed storage fixture and fixed labels are simulated.
mod binding_history;
mod serde_json {
    #[derive(Debug, PartialEq)]
    pub struct Value(pub String, pub std::collections::HashMap<String, Value>);
    impl PartialEq<&str> for Value {
        fn eq(&self, rhs: &&str) -> bool {
            self.0 == *rhs
        }
    }
    impl Value {
        pub fn as_str(&self) -> Option<&str> {
            Some(&self.0)
        }
        pub fn as_bool(&self) -> Option<bool> {
            self.0.parse().ok()
        }
    }
    impl std::ops::Index<&str> for Value {
        type Output = Self;
        fn index(&self, key: &str) -> &Self {
            self.1.get(key).unwrap_or(self)
        }
    }
    pub fn from_str<T: From<Value>>(s: &str) -> Result<T, ()> {
        // The host tool fixture supplies typed fields as key=value pairs.
        if s.is_empty() {
            return Err(());
        }
        let mut map = std::collections::HashMap::new();
        for field in s.split(',') {
            let (key, value) = field.split_once('=').ok_or(())?;
            map.insert(key.into(), Value(value.into(), Default::default()));
        }
        Ok(T::from(Value(String::new(), map)))
    }
    macro_rules! json {
        ({"role":$role:expr,"content":$value:expr}) => {
            crate::serde_json::Value(($value).to_string(), Default::default())
        };
    }
    pub(crate) use json;
}
#[derive(Clone, Default)]
struct Message {
    role: String,
    turn_id: Option<String>,
    text: String,
    model: Option<String>,
    model_label: Option<String>,
    gateway: Option<String>,
    tool_events: Vec<()>,
}
#[derive(Clone, Default)]
struct Event {
    turn_id: Option<String>,
    tool: String,
    gateway: String,
    actor: String,
    model: String,
    kind: String,
    outcome: String,
    details: String,
    summary: String,
}
mod workflows {
    #[derive(Clone, PartialEq)]
    pub enum WorkflowTemplate {
        EngineeringV1,
        VisualQaV1,
    }
}
#[derive(Clone)]
struct Request {
    workspace_root: String,
    worktree: Option<()>,
    template: workflows::WorkflowTemplate,
    selected_from_chat: bool,
}
#[derive(Clone)]
struct Run {
    turn_id: String,
    request: Request,
}
mod chats {
    use super::*;
    pub type ExecutionEvent = Event;
    #[derive(Clone, Default)]
    pub struct Chat {
        pub messages: Vec<Message>,
        pub execution: Vec<Event>,
        pub workflow_runs: Vec<Run>,
        pub recorded_turn_ids: Vec<String>,
        pub project_roots: Vec<String>,
        pub specialists: Vec<()>,
        pub archived: bool,
        pub no_project: bool,
        pub resume: Option<()>,
        pub team: Option<()>,
        pub boundary: Option<usize>,
    }
    impl Chat {
        pub fn switched_project_boundary(&self) -> Option<usize> {
            self.boundary
        }
        pub fn bound_at(&self, n: usize) -> bool {
            n >= self.boundary.unwrap_or(0)
        }
    }
}
struct ModelCandidate {
    gateway: String,
    id: String,
    tools: bool,
}
fn model() -> ModelCandidate {
    ModelCandidate {
        gateway: "sovereign".into(),
        id: "model".into(),
        tools: true,
    }
}
enum GatewayId {
    OpencodeGo,
}
impl GatewayId {
    fn key(&self) -> &str {
        "go"
    }
}
fn project_model(_: &ModelCandidate) -> bool {
    true
}
mod git49 {
    pub const ROUTE: &str = "git";
    pub fn feedback(_: &crate::serde_json::Value) -> Option<String> {
        None
    }
}
mod supabase_logs {
    pub const ROUTE: &str = "logs";
}
mod gateway {
    pub fn is_sovereign_qualified(_: &str) -> bool {
        true
    }
}
mod continuation {
    use super::*;
    pub fn web_exchange(_: &[&Event], _: &str) -> bool {
        false
    }
    pub fn read_exchange(events: &[&Event], _: &ModelCandidate, _: &[()], _: &str) -> bool {
        events.iter().any(|e| e.kind == "discovery")
    }
}
fn repeated_answer(_: &str) -> Option<&str> {
    None
}
fn local_greeting_pair(_: &Message, _: &Message, _: &[&Event]) -> bool {
    false
}
fn visual_prefix(
    _: &chats::Chat,
    _: &str,
    _: &mut std::collections::HashMap<&str, Vec<&Event>>,
) -> Option<(usize, &'static str)> {
    None
}
const NOTION_LOOKUP_ROUTE: &str = "notion";
const GITHUB_LOOKUP_ROUTE: &str = "github";
const LINEAR_LOOKUP_ROUTE: &str = "linear";
const VISUAL_CONTINUATION: &str = "visual";
const BUILD_ROUTE: &str = "build";
const ENGINEERING_ROUTE: &str = "engineering";
const BUILD_OK: &str = "built";
const BUILD_FAILED: &str = "failed";
const ENGINEERING_PENDING: &str = "pending";
const BUILD_INCONCLUSIVE: &str = "unknown";
const BUILD_STOPPED: &str = "stopped";
include!("native.rs");
fn pair(chat: &mut chats::Chat, id: &str) {
    for role in ["user", "assistant"] {
        let reply = role == "assistant";
        chat.messages.push(Message {
            role: role.into(),
            text: format!("{id} {role}"),
            turn_id: Some(id.into()),
            model: reply.then(|| model().id),
            gateway: reply.then(|| model().gateway),
            ..Default::default()
        });
    }
    chat.recorded_turn_ids.push(id.into());
    for (tool, outcome) in [("model_round", "answered"), ("final_answer", "complete")] {
        chat.execution.push(Event {
            turn_id: Some(id.into()),
            kind: "model_turn".into(),
            actor: "agent".into(),
            gateway: model().gateway,
            model: model().id,
            tool: tool.into(),
            outcome: outcome.into(),
            ..Default::default()
        });
    }
}
fn switched() -> chats::Chat {
    let mut c = chats::Chat {
        project_roots: vec!["B".into()],
        boundary: Some(2),
        ..Default::default()
    };
    pair(&mut c, "old");
    c
}
fn contents(c: &chats::Chat) -> Option<Vec<String>> {
    scoped_history(c, &model(), Some("B")).map(|v| v.into_iter().map(|x| x.0).collect())
}
#[test]
fn same_model_never_replays_the_previous_project() {
    let mut c = switched();
    assert_eq!(contents(&c).unwrap(), Vec::<String>::new());
    pair(&mut c, "new");
    assert_eq!(contents(&c).unwrap(), ["new user", "new assistant"]);
    assert_eq!(c.messages.len(), 4);
    c.boundary = Some(4);
    c.project_roots = vec!["A".into()];
    assert!(scoped_history(&c, &model(), Some("A")).unwrap().is_empty());
    assert!(contents(&c).is_none());
}
#[test]
fn active_discovery_keeps_the_original_message_index() {
    let mut c = switched();
    pair(&mut c, "new");
    c.execution[2].kind = "discovery".into();
    assert_eq!(contents(&c).unwrap(), ["new user", "new assistant"]);
}
#[test]
fn engineering_tail_keeps_current_follow_up_and_only_verified_status() {
    let mut c = switched();
    pair(&mut c, "build");
    c.execution[2].tool = "select_model".into();
    c.execution[2].summary = ENGINEERING_ROUTE.into();
    c.execution[2].outcome = "selected".into();
    c.execution[3].kind = "workflow".into();
    c.workflow_runs.push(Run {
        turn_id: "build".into(),
        request: Request {
            workspace_root: "B".into(),
            worktree: Some(()),
            template: workflows::WorkflowTemplate::EngineeringV1,
            selected_from_chat: false,
        },
    });
    pair(&mut c, "next");
    c.execution[4].kind = "discovery".into();
    assert_eq!(
        contents(&c).unwrap(),
        [BUILD_OK, "next user", "next assistant"]
    );
    c.workflow_runs[0].request.workspace_root = "A".into();
    assert!(contents(&c).is_none());
}
#[test]
fn old_workflow_neither_blocks_nor_supplies_evidence() {
    let mut c = switched();
    c.workflow_runs.push(Run {
        turn_id: "old".into(),
        request: Request {
            workspace_root: "A".into(),
            worktree: Some(()),
            template: workflows::WorkflowTemplate::EngineeringV1,
            selected_from_chat: false,
        },
    });
    pair(&mut c, "new");
    assert_eq!(contents(&c).unwrap(), ["new user", "new assistant"]);
}
#[test]
fn switch_during_tool_omits_the_split_exchange() {
    let mut c = switched();
    c.boundary = Some(1);
    pair(&mut c, "new");
    assert_eq!(contents(&c).unwrap(), ["new user", "new assistant"]);
}
#[test]
fn stale_or_ambiguous_current_evidence_still_blocks() {
    let mut c = switched();
    pair(&mut c, "new");
    c.execution[2].model = "different".into();
    assert!(contents(&c).is_none());
    let mut duplicate = switched();
    pair(&mut duplicate, "old");
    assert!(contents(&duplicate).is_none());
    let mut extra = switched();
    extra.execution.push(Event {
        turn_id: Some("stray".into()),
        ..Default::default()
    });
    assert!(contents(&extra).is_none());
}
#[test]
fn first_attachment_and_same_folder_omit_only_the_host_reply() {
    for verified in [true, false] {
        let mut c = switched();
        c.boundary = None;
        let text = if verified {
            "I connected the selected folder. Your next message will use it. I haven’t run further actions."
        } else {
            "I changed the folder but couldn’t confirm its access. Review access before continuing."
        };
        c.messages[1].model = None;
        c.messages[1].gateway = None;
        c.messages[1].text = text.into();
        c.execution[0].tool = "attach_project".into();
        c.execution[0].kind = "tool_start".into();
        c.execution[0].outcome = "started".into();
        c.execution[0].details = "call_id=ID".into();
        c.execution[1].tool = "attach_project".into();
        c.execution[1].kind = "tool".into();
        c.execution[1].outcome = "ok".into();
        c.execution[1].details = format!("call_id=ID,path=B,access_verified={verified}");
        c.execution[1].summary = text.into();
        pair(&mut c, "new");
        assert_eq!(contents(&c).unwrap(), ["new user", "new assistant"]);
        for i in 0..8 {
            let mut altered = c.clone();
            match i {
                0 => altered.execution[1].actor = "@other".into(),
                1 => altered.execution[0].details = "call_id=other".into(),
                2 => altered.execution[1].model = "another".into(),
                3 => altered.execution[1].gateway = "elsewhere".into(),
                4 => altered.messages[1].text = "different".into(),
                5 => {
                    altered.execution[1].details =
                        format!("call_id=ID,path=C,access_verified={verified}")
                }
                6 => {
                    altered.execution[1].details =
                        format!("call_id=ID,path=B,access_verified={}", !verified)
                }
                _ => altered.execution[1].outcome = "error".into(),
            }
            assert!(contents(&altered).is_none(), "case {i}");
        }
    }
}
#[test]
fn no_switch_keeps_original_lane() {
    let mut c = switched();
    c.boundary = None;
    assert_eq!(contents(&c).unwrap(), ["old user", "old assistant"]);
}
