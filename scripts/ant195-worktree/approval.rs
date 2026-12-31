#![allow(dead_code, unused_variables)]
use std::{
    collections::HashMap,
    ops::Deref,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};
include!("native.rs");

#[derive(Clone)]
struct ProjectGrant {
    id: String,
    name: String,
    root: String,
    granted_at: u64,
    revoked: bool,
    workflow_only: bool,
}
#[derive(Default)]
pub struct ProjectState {
    grants: HashMap<String, ProjectGrant>,
    next_id: u64,
}
impl ProjectState {
    fn is_authorized(&self, _: &Path) -> bool {
        false
    }
    fn persist(&self) -> Result<(), String> {
        trace(|t| t.persists += 1);
        Ok(())
    }
}
fn now_secs() -> u64 {
    1000
}
static PROJECT: OnceLock<Mutex<ProjectState>> = OnceLock::new();
fn registry() -> &'static Mutex<ProjectState> {
    PROJECT.get_or_init(Default::default)
}
struct AppHandle;
pub struct State<T: 'static>(&'static T);
impl<T> State<T> {
    fn inner(&self) -> &'static T {
        self.0
    }
}
impl<T> Deref for State<T> {
    type Target = T;
    fn deref(&self) -> &T {
        self.0
    }
}
impl<T> Clone for State<T> {
    fn clone(&self) -> Self {
        Self(self.0)
    }
}
trait Service: Sized + 'static {
    fn state() -> State<Self>;
}
impl Service for Mutex<ProjectState> {
    fn state() -> State<Self> {
        State(registry())
    }
}
impl AppHandle {
    fn state<T: Service>(&self) -> State<T> {
        T::state()
    }
}
#[derive(Default)]
struct Trace {
    scenario: String,
    source: PathBuf,
    target: PathBuf,
    dialogs: usize,
    adds: usize,
    removals: usize,
    persists: usize,
    access: Vec<bool>,
    parked: Vec<bool>,
    steps: Vec<&'static str>,
}
static TRACE: OnceLock<Mutex<Trace>> = OnceLock::new();
use std::sync::atomic::{AtomicBool, Ordering};
static STOP: AtomicBool = AtomicBool::new(false);
fn trace<R>(f: impl FnOnce(&mut Trace) -> R) -> R {
    f(&mut TRACE
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner()))
}
fn setup(s: &str) -> String {
    STOP.store(s == "stopped", Ordering::Release);
    let path = std::env::current_dir().unwrap().join(s);
    std::fs::create_dir(&path).unwrap();
    let root = std::fs::canonicalize(path).unwrap();
    let target = root.join(".paige-worktrees").join("test-topic");
    trace(|t| {
        *t = Trace {
            scenario: s.into(),
            source: root.clone(),
            target,
            ..Trace::default()
        }
    });
    let mut state = registry().lock().unwrap();
    *state = ProjectState::default();
    if !s.starts_with("plain") {
        register_project(&mut state, "source".into(), display_path(&root), true);
    }
    display_path(&root)
}
fn target() -> String {
    trace(|t| display_path(&t.target))
}
fn mark_revoked() {
    let mut s = registry().lock().unwrap();
    let item = register_project(&mut s, "retired".into(), target(), false);
    s.grants.get_mut(&item.id).unwrap().revoked = true;
}
struct Checked(bool);
impl Checked {
    fn as_bool(&self) -> bool {
        self.0
    }
}
fn dialog_response(path: &str) -> Result<(i32, Checked), String> {
    let scenario = trace(|t| {
        t.dialogs += 1;
        t.steps.push("review");
        t.scenario.clone()
    });
    if scenario == "revoke_in_review" {
        mark_revoked();
    }
    if scenario == "stop_in_review" {
        STOP.store(true, Ordering::Release);
    }
    if scenario == "appears" {
        std::fs::create_dir_all(trace(|t| t.target.clone())).unwrap();
    }
    match scenario.as_str() {
        "cancel" | "plain_cancel" => Ok((2, Checked(true))),
        "closed" => Ok((0, Checked(false))),
        "dialog_error" => Err("unavailable".into()),
        "remember" | "model_remember" | "plain_remember" => Ok((100, Checked(true))),
        _ => Ok((100, Checked(false))),
    }
}
fn run_workflow_git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    if args[0] == "rev-parse" {
        if trace(|t| t.scenario.starts_with("plain")) {
            return Err("not a repository".into());
        }
        let p = display_path(cwd);
        if args == ["rev-parse", "--show-toplevel"] {
            return Ok(p);
        }
        return Ok(format!("{p}\n{p}\n{p}"));
    }
    assert_eq!(args[0], "worktree");
    assert_eq!(*args.last().unwrap(), target());
    match args[1] {
        "add" => {
            trace(|t| {
                t.adds += 1;
                t.steps.push("add")
            });
            std::fs::create_dir(trace(|t| t.target.clone())).map_err(|e| e.to_string())?;
            if trace(|t| t.scenario == "late_revoke") {
                mark_revoked();
            }
            if trace(|t| t.scenario == "stop_during_add") {
                STOP.store(true, Ordering::Release);
            }
        }
        "remove" => trace(|t| t.removals += 1),
        _ => panic!("unexpected operation"),
    }
    Ok(String::new())
}
fn selected_project_path(path: &str) -> Result<PathBuf, String> {
    std::fs::canonicalize(path).map_err(|e| e.to_string())
}
mod chats {
    pub struct ChatsStore;
    impl ChatsStore {
        pub fn lock_turn() -> Result<(), String> {
            Ok(())
        }
    }
}
mod project_access {
    pub fn can_remember_test_project(_: &str) -> bool {
        false
    }
}
mod broker {
    use super::*;
    pub struct BrokerState;
    type Broker = State<Mutex<BrokerState>>;
    impl Service for Mutex<BrokerState> {
        fn state() -> Broker {
            static STATE: Mutex<BrokerState> = Mutex::new(BrokerState);
            State(&STATE)
        }
    }
    pub struct BrokerStatus {
        pub remembered_roots: Vec<String>,
    }
    pub fn broker_status(_: Broker) -> BrokerStatus {
        BrokerStatus {
            remembered_roots: vec![],
        }
    }
    pub fn uses_test_confirmation() -> bool {
        trace(|t| t.scenario == "fixture")
    }
    pub fn select_session_project(
        _: &AppHandle,
        _: Broker,
        _: &str,
        _: bool,
    ) -> Result<bool, String> {
        Ok(false)
    }
    pub fn hold_project_directory(p: &Path) -> Result<(), String> {
        if trace(|t| t.scenario == "stop_at_parent" && t.target.parent() == Some(p)) {
            STOP.store(true, Ordering::Release);
        }
        if p.is_dir() {
            Ok(())
        } else {
            Err("missing".into())
        }
    }
    pub fn lock_workflow_root(_: Broker, expected: &str, write: bool) -> Result<(), String> {
        trace(|t| {
            if expected != display_path(&t.source)
                || !write
                || t.scenario == "lost_scope" && t.dialogs > 0
            {
                Err("scope changed".into())
            } else {
                Ok(())
            }
        })
    }
    #[derive(PartialEq)]
    pub struct ChatBinding(bool, usize);
    impl ChatBinding {
        pub fn active(&self) -> bool {
            self.0
        }
    }
    pub fn prepare_chat_binding(
        _: &Mutex<BrokerState>,
        root: &Path,
        _: &(),
        write: bool,
    ) -> Result<ChatBinding, String> {
        assert!(write);
        trace(|t| {
            if t.scenario == "lost_scope" && t.dialogs > 0 {
                return Err("scope changed".into());
            }
            let generation = if t.scenario == "new_binding" {
                t.dialogs
            } else {
                0
            };
            Ok(ChatBinding(root == t.source, generation))
        })
    }
    pub fn activate_project_folder(
        b: Broker,
        _: PathBuf,
        _: (),
        remember: bool,
    ) -> Result<BrokerStatus, String> {
        trace(|t| {
            t.steps.push("activate");
            t.access.push(remember)
        });
        Ok(broker_status(b))
    }
    pub fn activate_chat_binding(
        _: &Mutex<BrokerState>,
        checked: ChatBinding,
        root: PathBuf,
        _: (),
        remember: Option<bool>,
        read_only: bool,
        save: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        save()?;
        trace(|t| {
            if checked.active() || read_only || root != t.target || t.scenario == "activation_error"
            {
                return Err("changed".into());
            }
            t.steps.push("activate");
            t.access.push(remember.unwrap());
            Ok(())
        })
    }
    pub fn park_created_worktree(
        _: &Mutex<BrokerState>,
        source: &ChatBinding,
        checked: ChatBinding,
        root: PathBuf,
        _: (),
        remember: bool,
    ) -> Result<(), String> {
        trace(|t| {
            if !source.active()
                || checked.active()
                || root != t.target
                || t.scenario == "activation_error"
            {
                return Err("changed".into());
            }
            t.steps.push("park");
            t.parked.push(remember);
            Ok(())
        })
    }
}
fn request(root: &str) -> Result<String, String> {
    provision_worktree_sync(&AppHandle, 0, root, "test/topic")
}
fn verify_no_effects() {
    trace(|t| {
        assert!(t.parked.is_empty());
        assert_eq!(
            (t.adds, t.removals, t.access.len(), t.persists),
            (0, 0, 0, 0)
        )
    });
}
fn allowed(s: &str, remember: bool) {
    let root = setup(s);
    let result = if s.starts_with("model_") {
        provision_worktree_for_turn(&AppHandle, 0, &root, "test/topic", &STOP)
    } else {
        request(&root)
    };
    assert_eq!(result.as_deref(), Ok(target().as_str()));
    trace(|t| {
        assert!(
            t.access.is_empty(),
            "Neither creation path may change the active folder"
        );
        assert_eq!(t.parked, [remember]);
        assert_eq!((t.removals, t.persists), (0, 0));
        if s != "fixture" {
            assert_eq!(t.steps, ["review", "add", "park"]);
        }
    });
    let state = registry().lock().unwrap();
    let grant = state
        .grants
        .values()
        .find(|g| g.root == target())
        .unwrap()
        .clone();
    let eligible = validate_workflow_git_root(&state, &grant.root).is_ok();
    drop(state);
    assert!(grant.workflow_only && !grant.revoked);
    assert!(eligible);
}
#[test]
fn session_allow_keeps_worktree() {
    allowed("session", false)
}
#[test]
fn model_creation_never_activates_destination() {
    allowed("model_session", false);
    allowed("model_remember", true);
}
#[test]
fn cancellation_before_add_prevents_creation_and_access() {
    for s in ["stopped", "stop_in_review", "stop_at_parent"] {
        let root = setup(s);
        let error =
            provision_worktree_for_turn(&AppHandle, 0, &root, "test/topic", &STOP).unwrap_err();
        assert!(error.contains("cancelled"));
        verify_no_effects();
        assert!(!Path::new(&target()).exists());
        if s != "stop_at_parent" {
            assert!(!Path::new(&root).join(".paige-worktrees").exists());
        }
        if s == "stopped" {
            trace(|t| assert_eq!(t.dialogs, 0));
        }
    }
}
#[test]
fn cancellation_after_git_preserves_folder_without_new_authority() {
    let root = setup("stop_during_add");
    let error = provision_worktree_for_turn(&AppHandle, 0, &root, "test/topic", &STOP).unwrap_err();
    assert!(error.contains("created") && error.contains("cancelled"));
    assert!(Path::new(&target()).is_dir());
    trace(|t| {
        assert!(t.access.is_empty() && t.parked.is_empty());
        assert_eq!((t.adds, t.removals, t.persists), (1, 0, 0));
    });
    assert_eq!(registry().lock().unwrap().grants.len(), 1);
}
#[test]
fn remember_only_affects_broker() {
    allowed("remember", true)
}
#[test]
fn fixture_never_mints_remembered_access() {
    allowed("fixture", false)
}
#[test]
fn ordinary_non_git_folder_uses_same_choice() {
    for (scenario, choice) in [
        ("plain_session", Some(false)),
        ("plain_remember", Some(true)),
        ("plain_cancel", None),
    ] {
        let root = setup(scenario);
        assert_eq!(
            open_folder(AppHandle, root, Some(true)).is_ok(),
            choice.is_some()
        );
        trace(|t| assert_eq!(t.access, choice.into_iter().collect::<Vec<_>>()));
        assert!(registry().lock().unwrap().grants.is_empty());
    }
}
#[test]
fn declines_close_and_dialog_errors_leave_no_git_effect() {
    for s in ["cancel", "closed", "dialog_error"] {
        let root = setup(s);
        assert!(request(&root).is_err());
        verify_no_effects();
        assert!(!Path::new(&root).join(".paige-worktrees").exists());
    }
}
#[test]
fn revoked_target_stays_off() {
    let root = setup("revoked");
    mark_revoked();
    assert!(request(&root).is_err());
    verify_no_effects();
    trace(|t| assert_eq!(t.dialogs, 0));
}
#[test]
fn revocation_during_review_stops_before_creation() {
    for s in ["revoke_in_review", "lost_scope", "new_binding"] {
        let root = setup(s);
        assert!(request(&root).is_err());
        verify_no_effects();
    }
}
#[test]
fn lost_authority_after_creation_never_activates_or_deletes() {
    for s in ["late_revoke", "activation_error"] {
        let root = setup(s);
        let error = request(&root).unwrap_err();
        trace(|t| {
            assert!(t.parked.is_empty());
            assert_eq!(
                (t.adds, t.removals, t.access.len(), t.persists),
                (1, 0, 0, 0)
            )
        });
        assert!(Path::new(&target()).is_dir() && error.contains("created"));
    }
}
#[test]
fn competing_target_is_untouched() {
    let root = setup("appears");
    assert!(request(&root).is_err());
    verify_no_effects();
}
#[test]
#[cfg(registry_projection)]
fn list_distinguishes_session_and_registered_grants() {
    setup("registry");
    mark_revoked();
    let listed = project_list(State(registry()));
    assert_eq!(listed.len(), 2);
    assert!(
        listed
            .iter()
            .any(|row| row.grant.name == "source" && row.workflow_only)
    );
    assert!(
        listed
            .iter()
            .any(|row| row.grant.revoked && !row.workflow_only)
    );
    verify_no_effects();
}
#[test]
fn existing_full_grant_keeps_name_and_permissions() {
    let root = setup("existing");
    let saved = register_project(
        &mut registry().lock().unwrap(),
        "Original label".into(),
        target(),
        false,
    );
    assert!(request(&root).is_ok());
    // The subsequent conversation pin registers the same folder once more.
    let canonical = std::fs::canonicalize(target()).unwrap();
    register_open_folder(&AppHandle, &canonical, &target());
    let state = registry().lock().unwrap();
    let current = state.grants[&saved.id].clone();
    drop(state);
    assert_eq!(current.name, "Original label");
    assert!(!current.revoked && !current.workflow_only);
}
