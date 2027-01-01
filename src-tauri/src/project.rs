// PAIGE Desktop - Native project authority and Git operations (Increment 1F).
//
// This module provides owner-authorized project root grants and native Git
// operations. It enforces permission at the Rust/OS level, not just UI.
//
// Key requirements:
// - Owner-authorized selection of real source repositories (beyond lab).
// - Per-project grants with immediate revoke.
// - Git repository discovery, branch/status/history/diff, worktree management.
// - Canonical-path resolution with Windows drive/reparse/symlink/junction checks.
// - Worktree boundaries and path traversal prevention.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use crate::project_access::FolderIdentity;
use tauri::{AppHandle, Manager};
use std::time::{SystemTime, UNIX_EPOCH};

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn display_path(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        s
    }
}

// ---------------------------------------------------------------------------
// Project grants
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ProjectGrant {
    pub id: String,
    pub name: String,
    pub root: String,
    pub granted_at: u64,
    pub revoked: bool,
    #[serde(skip)]
    workflow_only: bool,
    // A path or a project label alone is never a session Git grant.
    #[serde(skip)]
    workflow_identity: Option<FolderIdentity>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ProjectStatus {
    pub id: String,
    pub name: String,
    pub root: String,
    pub is_git_repo: bool,
    pub branch: String,
    pub head: String,
    pub dirty_files: usize,
    pub ahead: u64,
    pub behind: u64,
    pub worktrees: Vec<GitWorktreeInfo>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GitWorktreeInfo {
    pub path: String,
    pub branch: String,
    pub head: String,
    pub is_current: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GitFileStatus {
    pub path: String,
    pub status: String,
    pub staged: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GitLogEntry {
    pub hash: String,
    pub author: String,
    pub date: String,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GitDiff {
    pub path: String,
    pub additions: usize,
    pub deletions: usize,
    pub patch: String,
}

// ---------------------------------------------------------------------------
// ProjectState
// ---------------------------------------------------------------------------

const PROJECTS_STORE_VERSION: u32 = 1;

#[derive(Serialize, Deserialize)]
struct ProjectsFile {
    version: u32,
    next_id: u64,
    grants: Vec<ProjectGrant>,
}

fn projects_store_path() -> Result<PathBuf, String> {
    Ok(crate::secrets::config_dir()?.join("projects.json"))
}

fn save_state(state: &ProjectState, path: &Path) -> Result<(), String> {
    let file = ProjectsFile {
        version: PROJECTS_STORE_VERSION,
        next_id: state.next_id,
        // Workflow-only entries are session-scoped folders opened inside a
        // chat. They are deliberately excluded so a restart can never reload
        // them as fully authorized project roots.
        grants: state.grants.values().filter(|g| !g.workflow_only).cloned().collect(),
    };
    let json = serde_json::to_vec_pretty(&file)
        .map_err(|e| format!("Could not encode the project list: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    {
        use std::io::Write;
        let mut out = std::fs::File::create(&tmp)
            .map_err(|e| format!("Could not open the project store for writing: {e}"))?;
        out.write_all(&json)
            .map_err(|e| format!("Could not write the project store: {e}"))?;
        out.sync_all().ok();
    }
    std::fs::rename(&tmp, path)
        .map_err(|e| format!("Could not replace the project store: {e}"))
}

fn load_state(path: &Path) -> Option<ProjectState> {
    let bytes = std::fs::read(path).ok()?;
    let file: ProjectsFile = serde_json::from_slice(&bytes).ok()?;
    if file.version != PROJECTS_STORE_VERSION {
        return None;
    }
    let mut grants = HashMap::new();
    for grant in file.grants {
        grants.insert(grant.id.clone(), grant);
    }
    Some(ProjectState { grants, next_id: file.next_id, store_unsupported: false })
}

pub struct ProjectState {
    grants: HashMap<String, ProjectGrant>,
    next_id: u64,
    /// Set when an existing projects.json could not be read (unsupported
    /// version or corrupt content). The original file is preserved and no
    /// mutation may silently replace it.
    store_unsupported: bool,
}

impl ProjectState {
    pub fn new() -> Self {
        let empty = || Self { grants: HashMap::new(), next_id: 1, store_unsupported: false };
        let path = match projects_store_path() {
            Ok(path) => path,
            Err(_) => return empty(),
        };
        match load_state(&path) {
            Some(state) => state,
            // A present but unreadable store is preserved, never overwritten.
            None if path.exists() => Self { grants: HashMap::new(), next_id: 1, store_unsupported: true },
            None => empty(),
        }
    }

    fn persist(&self) -> Result<(), String> {
        if self.store_unsupported {
            return Err("The saved project list could not be read and was preserved. Remove projects.json to start a fresh list.".into());
        }
        save_state(self, &projects_store_path()?)
    }

    /// Renames a project's display name. The physical folder is never touched.
    fn rename(&mut self, id: &str, name: &str) -> Result<ProjectGrant, String> {
        let name = name.trim().to_string();
        if name.is_empty() {
            return Err("Enter a project name.".into());
        }
        if name.len() > 80 {
            return Err("Project names are limited to 80 characters.".into());
        }
        let grant = self.grants.get_mut(id).ok_or("unknown project grant")?;
        grant.name = name;
        Ok(grant.clone())
    }

    /// Removes the project entry from PAIGE's list only. The physical folder,
    /// broker authorization state and chat history are intentionally untouched.
    fn remove(&mut self, id: &str) -> Result<(), String> {
        if self.grants.remove(id).is_none() {
            return Err("unknown project grant".to_string());
        }
        Ok(())
    }

    pub fn is_authorized(&self, path: &Path) -> bool {
        let canon = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let canon_display = display_path(&canon);
        self.grants
            .values()
            .filter(|g| !g.revoked && !g.workflow_only)
            .any(|g| {
                // Canonicalize the grant root so 8.3 short names (e.g.
                // RUNNER~1 on CI) resolve to the same full path as `canon`.
                let grant_canon = std::fs::canonicalize(&g.root).unwrap_or_else(|_| PathBuf::from(&g.root));
                let root = display_path(&grant_canon);
                Path::new(&canon_display).starts_with(Path::new(&root))
            })
    }

    #[allow(dead_code)]
    pub fn authorized_roots(&self) -> Vec<PathBuf> {
        self.grants
            .values()
            .filter(|g| !g.revoked && !g.workflow_only)
            .map(|g| PathBuf::from(&g.root))
            .collect()
    }
}

// ---------------------------------------------------------------------------
// Git operations (require authorized project root)
// ---------------------------------------------------------------------------

// DEBT (round-5 MEDIUM-3b, recorded 2026-12-29): run_git/run_workflow_git take no cancel
// flag; a hung git call waits for the OS-level completion even after the turn is cancelled.
// Authority handling is closed (ask.rs scoped_reads_live refuses Revoked/Unverifiable), but
// true cancellation threading into these process spawns is RC17-lineage work.
fn run_git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    git_output(&mut Command::new("git"), cwd, args)
}

fn run_workflow_git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    for name in [
        "GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_CONFIG", "GIT_CONFIG_COUNT",
        "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_EXTERNAL_DIFF",
        "GIT_CEILING_DIRECTORIES", "GIT_ATTR_SOURCE", "GIT_PREFIX",
    ] {
        command.env_remove(name);
    }
    command.args(["--no-optional-locks", "-c", "core.fsmonitor=false"]);
    git_output(&mut command, cwd, args)
}

fn git_output(command: &mut Command, cwd: &Path, args: &[&str]) -> Result<String, String> {
    let output = command.args(args).current_dir(cwd).output()
        .map_err(|e| format!("failed to run git: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("git {}: {}", args.first().unwrap_or(&""), stderr.trim()));
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn validate_git_root(state: &ProjectState, root: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(root);
    let canon = std::fs::canonicalize(&p)
        .map_err(|e| format!("path is inaccessible: {e}"))?;
    if !state.is_authorized(&canon) {
        return Err("project root is not authorized".to_string());
    }
    if !canon.is_dir() {
        return Err("path is not a directory".to_string());
    }
    Ok(canon)
}

type GitReadRoot = (PathBuf, Option<std::fs::File>);

fn live_workflow_folder(root: &Path, expected: Option<&FolderIdentity>) -> Result<std::fs::File, String> {
    checked_workflow_folder(root, expected, |held| crate::broker::with_project_scope(root, held, |_| Ok(())))
}

fn checked_workflow_folder(
    root: &Path, expected: Option<&FolderIdentity>, scope: impl FnOnce(&std::fs::File) -> Result<(), String>,
) -> Result<std::fs::File, String> {
    let held = crate::broker::hold_project_directory(root)?;
    if let Some(expected) = expected && &FolderIdentity::read(&held)? != expected {
        return Err("The Git folder changed. Review project access.".into());
    }
    scope(&held)?;
    Ok(held)
}

fn verified_workflow(grant: &ProjectGrant, canon: &Path) -> Result<std::fs::File, String> {
    if grant.revoked || !grant.workflow_only || !grant.root.eq_ignore_ascii_case(&display_path(canon)) {
        return Err("This project no longer has workflow access.".into());
    }
    let expected = grant.workflow_identity.as_ref().ok_or("Open the project again to verify its folder.")?;
    live_workflow_folder(canon, Some(expected))
}

fn workflow_live(grant: &ProjectGrant) -> bool {
    std::fs::canonicalize(&grant.root).is_ok_and(|root| verified_workflow(grant, &root).is_ok())
}

fn prune_workflows(state: &mut ProjectState, stop: bool, live: impl Fn(&ProjectGrant) -> bool) {
    state.grants.retain(|_, grant| !grant.workflow_only || (!stop && live(grant)));
}

pub(crate) fn retire_workflow(app: &AppHandle, root: &str) {
    let state = app.state::<Mutex<ProjectState>>();
    prune_workflows(&mut state.lock().unwrap(), false, |g| !g.root.eq_ignore_ascii_case(root));
}

pub(crate) fn prune_workflow_grants(app: &AppHandle, stop: bool) {
    let state = app.state::<Mutex<ProjectState>>();
    prune_workflows(&mut state.lock().unwrap(), stop, workflow_live);
}

/// A workflow-only row authorizes inspection of the exact registered
/// directory only while the owner still allows it. Hold it throughout Git.
/// Independently granted Git projects retain their existing boundary.
fn validate_git_read_root(state: &ProjectState, root: &str) -> Result<GitReadRoot, String> {
    let canon = std::fs::canonicalize(root)
        .map_err(|e| format!("path is inaccessible: {e}"))?;
    if !canon.is_dir() {
        return Err("path is not a directory".to_string());
    }
    let display = display_path(&canon);
    if let Some(grant) = state.grants.values().find(|g| g.workflow_only &&
        (g.root.eq_ignore_ascii_case(&display) || g.root.eq_ignore_ascii_case(root))) {
        let held = verified_workflow(grant, &canon)?;
        return Ok((canon, Some(held)));
    }
    if !state.is_authorized(&canon) && !crate::scope::is_authorized_root(&canon, false) {
        return Err("project root is not authorized".into());
    }
    Ok((canon, None))
}

pub(crate) fn verify_pinned_git_root(root: &str) -> Result<(), String> {
    let expected = std::fs::canonicalize(root).map_err(|error| error.to_string())?;
    let _held = live_workflow_folder(&expected, None)?;
    let top = run_workflow_git(&expected, &["rev-parse", "--show-toplevel"])?;
    let actual = std::fs::canonicalize(top.trim()).map_err(|error| error.to_string())?;
    if actual != expected {
        return Err("Pin the Git worktree itself before running Git tools in this chat.".into());
    }
    Ok(())
}

pub fn git_status(state: &ProjectState, root: &str) -> Result<Vec<GitFileStatus>, String> {
    let (cwd, _held) = validate_git_read_root(state, root)?;
    let out = run_workflow_git(&cwd, &["status", "--porcelain"])?;
    let mut files = Vec::new();
    for line in out.lines() {
        if line.len() < 4 {
            continue;
        }
        let status = &line[..2];
        let path = line[3..].to_string();
        let staged = !status.starts_with(' ') && !status.starts_with('?') && !status.starts_with('!');
        files.push(GitFileStatus {
            path,
            status: status.trim().to_string(),
            staged,
        });
    }
    Ok(files)
}

pub fn git_branch_info(state: &ProjectState, root: &str) -> Result<(String, String, u64, u64), String> {
    let (cwd, _held) = validate_git_read_root(state, root)?;
    let branch = run_workflow_git(&cwd, &["rev-parse", "--abbrev-ref", "HEAD"])?.trim().to_string();
    let (cwd, _held_head) = validate_git_read_root(state, root)?;
    let head = run_workflow_git(&cwd, &["rev-parse", "HEAD"])?.trim().to_string();
    let (cwd, _held_upstream) = validate_git_read_root(state, root)?;
    let (ahead, behind) = match run_workflow_git(&cwd, &["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]) {
        Ok(out) => {
            let parts: Vec<&str> = out.trim().split('\t').collect();
            if parts.len() == 2 {
                (parts[0].parse().unwrap_or(0), parts[1].parse().unwrap_or(0))
            } else {
                (0, 0)
            }
        }
        Err(_) => (0, 0), // no upstream
    };
    Ok((branch, head, ahead, behind))
}

pub fn git_log(state: &ProjectState, root: &str, limit: usize) -> Result<Vec<GitLogEntry>, String> {
    let (cwd, _held) = validate_git_read_root(state, root)?;
    let format = "%H|%an|%ai|%s";
    let out = run_workflow_git(&cwd, &["log", &format!("--pretty=format:{format}"), &format!("-{limit}")])?;
    let mut entries = Vec::new();
    for line in out.lines() {
        let parts: Vec<&str> = line.splitn(4, '|').collect();
        if parts.len() == 4 {
            entries.push(GitLogEntry {
                hash: parts[0].to_string(),
                author: parts[1].to_string(),
                date: parts[2].to_string(),
                message: parts[3].to_string(),
            });
        }
    }
    Ok(entries)
}

pub fn git_diff(state: &ProjectState, root: &str, staged: bool) -> Result<Vec<GitDiff>, String> {
    git_diff_with_policy(state, root, staged, false)
}

pub(crate) fn workflow_diff(state: &ProjectState, root: &str) -> Result<Vec<GitDiff>, String> {
    git_diff_with_policy(state, root, false, true)
}

fn git_diff_with_policy(state: &ProjectState, root: &str, staged: bool, workflow: bool) -> Result<Vec<GitDiff>, String> {
    let (cwd, _held) = if workflow { validate_workflow_git_root(state, root)? } else { validate_git_read_root(state, root)? };
    let mut args = vec!["diff", "--no-ext-diff", "--no-textconv"];
    if staged {
        args.push("--cached");
    }
    let out = run_workflow_git(&cwd, &args)?;
    let mut diffs = Vec::new();
    let mut current_path = String::new();
    let mut current_patch = String::new();
    let mut additions = 0usize;
    let mut deletions = 0usize;

    for line in out.lines() {
        if line.starts_with("diff --git") {
            if !current_path.is_empty() {
                diffs.push(GitDiff {
                    path: current_path.clone(),
                    additions,
                    deletions,
                    patch: current_patch.clone(),
                });
            }
            // Parse: diff --git a/path b/path
            if let Some(pos) = line.rfind(" b/") {
                current_path = line[pos + 3..].to_string();
            }
            current_patch = line.to_string();
            additions = 0;
            deletions = 0;
        } else {
            current_patch.push('\n');
            current_patch.push_str(line);
            if line.starts_with('+') && !line.starts_with("+++") {
                additions += 1;
            } else if line.starts_with('-') && !line.starts_with("---") {
                deletions += 1;
            }
        }
    }
    if !current_path.is_empty() {
        diffs.push(GitDiff {
            path: current_path,
            additions,
            deletions,
            patch: current_patch,
        });
    }
    Ok(diffs)
}

pub fn git_branches(state: &ProjectState, root: &str) -> Result<Vec<String>, String> {
    let (cwd, _held) = validate_git_read_root(state, root)?;
    let out = run_workflow_git(&cwd, &["branch", "--list"])?;
    Ok(out
        .lines()
        .map(|l| l.trim_start_matches('*').trim().to_string())
        .collect())
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize, PartialEq, Eq)]
pub(crate) struct WorktreeIdentity {
    git_dir: PathBuf,
    common_dir: PathBuf,
    head: String,
}

impl WorktreeIdentity {
    /// A primary checkout has its git directory at the common directory; a
    /// linked worktree has a separate git directory under common/worktrees.
    pub(crate) fn is_primary_checkout(&self) -> bool {
        self.git_dir == self.common_dir
    }

    pub(crate) fn head(&self) -> &str {
        &self.head
    }

    pub(crate) fn same_worktree(&self, other: &Self) -> bool {
        self.git_dir == other.git_dir && self.common_dir == other.common_dir
    }
}

fn validate_workflow_git_root(state: &ProjectState, root: &str) -> Result<GitReadRoot, String> {
    validate_git_read_root(state, root)
}

fn read_worktree_identity(state: &ProjectState, root: &str, require_linked: bool) -> Result<WorktreeIdentity, String> {
    let (cwd, _held) = validate_workflow_git_root(state, root)
        .map_err(|error| format!("Authorize the project or worktree in Projects before continuing Engineering. {error}"))?;
    read_worktree_identity_at(&cwd, require_linked)
}

/// Build the identity for a root whose live broker read+write grant was already
/// verified. Computer Access grants live in the unified scope registry rather
/// than the legacy Projects registry, so Engineering must not demand a second
/// legacy grant for the same Owner-authorized folder.
fn read_worktree_identity_at(cwd: &std::path::Path, require_linked: bool) -> Result<WorktreeIdentity, String> {
    let identity = run_workflow_git(cwd, &[
        "rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir", "--git-common-dir", "HEAD",
    ])?;
    let fields: Vec<_> = identity.lines().collect();
    let [top, git_dir, common_dir, head] = fields.as_slice() else {
        return Err("Could not identify the selected Git project or worktree.".into());
    };
    let canonical = |path: &str| std::fs::canonicalize(path).map_err(|error| error.to_string());
    let top = canonical(top)?;
    let git_dir = canonical(git_dir)?;
    let common_dir = canonical(common_dir)?;
    let primary = git_dir == common_dir;
    if top != cwd || (require_linked && primary) {
        return Err(if require_linked {
            "Choose an existing linked Git worktree in this chat before using Engineering.".into()
        } else {
            "Choose the Git project or linked worktree root in this chat before using Engineering.".into()
        });
    }
    Ok(WorktreeIdentity { git_dir, common_dir, head: (*head).into() })
}

pub(crate) fn linked_worktree_identity(state: &ProjectState, root: &str) -> Result<WorktreeIdentity, String> {
    read_worktree_identity(state, root, true)
}

/// Engineering may run in either an isolated linked worktree or an authorized
/// primary checkout. The identity pins the exact Git top-level and HEAD so the
/// workflow remains bound to the root the owner authorized.
pub(crate) fn workflow_worktree_identity(state: &ProjectState, root: &str) -> Result<WorktreeIdentity, String> {
    read_worktree_identity(state, root, false)
}

/// Engineering file work does not require Git. An authorized directory is a
/// valid ordinary (non-Git) workspace: Git top-levels return their pinned
/// identity, while an authorized non-Git folder (or a subfolder that is not a
/// Git root) returns None. Git-only effects keep `workflow_worktree_identity`
/// and `linked_worktree_identity`, so none of them can run from this None case.
/// `broker_authorized` carries the live broker grant check for folders the owner
/// opened/attached through Computer Access rather than the legacy Git registry.
pub(crate) fn workflow_project_identity(
    state: &ProjectState, root: &str, broker_authorized: bool,
) -> Result<Option<WorktreeIdentity>, String> {
    let canon = std::fs::canonicalize(root).map_err(|error| format!("Path is inaccessible: {error}"))?;
    let display = display_path(&canon);
    let state_authorized = state.grants.values()
        .any(|grant| !grant.revoked && grant.root.eq_ignore_ascii_case(&display))
        || state.is_authorized(&canon);
    // The unified Owner scope registry is the live authority for Computer
    // Access folders too. Its write capability is what Engineering requires.
    let scope_authorized = crate::scope::is_authorized_root(&canon, true);
    if !state_authorized && !scope_authorized && !broker_authorized {
        return Err("Authorize the project or worktree in Projects before continuing Engineering. Project root is not authorized.".into());
    }
    if !canon.is_dir() {
        return Err("Project root is not a directory.".into());
    }
    let top = match run_workflow_git(&canon, &["rev-parse", "--show-toplevel"]) {
        Ok(top) => top,
        Err(_) => return Ok(None),
    };
    let top = std::fs::canonicalize(top.trim()).map_err(|error| error.to_string())?;
    if top != canon {
        // A folder inside a repository is not a Git root; it may still receive
        // ordinary file edits, but Git tools require the verified repository root.
        return Ok(None);
    }
    if !state_authorized && !scope_authorized && !broker_authorized {
        return Err("Authorize the project or worktree in Projects before continuing Engineering. Project root is not authorized.".into());
    }
    if state_authorized || scope_authorized {
        Ok(Some(read_worktree_identity(state, root, false)?))
    } else {
        // broker_authorized was verified by the caller through the live broker
        // write grant; identity is computed from the canonical authorized root.
        Ok(Some(read_worktree_identity_at(&canon, false)?))
    }
}


fn sanitize_worktree_branch(branch: &str) -> Result<String, String> {
    let b = branch.trim();
    if b.is_empty() || b.len() > 64 {
        return Err("Name the worktree branch with 1-64 characters.".into());
    }
    if b.starts_with('-') || b.starts_with('/') || b.ends_with('/')
        || b.ends_with(".lock") || b.contains("..") || b.contains("//") || b.contains('@') {
        return Err("That branch name cannot be used safely for a worktree folder.".into());
    }
    if !b.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/')) {
        return Err("Branch names may use letters, digits, dot, underscore, dash and slash.".into());
    }
    Ok(b.to_string())
}

/// Governed transition from an authorized PRIMARY checkout to an isolated
/// linked worktree (Owner Customer Zero 2026-12-27): when the owner or PAIGE
/// wants conflict isolation, the worktree is created from HEAD, held, natively
/// confirmed, and parked/granted through the existing project mechanisms.
/// The primary working tree is never touched; creation authorizes the new
/// folder but never switches the chat's project binding.
/// A linked worktree remains an option for Engineering, never a prerequisite.
#[tauri::command]
pub async fn project_provision_worktree(
    app: AppHandle, window: tauri::WebviewWindow, root: String, branch: String,
) -> Result<String, String> {
    let owner = window.hwnd().map_err(|error| error.to_string())?.0 as usize;
    tauri::async_runtime::spawn_blocking(move || provision_worktree_sync(&app, owner, &root, &branch))
        .await.map_err(|_| "Creating the worktree was interrupted.".to_string())?
}

/// Provisioning core shared by the command and the conversational tool.
/// One workspace provisioning operation at a time. Deliberately NOT the turn lock: provisioning runs
/// as a tool *inside* a turn that already holds the turn lock, so taking it here deadlocked by
/// construction - the live record on 2026-12-28 was "Could not acquire the active turn lock: lock
/// acquisition failed", which is why PAIGE could never create her own workspace during real work.
/// This mutex still serializes provisioning against itself and leaves turn serialization untouched.
static WORKTREE_PROVISION: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn lock_provision() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    Ok(WORKTREE_PROVISION.lock().unwrap_or_else(|e| e.into_inner()))
}

fn check_provision_scope(state: &ProjectState, root: &Path, target: &str) -> Result<(), String> {
    let source = display_path(root);
    if state.grants.values().any(|g| g.revoked &&
        (g.root.eq_ignore_ascii_case(&source) || g.root.eq_ignore_ascii_case(target))) {
        return Err("Project access was revoked. Review access in Projects before continuing.".into());
    }
    if validate_workflow_git_root(state, &source)?.0 != root {
        return Err("The project folder changed. Review it in Projects before continuing.".into());
    }
    Ok(())
}

fn require_unused_target(target: &Path) -> Result<(), String> {
    match std::fs::symlink_metadata(target) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("Cannot check the worktree folder: {error}")),
        Ok(_) => Err("That worktree folder already exists. Choose another branch name.".into()),
    }
}

pub(crate) fn provision_worktree_sync(app: &AppHandle, owner: usize, root: &str, branch: &str) -> Result<String, String> {
    provision_worktree_for_turn(
        app, owner, root, branch, &std::sync::atomic::AtomicBool::new(false), &|| Ok(()),
    )
}

pub(crate) fn provision_worktree_for_turn(
    app: &AppHandle, owner: usize, root: &str, branch: &str,
    cancel: &std::sync::atomic::AtomicBool,
    authorize_effect: &dyn Fn() -> Result<(), String>,
) -> Result<String, String> {
    let check_cancel = || -> Result<(), String> {
        if cancel.load(std::sync::atomic::Ordering::Acquire) {
            return Err("cancelled".into());
        }
        Ok(())
    };
    check_cancel()?;
    let branch = sanitize_worktree_branch(branch)?;
    let _turn = lock_provision()?;
    check_cancel()?;
    let state = app.state::<Mutex<ProjectState>>();
    let (cwd, _held) = validate_workflow_git_root(&state.lock().unwrap(), root)?;
    let broker = app.state::<Mutex<crate::broker::BrokerState>>();
    let primary = crate::broker::lock_workflow_root(broker.clone(), &display_path(&cwd), true)?;
    let source = crate::broker::prepare_chat_binding(broker.inner(), &cwd, &primary, true)?;
    let check_source = || -> Result<(), String> {
        if !source.active() || crate::broker::prepare_chat_binding(broker.inner(), &cwd, &primary, true)? != source {
            return Err("The active project changed. Review it before creating a worktree.".into());
        }
        Ok(())
    };
    {
        let probe = run_workflow_git(&cwd, &[
            "rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir", "--git-common-dir",
        ])?;
        let fields: Vec<String> = probe.lines().map(str::to_string).collect();
        let [top, git_dir, common_dir] = fields.as_slice() else {
            return Err("Could not identify the Git repository in this folder.".into());
        };
        let canon = std::fs::canonicalize(top).map_err(|error| error.to_string())?;
        if canon != cwd {
            return Err("Select the repository root before creating a worktree.".into());
        }
        let g = std::fs::canonicalize(git_dir).map_err(|error| error.to_string())?;
        let c = std::fs::canonicalize(common_dir).map_err(|error| error.to_string())?;
        if g != c {
            return Err("This folder is already a linked Git worktree. Choose it directly for Engineering.".into());
        }
    }
    let slug = branch.replace('/', "-");
    let parent = cwd.join(".paige-worktrees");
    let target = parent.join(&slug);
    let display = display_path(&target);
    check_provision_scope(&state.lock().unwrap(), &cwd, &display)?;
    require_unused_target(&target)?;
    check_cancel()?;
    let remember = if crate::broker::uses_test_confirmation() {
        false
    } else {
        confirm_folder_access(owner, &display, Some(&branch), None)?
    };

    // Never hold the project or broker mutex across the dialog or the Git process.
    check_source()?;
    check_provision_scope(&state.lock().unwrap(), &cwd, &display)?;
    check_cancel()?;
    authorize_effect()?;
    std::fs::create_dir_all(&parent)
        .map_err(|error| format!("Cannot create the worktrees folder: {error}"))?;
    let _parent = crate::broker::hold_project_directory(&parent)?;
    require_unused_target(&target)?;
    check_cancel()?;
    authorize_effect()?;
    run_workflow_git(&cwd, &["worktree", "add", "-b", &branch, "--", &display])
        .map_err(|error| format!("Git could not create the worktree: {error}"))?;

    // Never remove a created worktree on a late error. It may now contain user work.
    // Creation authorizes the new folder, never a chat switch. Only a later
    // confirmed chat binding may make this parked grant the active project.
    let park = || -> Result<(), String> {
        check_cancel()?;
        let hold = crate::broker::hold_project_directory(&target)?;
        let identity = FolderIdentity::read(&hold)?;
        let checked = crate::broker::prepare_chat_binding(broker.inner(), &target, &hold, true)?;
        check_source()?;
        let mut projects = state.lock().unwrap();
        check_provision_scope(&projects, &cwd, &display)?;
        check_cancel()?;
        authorize_effect()?;
        crate::broker::park_created_worktree(broker.inner(), &source, checked, target, hold, remember)?;
        // Folder memory is independent of general Git authority. Preserve explicit grants.
        if !projects.grants.values().any(|g| g.root.eq_ignore_ascii_case(&display)) {
            register_project(&mut projects, format!("{slug} worktree"), display.clone(), Some(identity));
        }
        projects.persist()?;
        Ok(())
    };
    park().map_err(|error| format!("The worktree was created at {display}. Review it in Projects. {error}"))?;
    Ok(display)
}
pub fn git_worktree_list(state: &ProjectState, root: &str) -> Result<Vec<GitWorktreeInfo>, String> {
    let (cwd, _held) = validate_git_read_root(state, root)?;
    let out = run_workflow_git(&cwd, &["worktree", "list", "--porcelain"])?;
    Ok(parse_worktrees(out.lines(),&cwd))
}

fn parse_worktrees<'a>(lines: impl Iterator<Item=&'a str>, cwd: &Path) -> Vec<GitWorktreeInfo> {
    let mut worktrees = Vec::new();
    let mut current_path = String::new();
    let mut current_branch = String::new();
    let mut current_head = String::new();

    for line in lines {
        if let Some(rest) = line.strip_prefix("worktree ") {
            if !current_path.is_empty() {
                worktrees.push(GitWorktreeInfo {
                    path: current_path.clone(),
                    branch: current_branch.clone(),
                    head: current_head.clone(),
                    is_current: Path::new(&current_path) == Path::new(&display_path(cwd)),
                });
            }
            current_path = rest.to_string();
            current_branch = String::new();
            current_head = String::new();
        } else if let Some(rest) = line.strip_prefix("branch ") {
            current_branch = rest.trim_start_matches("refs/heads/").to_string();
        } else if let Some(rest) = line.strip_prefix("HEAD ") {
            current_head = rest.to_string();
        }
    }
    if !current_path.is_empty() {
        worktrees.push(GitWorktreeInfo {
            path: current_path.clone(),
            branch: current_branch.clone(),
            head: current_head.clone(),
            is_current: Path::new(&current_path) == Path::new(&display_path(cwd)),
        });
    }
    worktrees
}

/// Git reports all linked folders, including other clients. Project only the
/// entries inside this grant. Do not resolve or report unrelated sibling paths.
pub(crate) fn scoped_worktrees(
    state: &ProjectState, root: &str, cancel: &std::sync::atomic::AtomicBool,
) -> Result<Vec<GitWorktreeInfo>,String> {
    use std::sync::atomic::Ordering;
    let (cwd, _workflow_hold) = validate_git_read_root(state,root)?;
    let _hold = crate::broker::hold_project_directory(&cwd)?;
    crate::scope::verify_attachment_scope(&cwd,Some(root))?;
    let raw = git_sync::worktree_records(&cwd,cancel)?;
    let display = display_path(&cwd);
    let mut rows = Vec::new();
    for mut row in parse_worktrees(raw.split('\0'),&cwd) {
        if cancel.load(Ordering::Acquire) { return Err("cancelled".into()); }
        let Ok(relative) = Path::new(&row.path).strip_prefix(&display) else {continue};
        if !relative.components().all(|c| matches!(c,std::path::Component::Normal(_))) { continue; }
        let path = cwd.join(relative);
        if !row.is_current && (!state.is_authorized(&path)
            || crate::scope::verify_attachment_scope(&path,Some(root)).is_err()
            || std::fs::canonicalize(&path).ok().as_ref()!=Some(&path)) { continue; }
        row.path=if row.is_current {".".into()} else {relative.to_string_lossy().replace('\\',"/")};
        rows.push(row);
    }
    if !rows.iter().any(|row|row.is_current) { return Err("Cannot confirm the selected worktree.".into()); }
    if cancel.load(Ordering::Acquire) { return Err("cancelled".into()); }
    crate::scope::verify_attachment_scope(&cwd,Some(root))?;
    Ok(rows)
}

pub fn git_create_worktree(
    state: &ProjectState,
    root: &str,
    worktree_path: &str,
    branch: &str,
    create_branch: bool,
) -> Result<String, String> {
    let cwd = validate_git_root(state, root)?;
    let wt_path = PathBuf::from(worktree_path);
    if !wt_path.is_absolute() || wt_path.components().any(|part| part == std::path::Component::ParentDir) {
        return Err("worktree path must be absolute and inside the authorized project root".into());
    }
    // Validate the worktree path is inside the authorized root.
    if wt_path.exists() {
        let wt_canon = std::fs::canonicalize(&wt_path).map_err(|e| format!("worktree path inaccessible: {e}"))?;
        let root_display = display_path(&cwd);
        let wt_display = display_path(&wt_canon);
        if !Path::new(&wt_display).starts_with(Path::new(&root_display)) {
            return Err("worktree path must be inside the authorized project root".to_string());
        }
    } else {
        let parent = wt_path.parent().ok_or("invalid worktree path")?;
        let ancestor = parent.ancestors().find(|p| p.is_dir()).ok_or("invalid worktree parent")?;
        let parent_canon = std::fs::canonicalize(ancestor)
            .map_err(|e| format!("worktree parent inaccessible: {e}"))?;
        let root_display = display_path(&cwd);
        let parent_display = display_path(&parent_canon);
        if !Path::new(&parent_display).starts_with(Path::new(&root_display)) {
            return Err("worktree path must be inside the authorized project root".to_string());
        }
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create worktree parent: {e}"))?;
    }

    let mut args = vec!["worktree", "add"];
    if create_branch {
        args.extend(["-b", branch]);
    }
    args.extend(["--", worktree_path]);
    if !create_branch {
        args.push(branch);
    }
    let out = run_git(&cwd, &args)?;
    Ok(out.trim().to_string())
}

pub fn git_remove_worktree(
    state: &ProjectState,
    root: &str,
    worktree_path: &str,
) -> Result<String, String> {
    let cwd = validate_git_root(state, root)?;
    let out = run_git(&cwd, &["worktree", "remove", worktree_path])?;
    Ok(out.trim().to_string())
}

pub fn git_create_branch(
    state: &ProjectState,
    root: &str,
    branch: &str,
    from: Option<&str>,
) -> Result<String, String> {
    let cwd = validate_git_root(state, root)?;
    let mut args = vec!["checkout", "-b", branch];
    if let Some(f) = from {
        args.push(f);
    }
    let out = run_git(&cwd, &args)?;
    Ok(out.trim().to_string())
}

pub fn git_checkout(
    state: &ProjectState,
    root: &str,
    branch: &str,
) -> Result<String, String> {
    let cwd = validate_git_root(state, root)?;
    let out = run_git(&cwd, &["checkout", branch])?;
    Ok(out.trim().to_string())
}

pub fn git_add(
    state: &ProjectState,
    root: &str,
    paths: &[String],
) -> Result<String, String> {
    let cwd = validate_git_root(state, root)?;
    let mut args = vec!["add"];
    for p in paths {
        args.push(p);
    }
    let out = run_git(&cwd, &args)?;
    Ok(out.trim().to_string())
}

pub fn git_commit(
    state: &ProjectState,
    root: &str,
    message: &str,
) -> Result<String, String> {
    let cwd = validate_git_root(state, root)?;
    let out = run_git(&cwd, &["commit", "-m", message])?;
    Ok(out.trim().to_string())
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[derive(Clone, Deserialize)]
pub struct ProjectGrantRequest {
    pub name: String,
    pub root: String,
}

#[tauri::command]
pub fn project_grant(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    request: ProjectGrantRequest,
) -> Result<ProjectGrant, String> {
    // A navigation bookmark must never become a Git grant, even if Home contains .git.
    let canon = selected_project_path(&request.root)?;
    // Check if it's a git repository.
    let is_git = canon.join(".git").exists() || run_git(&canon, &["rev-parse", "--git-dir"]).is_ok();
    if !is_git {
        return Err("path is not a Git repository".to_string());
    }

    let (grant, saved) = {
        let mut s = state.lock().unwrap();
        let grant = register_project(&mut s, request.name, display_path(&canon), None);
        let saved = s.persist();
        (grant, saved)
    };
    saved?;
    Ok(grant)
}

#[cfg(test)]
#[cfg(test)]
pub(crate) fn empty_fixture() -> ProjectState {
    ProjectState { grants: HashMap::new(), next_id: 1, store_unsupported: false }
}

pub(crate) fn inspection_fixture(root: &str) -> ProjectState {
    let mut state=ProjectState {grants:HashMap::new(),next_id:1,store_unsupported:false};
    register_project(&mut state,"source fixture".into(),root.to_owned(),None);
    state
}

fn register_project(state: &mut ProjectState, name: String, root: String, workflow_identity: Option<FolderIdentity>) -> ProjectGrant {
    let workflow_only = workflow_identity.is_some();
    if let Some(grant) = state.grants.values_mut().find(|grant| grant.root.eq_ignore_ascii_case(&root)) {
        grant.name = name;
        grant.granted_at = now_secs();
        if grant.revoked {
            grant.workflow_only = workflow_only;
        } else {
            grant.workflow_only &= workflow_only;
        }
        grant.revoked = false;
        grant.workflow_identity = if grant.workflow_only { workflow_identity } else { None };
        return grant.clone();
    }
    let id = format!("proj-{}", state.next_id);
    state.next_id += 1;
    let grant = ProjectGrant {
        id: id.clone(),
        name,
        root,
        granted_at: now_secs(),
        revoked: false,
        workflow_only,
        workflow_identity,
    };
    state.grants.insert(id, grant.clone());
    grant
}

#[tauri::command]
pub async fn project_pick_folder(
    window: tauri::WebviewWindow, start_in_home: Option<bool>,
) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        let owner = window.hwnd().map_err(|error| error.to_string())?.0 as usize;
        tauri::async_runtime::spawn_blocking(move || {
            if start_in_home != Some(true) {
                return pick_local_paths(owner, true, false).map(|paths| paths.into_iter().next());
            }
            // Only Windows browses this location. No listing, grant, Git lookup or pin.
            let home = project_home()?;
            let paths = pick_local_paths_at(owner, true, false, Some(&home))?;
            let Some(path) = paths.into_iter().next() else { return Ok(None) };
            let child = selected_project_path(&path)?;
            require_home_child(&child, &home)?;
            Ok(Some(display_path(&child)))
        }).await.map_err(|_| "The folder picker was interrupted.".to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (window, start_in_home);
        Err("The native project folder picker is available on Windows.".into())
    }
}

#[cfg(windows)]
pub(crate) fn pick_local_paths(owner: usize, folders: bool, attachments: bool) -> Result<Vec<String>, String> {
    pick_local_paths_at(owner, folders, attachments, None)
}

#[cfg(windows)]
fn pick_local_paths_at(owner: usize, folders: bool, attachments: bool, home: Option<&Path>) -> Result<Vec<String>, String> {
    use windows::Win32::{
        Foundation::{ERROR_CANCELLED, HWND},
        System::Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize},
        UI::Shell::{FOS_ALLOWMULTISELECT, FOS_DONTADDTORECENT, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, FileOpenDialog, IFileOpenDialog, SIGDN_FILESYSPATH},
    };
    use windows::core::{HRESULT, w};

    static ACTIVE_PICKER: Mutex<()> = Mutex::new(());
    let _picker = ACTIVE_PICKER.try_lock().map_err(|_| "A project folder picker is already open.")?;

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // This guard is constructed after successful initialization on this thread.
            unsafe { CoUninitialize() };
        }
    }

    // The apartment and all dialog interfaces stay on the blocking worker thread.
    let choose = || -> windows::core::Result<Vec<String>> {
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let _apartment = Apartment;
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            let mut options = dialog.GetOptions()? | FOS_FORCEFILESYSTEM | FOS_DONTADDTORECENT;
            if folders { options |= FOS_PICKFOLDERS; }
            if attachments && !folders { options |= FOS_ALLOWMULTISELECT; }
            dialog.SetOptions(options)?;
            if let Some(home) = home {
                use std::os::windows::ffi::OsStrExt;
                use windows::Win32::UI::Shell::{IShellItem, SHCreateItemFromParsingName};
                let path: Vec<u16> = std::ffi::OsStr::new(&display_path(home)).encode_wide()
                    .chain(std::iter::once(0)).collect();
                let item: IShellItem = SHCreateItemFromParsingName(windows::core::PCWSTR(path.as_ptr()), None)?;
                dialog.SetFolder(&item)?;
                dialog.SetTitle(w!("Choose a project folder inside Home"))?;
            } else {
                dialog.SetTitle(if attachments { w!("Choose attachments") } else { w!("Choose a PAIGE project folder") })?;
            }
            dialog.SetOkButtonLabel(if attachments { w!("Attach") } else { w!("Select folder") })?;
            match dialog.Show(Some(HWND(owner as *mut _))) {
                Err(error) if error.code() == HRESULT::from_win32(ERROR_CANCELLED.0) => return Ok(Vec::new()),
                result => result?,
            }
            let path_for = |item: windows::Win32::UI::Shell::IShellItem| -> windows::core::Result<String> {
                let path = item.GetDisplayName(SIGDN_FILESYSPATH)?;
                let result = path.to_string().map_err(|_| windows::core::Error::from_hresult(HRESULT(0x80070057u32 as i32)));
                CoTaskMemFree(Some(path.0.cast()));
                result
            };
            if folders || !attachments { return Ok(vec![path_for(dialog.GetResult()?)?]); }
            let items = dialog.GetResults()?;
            (0..items.GetCount()?.min(17)).map(|index| path_for(items.GetItemAt(index)?)).collect()
        }
    };
    choose().map_err(|error| format!("Could not open the Windows picker. {error}"))
}

fn project_home() -> Result<PathBuf, String> {
    let profile = std::env::var_os("USERPROFILE").ok_or("The Windows home folder is unavailable.")?;
    let home = std::fs::canonicalize(profile).map_err(|_| "The Windows home folder is unavailable.")?;
    if !home.is_dir() || home.parent().is_none() || display_path(&home).starts_with("UNC\\") {
        return Err("Choose a local Windows home folder.".into());
    }
    Ok(home)
}

// Inputs are canonical. Compare components, never a textual path prefix.
fn require_specific_project(path: &Path, home: &Path) -> Result<(), String> {
    if path.parent().is_none() || home.starts_with(path) {
        return Err("Choose a specific project folder inside the drive or user profile.".into());
    }
    Ok(())
}

fn require_home_child(path: &Path, home: &Path) -> Result<(), String> {
    require_specific_project(path, home)?;
    if !path.starts_with(home) {
        return Err("Choose a project inside Home. Use Browse to choose another location.".into());
    }
    Ok(())
}

fn selected_project_path(path: &str) -> Result<PathBuf, String> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err("Enter the full path to a local project folder.".into());
    }
    #[cfg(windows)]
    if !matches!(path.components().next(), Some(std::path::Component::Prefix(prefix)) if
        matches!(prefix.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_))) {
        return Err("Choose a local project folder.".into());
    }
    let canonical = std::fs::canonicalize(path).map_err(|error| format!("Cannot open that folder. {error}"))?;
    let display = display_path(&canonical);
    if display.starts_with("UNC\\") || display.starts_with("\\\\") {
        return Err("Choose a local project folder.".into());
    }
    require_specific_project(&canonical, &project_home()?)?;
    check_dialog_path(&display)?;
    if !canonical.is_dir() {
        return Err("Select a folder rather than a file.".into());
    }
    Ok(canonical)
}

fn check_dialog_path(display: &str) -> Result<(), String> {
    if display.encode_utf16().count() > 650 || display.chars().any(|ch|
        ch.is_control() || matches!(ch, '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')) {
        return Err("This folder path cannot be displayed safely in the approval dialog.".into());
    }
    Ok(())
}

fn confirm_project_access(owner: usize, path: &str) -> Result<bool, String> {
    confirm_folder_access(owner, path, None, None)
}

fn project_switch_summary(id: &str, previous: Option<&str>) -> Result<String, String> {
    let before = previous.unwrap_or("No project");
    for label in [id, before] {
        if label.trim().is_empty() { return Err("Check the active conversation and folder.".into()); }
        check_dialog_path(label)?;
    }
    Ok(format!("Conversation: {id}\nFrom: {before}\nTo: "))
}

fn confirm_folder_access(owner: usize, path: &str, branch: Option<&str>, switch: Option<&str>) -> Result<bool, String> {
    check_dialog_path(path)?;
    use windows::{
        Win32::{
            Foundation::HWND,
            UI::Controls::{
                TASKDIALOG_BUTTON, TASKDIALOGCONFIG, TDCBF_CANCEL_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION,
                TDF_POSITION_RELATIVE_TO_WINDOW, TaskDialogIndirect,
            },
        },
        core::{BOOL, PCWSTR, w},
    };

    const ALLOW: i32 = 100;
    const CANCEL: i32 = 2;
    let action = branch.map(|name| format!(
        "Create a linked worktree from HEAD on the new local branch {name}. This chat stays in its current folder until you confirm a switch.\n\n"
    )).unwrap_or_default();
    let temporary = crate::scope::session_only_root(Path::new(path));
    let duration = if temporary {
        "Access ends when you close Ask PAIGE."
    } else {
        "Leave Remember unchecked for this session. You can revoke remembered access in Projects."
    };
    let change = switch.unwrap_or("");
    let continuity = if switch.is_some() { "Previous messages and files stay intact. " } else { "" };
    let content: Vec<u16> = format!(
        "{action}{change}{path}\n\n{continuity}PAIGE can read this folder and propose edits. Each file edit still requires separate approval.\n\n{duration}"
    ).encode_utf16().chain(std::iter::once(0)).collect();
    let allow = TASKDIALOG_BUTTON { nButtonID: ALLOW, pszButtonText:
        if branch.is_some() { w!("Create and allow access") } else if switch.is_some() { w!("Connect and allow access") } else { w!("Allow access") } };
    let dialog = TASKDIALOGCONFIG {
        cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
        hwndParent: HWND(owner as *mut _),
        dwFlags: TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW,
        dwCommonButtons: TDCBF_CANCEL_BUTTON,
        pszWindowTitle: w!("Ask PAIGE - Authorize project folder"),
        pszMainInstruction: if branch.is_some() { w!("Create and authorize this Git worktree?") }
            else if switch.is_some() { w!("Use this folder in the current conversation?") }
            else { w!("Allow access to this project?") },
        pszContent: PCWSTR(content.as_ptr()),
        cButtons: 1,
        pButtons: &allow,
        nDefaultButton: CANCEL,
        pszVerificationText: if temporary { PCWSTR::null() } else { w!("Remember this project") },
        ..Default::default()
    };

    let mut button = 0;
    let mut checked = BOOL(0);
    // Inputs and output pointers live until the modal dialog returns.
    unsafe { TaskDialogIndirect(&dialog, Some(&mut button), None, Some(&mut checked)) }
        .map_err(|error| format!("Could not open the native project approval dialog: {error}"))?;
    if button != ALLOW {
        return Err("Project folder authorization was declined.".into());
    }
    Ok(!temporary && checked.as_bool())
}

pub(crate) fn register_open_folder(app: &AppHandle, canonical: &Path, path: &str) {
    if display_path(canonical) != path { return; }
    let Ok(held) = live_workflow_folder(canonical, None) else { return };
    let Ok(identity) = FolderIdentity::read(&held) else { return };
    let is_git_root = run_workflow_git(canonical, &["rev-parse", "--show-toplevel"]).ok()
        .and_then(|top| std::fs::canonicalize(top.trim()).ok()).as_deref() == Some(canonical);
    if is_git_root {
        let name = canonical.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let project = app.state::<Mutex<ProjectState>>();
        let mut state = project.lock().unwrap();
        // A chat pin or reopen must preserve revocations, explicit Git rights,
        // and owner-chosen labels. Only a previously unknown root needs a grant.
        if state.grants.values().any(|g| g.root.eq_ignore_ascii_case(path)) {
            return;
        }
        // Recheck after acquiring the project lock in case the user revoked
        // the broker while Git was identifying the repository.
        let broker = app.state::<Mutex<crate::broker::BrokerState>>();
        if crate::broker::active_grant_root(broker.inner()).is_some_and(|(active, _)| active == canonical)
            && live_workflow_folder(canonical, Some(&identity)).is_ok() {
            register_project(&mut state, name, path.into(), Some(identity));
        }
    }
}

// Resolve and hold the original picker target before asking to bind a chat.
// No project is activated by these checks or the permission dialog.
pub(crate) fn chat_folder(input:&str) -> Result<(PathBuf,String,std::fs::File),String> {
    let root = selected_project_path(input)?;
    let folder = crate::broker::hold_project_directory(&root)?;
    // This also precedes the separate chat switch prompt in bind_target.
    crate::broker::with_project_scope(&root, &folder, Ok)?;
    let path = display_path(&root);
    Ok((root,path,folder))
}

pub(crate) fn chat_folder_access(window:&tauri::WebviewWindow, path:&str, switch:Option<(&str,Option<&str>)>) -> Result<bool,String> {
    let owner=window.hwnd().map_err(|error|error.to_string())?.0 as usize;
    // The user may have changed access during the previous switch prompt.
    let canonical = selected_project_path(path)?;
    if display_path(&canonical) != path { return Err("The selected folder changed. Choose it again.".into()); }
    let folder = crate::broker::hold_project_directory(&canonical)?;
    let summary = switch.map(|(id,previous)| project_switch_summary(id,previous)).transpose()?;
    crate::broker::with_project_scope(&canonical, &folder, |_| confirm_folder_access(owner,path,None,summary.as_deref()))
}

#[tauri::command]
pub async fn project_open_folder(
    app: AppHandle, window: tauri::WebviewWindow, root: String, remember_access: Option<bool>,
    reuse_only: Option<bool>,
) -> Result<crate::broker::BrokerStatus, String> {
    let owner = window.hwnd().map_err(|error| error.to_string())?.0 as usize;
    tauri::async_runtime::spawn_blocking(move || {
        let _turn = crate::chats::ChatsStore::lock_turn()?;
        let (canonical, path, folder) = chat_folder(&root)?;
        let broker = app.state::<Mutex<crate::broker::BrokerState>>();
        // Restoring navigation must never fall through to a new grant or upgrade
        // read access. A missing or expired grant remains a choice in the picker.
        if reuse_only == Some(true) {
            if remember_access == Some(true) || path != root {
                return Err("Review the original project folder before continuing.".into());
            }
            if !crate::broker::select_session_project(&app, broker.clone(), &path, false)? {
                return Err("This folder needs access. Review access in the project picker.".into());
            }
            return Ok(crate::broker::broker_status(broker));
        }
        let reuse = crate::broker::select_session_project(&app, broker.clone(), &path, true)?;
        if reuse {
            let status = crate::broker::broker_status(broker.clone());
            if !remember_access.unwrap_or(false) || status.remembered_roots.contains(&path) {
                register_open_folder(&app, &canonical, &path);
                return Ok(status);
            }
        }

        // Only the native checkbox can turn today's access into remembered access.
        let remember = crate::broker::with_project_scope(&canonical, &folder, |_| if crate::broker::uses_test_confirmation() {
            // Exercise restart recovery against an isolated test profile only.
            Ok(remember_access == Some(true) && crate::project_access::can_remember_test_project(&path))
        } else { confirm_project_access(owner, &path) })?;
        let status = crate::broker::activate_project_folder(broker, canonical.clone(), folder, remember)?;
        register_open_folder(&app, &canonical, &path);
        Ok(status)
    }).await.map_err(|_| "Opening the project was interrupted.".to_string())?
}

#[tauri::command]
pub fn project_revoke(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    id: String,
) -> Result<bool, String> {
    let mut s = state.lock().unwrap();
    if let Some(g) = s.grants.get_mut(&id) {
        g.revoked = true;
        let revoked = s.persist();
        revoked?;
        Ok(true)
    } else {
        Err("unknown project grant".to_string())
    }
}

#[tauri::command]
pub fn project_rename(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    id: String,
    name: String,
) -> Result<ProjectGrant, String> {
    let mut s = state.lock().unwrap();
    let grant = s.rename(&id, &name)?;
    s.persist()?;
    Ok(grant)
}

#[tauri::command]
pub fn project_remove(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    id: String,
) -> Result<(), String> {
    let mut s = state.lock().unwrap();
    // Removing a project from PAIGE only drops the list entry: the Windows
    // folder, broker grants and saved conversations are deliberately untouched.
    s.remove(&id)?;
    s.persist()
}

pub(crate) fn grant_entries(state: &ProjectState) -> Vec<(String, String, bool)> {
    state.grants.values().filter(|g| !g.revoked && (!g.workflow_only || workflow_live(g)))
        .map(|g| (g.name.clone(), g.root.clone(), g.workflow_only)).collect()
}

// The picker needs to distinguish a session workflow from an explicit Git
// grant. Keep the navigation hint out of ProjectGrant's persisted format.
#[derive(Serialize)]
pub struct ProjectListEntry {
    #[serde(flatten)]
    grant: ProjectGrant,
    workflow_only: bool,
}

fn list_entry(grant: &ProjectGrant) -> ProjectListEntry {
    ProjectListEntry { grant: grant.clone(), workflow_only: grant.workflow_only }
}

#[tauri::command]
pub fn project_list(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
) -> Vec<ProjectListEntry> {
    let s = state.lock().unwrap();
    s.grants.values().map(list_entry).collect()
}

#[tauri::command]
pub fn project_status(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    id: String,
) -> Result<ProjectStatus, String> {
    let s = state.lock().unwrap();
    let grant = s.grants.get(&id).ok_or("unknown project grant")?;
    if grant.revoked {
        return Err("project grant is revoked".to_string());
    }
    let root = grant.root.clone();

    let (cwd, _held) = validate_git_read_root(&s, &root)?;
    let is_git = run_workflow_git(&cwd, &["rev-parse", "--git-dir"]).is_ok();
    let (branch, head, ahead, behind) = if is_git {
        git_branch_info(&s, &root)?
    } else {
        (String::new(), String::new(), 0, 0)
    };
    let dirty_files = if is_git {
        git_status(&s, &root)?.len()
    } else {
        0
    };
    let worktrees = if is_git {
        git_worktree_list(&s, &root).unwrap_or_default()
    } else {
        Vec::new()
    };

    Ok(ProjectStatus {
        id: grant.id.clone(),
        name: grant.name.clone(),
        root: grant.root.clone(),
        is_git_repo: is_git,
        branch,
        head,
        dirty_files,
        ahead,
        behind,
        worktrees,
    })
}

#[tauri::command]
pub fn git_files(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
) -> Result<Vec<GitFileStatus>, String> {
    let s = state.lock().unwrap();
    git_status(&s, &root)
}

#[tauri::command]
pub fn git_log_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
    limit: usize,
) -> Result<Vec<GitLogEntry>, String> {
    let s = state.lock().unwrap();
    git_log(&s, &root, limit)
}

#[tauri::command]
pub fn git_diff_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
    staged: bool,
) -> Result<Vec<GitDiff>, String> {
    let s = state.lock().unwrap();
    git_diff(&s, &root, staged)
}

#[tauri::command]
pub fn git_branches_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
) -> Result<Vec<String>, String> {
    let s = state.lock().unwrap();
    git_branches(&s, &root)
}

#[tauri::command]
pub fn git_worktrees_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
) -> Result<Vec<GitWorktreeInfo>, String> {
    let s = state.lock().unwrap();
    git_worktree_list(&s, &root)
}

#[tauri::command]
pub fn git_create_worktree_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
    worktree_path: String,
    branch: String,
    create_branch: bool,
) -> Result<String, String> {
    let s = state.lock().unwrap();
    git_create_worktree(&s, &root, &worktree_path, &branch, create_branch)
}

#[tauri::command]
pub fn git_remove_worktree_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
    worktree_path: String,
) -> Result<String, String> {
    let s = state.lock().unwrap();
    git_remove_worktree(&s, &root, &worktree_path)
}

#[tauri::command]
pub fn git_create_branch_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
    branch: String,
    from: Option<String>,
) -> Result<String, String> {
    let s = state.lock().unwrap();
    git_create_branch(&s, &root, &branch, from.as_deref())
}

#[tauri::command]
pub fn git_checkout_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
    branch: String,
) -> Result<String, String> {
    let s = state.lock().unwrap();
    git_checkout(&s, &root, &branch)
}

#[tauri::command]
pub fn git_add_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
    paths: Vec<String>,
) -> Result<String, String> {
    let s = state.lock().unwrap();
    git_add(&s, &root, &paths)
}

pub(crate) fn push_branch_allowed(branch: &str) -> bool {
    branch.starts_with("paige/") && branch.len() >= 8 && git_sync::valid_branch(branch)
}

pub(crate) fn check_push_branch(branch: &str) -> Result<(), String> {
    if push_branch_allowed(branch) {
        Ok(())
    } else {
        Err(format!("Push refused: `{branch}` is not a paige/** development branch. Mainline and other refs are owner/lane governed."))
    }
}

/// Compare the newly created commit against the workflow's prior bound HEAD
/// and exact commit message before any binding is refreshed.
pub(crate) fn commit_matches(root: &str, parent: &str, child: &str, message: &str) -> Result<bool, String> {
    let cwd = std::fs::canonicalize(root).map_err(|error| format!("Path is inaccessible: {error}"))?;
    let parents = run_workflow_git(&cwd, &["rev-list", "--parents", "-n", "1", child])?;
    let fields: Vec<_> = parents.split_whitespace().collect();
    if fields.len() != 2 || fields[0] != child || fields[1] != parent {
        return Ok(false);
    }
    let body = run_workflow_git(&cwd, &["show", "-s", "--format=%B", child])?;
    let normalize = |text: &str| text.replace("\r\n", "\n").trim_end().to_string();
    Ok(normalize(&body) == normalize(message))
}

/// A primary checkout is the owner's working copy as well as a legitimate
/// Engineering root. Commits there stay on a named development branch so the
/// mainline ref is never modified by an agent turn; an isolated worktree keeps
/// its existing behavior. This is operation-specific, not a lane exclusion.
pub(crate) fn primary_commit_branch_allowed(branch: &str) -> bool {
    (branch.starts_with("paige/") || branch.starts_with("feature/"))
        && git_sync::valid_branch(branch)
}

/// RC23-P1 (owner: publishing is a ladder, not a permanent role limit).
/// Push the CURRENT branch to origin ONLY for paige/** development branches; every
/// other ref (main/master/release/codex/others) is refused HERE regardless of what
/// any surface exposes. Visibility is a second layer: owner config flag, default OFF.
/// An authorized primary checkout publishes under the same rules as a linked worktree.
/// Per-push native confirm arrives with the RC23 UI pass.
fn git_push_with_policy(state: &ProjectState, root: &str, enabled: bool) -> Result<String, String> {
    if !enabled {
        return Err("Publishing is disabled by owner configuration".into());
    }
    let cwd = validate_git_root(state, root)?;
    let branch = run_workflow_git(&cwd, &["rev-parse", "--abbrev-ref", "HEAD"])
        .map_err(|e| format!("Could not resolve the current branch: {e}"))?
        .trim().to_string();
    check_push_branch(&branch)?;
    let head = run_workflow_git(&cwd, &["rev-parse", "HEAD"])
        .map_err(|e| format!("No committed HEAD to publish: {e}"))?.trim().to_string();
    let out = run_workflow_git(&cwd, &["push", "origin", &format!("refs/heads/{branch}:refs/heads/{branch}")])
        .map_err(|e| format!("Publish failed: {e}"))?;
    Ok(format!("published {branch} @ {}{}", &head[..12.min(head.len())], if out.trim().is_empty() { "" } else { "\n" }))
}

#[tauri::command]
pub fn git_push_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
) -> Result<String, String> {
    let s = state.lock().unwrap();
    let enabled = crate::secrets::GatewayConfig::for_decisions().paige_push_enabled;
    git_push_with_policy(&s, &root, enabled)
}

#[tauri::command]
pub fn git_commit_cmd(
    state: tauri::State<std::sync::Mutex<ProjectState>>,
    root: String,
    message: String,
) -> Result<String, String> {
    let s = state.lock().unwrap();
    git_commit(&s, &root, &message)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn push_allowlist_is_paige_branches_only() {
        assert!(push_branch_allowed("paige/live-journey-174"));
        assert!(push_branch_allowed("paige/orchard-qualification"));
        for denied in ["main", "master", "release/rc22", "codex/ui-composition-1230", "paige/", "feature/paige-x", "paige/..", "HEAD"] {
            assert!(!push_branch_allowed(denied), "{denied} must never be pushable by PAIGE");
        }
    }


    #[test]
    fn primary_commit_branch_requires_development_namespace() {
        for allowed in ["paige/feature-x", "feature/cleanup-1", "paige/run-2026"] {
            assert!(primary_commit_branch_allowed(allowed), "{allowed} should be allowed");
        }
        for denied in ["main", "master", "HEAD", "release/rc25", "codex/work", "paige/", "feature/", "feature/../main", "paige/a b"] {
            assert!(!primary_commit_branch_allowed(denied), "{denied} must be refused on primary checkout");
        }
    }

    #[test]
    fn agent_git_push_requires_flag_paige_branch_and_works_on_primary_and_linked() {
        let dir = std::env::temp_dir().join(format!(
            "paige-agent-push-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let git = |cwd: &Path, args: &[&str]| -> String {
            let out = std::process::Command::new("git").current_dir(cwd)
                .args(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                       "-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null"])
                .args(args).output().unwrap();
            assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };
        git(&dir, &["init", "-q", "--bare", "-b", "main", "remote.git"]);
        git(&dir, &["init", "-q", "-b", "main", "primary"]);
        let primary = dir.join("primary");
        let remote = display_path(&dir.join("remote.git"));
        git(&primary, &["remote", "add", "origin", &remote]);
        std::fs::write(primary.join("lib.rs"), "pub fn one() -> i32 { 1 }\n").unwrap();
        git(&primary, &["add", "lib.rs"]);
        git(&primary, &["commit", "-qm", "one"]);
        git(&primary, &["checkout", "-q", "-b", "paige/primary-publish"]);
        let linked = dir.join("linked");
        let linked_arg = linked.to_str().unwrap();
        git(&primary, &["worktree", "add", "-q", "-b", "paige/linked", linked_arg]);
        let primary_root = primary.display().to_string();
        let linked_root = linked.display().to_string();
        let primary_state = inspection_fixture(&primary_root);
        let linked_state = inspection_fixture(&linked_root);
        let local_head = |root: &Path| git(root, &["rev-parse", "HEAD"]);

        let err = git_push_with_policy(&primary_state, &primary_root, false).unwrap_err();
        assert!(err.contains("disabled by owner configuration"));
        git_push_with_policy(&primary_state, &primary_root, true).unwrap();
        assert_eq!(
            git(&dir.join("remote.git"), &["rev-parse", "refs/heads/paige/primary-publish"]),
            local_head(&primary)
        );
        for denied in ["main", "master", "release/rc25", "feature/cleanup", "codex/work"] {
            if denied == "main" {
                git(&primary, &["checkout", "-q", "main"]);
            } else {
                git(&primary, &["checkout", "-q", "-b", denied]);
            }
            let err = git_push_with_policy(&primary_state, &primary_root, true).unwrap_err();
            assert!(err.contains("paige/**"), "{denied}: {err}");
        }
        let linked_head = local_head(&linked);
        let err = git_push_with_policy(&linked_state, &linked_root, false).unwrap_err();
        assert!(err.contains("disabled by owner configuration"));
        git_push_with_policy(&linked_state, &linked_root, true).unwrap();
        assert_eq!(
            git(&dir.join("remote.git"), &["rev-parse", "refs/heads/paige/linked"]),
            linked_head
        );
        git(&linked, &["checkout", "-q", "main"]);
        let err = git_push_with_policy(&linked_state, &linked_root, true).unwrap_err();
        assert!(err.contains("paige/**"), "{err}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn home_is_navigation_only_and_never_a_project() {
        let home = Path::new(r"\\?\C:\Users\Fictional");
        for denied in [r"\\?\C:\", r"\\?\C:\Users", r"\\?\C:\Users\Fictional", r"\\?\D:\"] {
            assert!(require_specific_project(Path::new(denied), home).is_err());
            assert!(require_home_child(Path::new(denied), home).is_err());
        }
    }

    #[cfg(windows)]
    #[test]
    fn home_picker_requires_a_real_component_boundary() {
        let home = Path::new(r"\\?\C:\Users\Fictional");
        for outside in [r"\\?\C:\Users\Fictional2\work", r"\\?\D:\work"] {
            assert!(require_home_child(Path::new(outside), home).is_err());
            assert!(require_specific_project(Path::new(outside), home).is_ok());
        }
        for child in [r"\\?\C:\Users\Fictional\work", r"\\?\C:\Users\Fictional\work\repo"] {
            assert!(require_home_child(Path::new(child), home).is_ok());
        }
    }

    #[test]
    fn project_state_is_authorized_rejects_unauthorized() {
        let _scope = crate::secrets::scope_test_config_dir("project_state_is_authorized_rejects_unauthorized");
        let state = ProjectState::new();
        let tmp = std::env::temp_dir().join("paige-project-test-unauthorized");
        assert!(!state.is_authorized(&tmp));
    }

    #[test]
    fn project_state_authorized_roots_empty() {
        let _scope = crate::secrets::scope_test_config_dir("project_state_authorized_roots_empty");
        let state = ProjectState::new();
        assert!(state.authorized_roots().is_empty());
    }

    #[test]
    fn rejects_a_sibling_whose_name_starts_with_an_authorized_root() {
        let _scope = crate::secrets::scope_test_config_dir("rejects_a_sibling_whose_name_starts_with_an_authorized_root");
        let mut state = ProjectState::new();
        let base = std::env::temp_dir();
        state.grants.insert("fixture".into(), ProjectGrant {
            id: "fixture".into(), name: "Fixture".into(),
            root: display_path(&base.join("paige-boundary-project")), granted_at: 0, revoked: false,
            workflow_only: false,
            workflow_identity: None,
        });
        assert!(!state.is_authorized(&base.join("paige-boundary-project-other")));
    }

#[test]
    fn worktree_branch_sanitizer_rejects_unsafe_names() {
        assert!(sanitize_worktree_branch("feature/paige-run-1").is_ok());
        assert!(sanitize_worktree_branch("").is_err());
        assert!(sanitize_worktree_branch("../escape").is_err());
        assert!(sanitize_worktree_branch("-credential-helper").is_err());
        assert!(sanitize_worktree_branch("bad name").is_err());
        assert!(sanitize_worktree_branch("a".repeat(80).as_str()).is_err());
        assert_eq!(sanitize_worktree_branch("  fix/login  ").unwrap(), "fix/login");
    }

    #[test]
    fn validate_git_root_rejects_unauthorized() {
        let _scope = crate::secrets::scope_test_config_dir("validate_git_root_rejects_unauthorized");
        let state = ProjectState::new();
        let tmp = std::env::temp_dir();
        let tmp_str = tmp.to_string_lossy().to_string();
        assert!(validate_git_root(&state, &tmp_str).is_err());
    }

    #[test]
    fn read_only_git_requires_exact_workflow_folder_and_live_scope() {
        let _scope = crate::secrets::scope_test_config_dir("workflow_read_scope");
        let folder = crate::secrets::config_dir().unwrap().join("fixture");
        std::fs::create_dir(&folder).unwrap();
        let folder = std::fs::canonicalize(folder).unwrap();
        let held = crate::broker::hold_project_directory(&folder).unwrap();
        let identity = FolderIdentity::read(&held).unwrap();
        let mut state = ProjectState { grants: HashMap::new(), next_id: 1, store_unsupported: false };
        let root = display_path(&folder);
        register_project(&mut state, "Chat Folder".into(), root.clone(), Some(identity.clone()));
        assert!(validate_git_root(&state, &root).is_err());
        assert!(checked_workflow_folder(&folder, Some(&identity), |_| Ok(())).is_ok());
        assert!(checked_workflow_folder(&folder, Some(&identity), |_| Err("revoked".into())).is_err());
        // Production validation denies the uninitialized scope in this test process.
        assert!(validate_git_read_root(&state, &root).is_err());
        assert!(validate_workflow_git_root(&state, &root).is_err());
        let other = folder.join("different");
        std::fs::create_dir(&other).unwrap();
        assert!(checked_workflow_folder(&other, Some(&identity), |_| panic!("different folder")).is_err());
        assert!(validate_git_read_root(&state, &display_path(&other)).is_err());
    }

    #[test]
    fn workflow_revocation_and_stop_preserve_independent_git_grants() {
        let mut state = ProjectState { grants: HashMap::new(), next_id: 1, store_unsupported: false };
        let identity: FolderIdentity = serde_json::from_str(
            r#"{"volume":1,"file":[1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"created":1}"#
        ).unwrap();
        let one = register_project(&mut state, "one".into(), "one".into(), Some(identity.clone()));
        let two = register_project(&mut state, "two".into(), "two".into(), Some(identity));
        let explicit = register_project(&mut state, "explicit".into(), "explicit".into(), None);
        prune_workflows(&mut state, false, |g| g.id == two.id);
        assert!(!state.grants.contains_key(&one.id));
        assert!(state.grants.contains_key(&two.id));
        prune_workflows(&mut state, true, |_| panic!());
        assert_eq!(state.grants.len(), 1);
        assert!(state.grants.contains_key(&explicit.id));
    }

    #[test]
    fn read_only_git_validation_rejects_revoked_and_unknown_roots() {
        let folder = std::env::temp_dir().join("paige-read-git-revoked");
        std::fs::create_dir_all(&folder).unwrap();
        let mut state = ProjectState { grants: HashMap::new(), next_id: 1, store_unsupported: false };
        let root = display_path(&folder);
        state.grants.insert("r".into(), ProjectGrant {
            id: "r".into(), name: "Revoked".into(),
            root: root.clone(), granted_at: 1, revoked: true, workflow_only: true,
            workflow_identity: None,
        });
        assert!(validate_git_read_root(&state, &root).is_err(), "revoked roots stay unauthorized");
        let clean = ProjectState { grants: HashMap::new(), next_id: 1, store_unsupported: false };
        assert!(validate_git_read_root(&clean, &root).is_err(), "unknown roots stay unauthorized");
        let _ = std::fs::remove_dir(&folder);
    }

    #[test]
    fn read_only_git_validation_accepts_workflow_only_pinned_roots() {
        // Merge adaptation: an owner-granted Git project remains readable, while a
        // workflow-only row without a verified live FolderIdentity now fails closed
        // (Codex workspace90). The live-identity path is covered by
        // read_only_git_requires_exact_workflow_folder_and_live_scope.
        let folder = std::env::temp_dir().join("paige-read-git-boundary");
        let workflow_folder = std::env::temp_dir().join("paige-read-git-workflow-boundary");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(&workflow_folder).unwrap();
        let root = display_path(&folder);
        let workflow_root = display_path(&workflow_folder);
        let mut state = ProjectState { grants: HashMap::new(), next_id: 1, store_unsupported: false };
        state.grants.insert("p".into(), ProjectGrant {
            id: "p".into(), name: "Owner Project".into(),
            root: root.clone(), granted_at: 1, revoked: false, workflow_only: false,
            workflow_identity: None,
        });
        assert!(validate_git_read_root(&state, &root).is_ok());
        state.grants.insert("w".into(), ProjectGrant {
            id: "w".into(), name: "Unverified Workflow Folder".into(),
            root: workflow_root.clone(), granted_at: 1, revoked: false, workflow_only: true,
            workflow_identity: None,
        });
        assert!(validate_git_root(&state, &workflow_root).is_err());
        assert!(validate_git_read_root(&state, &workflow_root).is_err(),
            "workflow-only rows require a verified live folder identity");
        let _ = std::fs::remove_dir(&folder);
        let _ = std::fs::remove_dir(&workflow_folder);
    }

    #[test]
    fn run_git_returns_error_for_bad_command() {
        let tmp = std::env::temp_dir();
        assert!(run_git(&tmp, &["--invalid-flag"]).is_err());
    }

    #[test]
    fn project_store_round_trips_grants() {
        let path = std::env::temp_dir().join("paige-project-store-roundtrip.json");
        let _ = std::fs::remove_file(&path);
        let mut state = ProjectState { grants: HashMap::new(), next_id: 7, store_unsupported: false };
        state.grants.insert("proj-7".into(), ProjectGrant {
            id: "proj-7".into(), name: "My Project".into(),
            root: "C:\\repo".into(), granted_at: 42, revoked: false, workflow_only: false,
            workflow_identity: None,
        });
        save_state(&state, &path).unwrap();
        let loaded = load_state(&path).expect("store should load");
        assert_eq!(loaded.next_id, 7);
        assert_eq!(loaded.grants["proj-7"].name, "My Project");
        assert_eq!(loaded.grants["proj-7"].root, "C:\\repo");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn project_store_rejects_unsupported_versions_without_deleting_them() {
        let path = std::env::temp_dir().join("paige-project-store-version.json");
        std::fs::write(&path, br#"{"version":99,"next_id":2,"grants":[]}"#).unwrap();
        assert!(load_state(&path).is_none());
        assert!(path.exists(), "an unsupported store must not be deleted");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn project_rename_only_changes_the_display_name() {
        let mut state = ProjectState { grants: HashMap::new(), next_id: 1, store_unsupported: false };
        state.grants.insert("proj-1".into(), ProjectGrant {
            id: "proj-1".into(), name: "Old Name".into(),
            root: "C:\\repo".into(), granted_at: 1, revoked: false, workflow_only: false,
            workflow_identity: None,
        });
        let grant = state.rename("proj-1", "  New Name  ").unwrap();
        assert_eq!(grant.name, "New Name");
        assert_eq!(state.grants["proj-1"].root, "C:\\repo", "rename must not move the folder");
        assert_eq!(state.grants["proj-1"].granted_at, 1, "rename must not re-grant authority");
        assert!(state.rename("proj-1", "   ").is_err(), "blank names are rejected");
    }

    #[test]
    fn project_remove_deletes_only_the_list_entry() {
        let mut state = ProjectState { grants: HashMap::new(), next_id: 1, store_unsupported: false };
        state.grants.insert("proj-1".into(), ProjectGrant {
            id: "proj-1".into(), name: "Keep On Disk".into(),
            root: "C:\\repo".into(), granted_at: 1, revoked: false, workflow_only: false,
            workflow_identity: None,
        });
        state.remove("proj-1").unwrap();
        assert!(!state.grants.contains_key("proj-1"), "the PAIGE list entry is removed");
        assert!(state.remove("proj-1").is_err(), "removing twice is an error");
    }

    #[test]
    fn project_list_reports_workflow_scope_without_changing_stored_grants() {
        for workflow_only in [true, false] {
            let grant = ProjectGrant {
                id: "p".into(), name: "Folder".into(), root: "C:\\Folder".into(),
                granted_at: 1, revoked: false, workflow_only,
                workflow_identity: None,
            };
            let stored = serde_json::to_value(&grant).unwrap();
            assert!(stored.get("workflow_only").is_none());
            let mut listed = serde_json::to_value(list_entry(&grant)).unwrap();
            assert_eq!(listed["workflow_only"].as_bool(), Some(workflow_only));
            listed.as_object_mut().unwrap().remove("workflow_only");
            assert_eq!(listed, stored);
        }
    }

    #[test]
    fn workflow_only_grants_are_never_persisted_as_authorized() {
        let path = std::env::temp_dir().join("paige-project-store-workflow-only.json");
        let _ = std::fs::remove_file(&path);
        let mut state = ProjectState { grants: HashMap::new(), next_id: 2, store_unsupported: false };
        state.grants.insert("proj-w".into(), ProjectGrant {
            id: "proj-w".into(), name: "Chat Folder".into(),
            root: "C:\\chat-opened-folder".into(), granted_at: 1, revoked: false, workflow_only: true,
            workflow_identity: None,
        });
        state.grants.insert("proj-p".into(), ProjectGrant {
            id: "proj-p".into(), name: "Owner Project".into(),
            root: "C:\\owner-project".into(), granted_at: 1, revoked: false, workflow_only: false,
            workflow_identity: None,
        });
        save_state(&state, &path).unwrap();
        let loaded = load_state(&path).expect("store should load");
        assert!(!loaded.grants.contains_key("proj-w"), "session-scoped chat folders must not be persisted");
        assert!(loaded.grants.contains_key("proj-p"), "owner-granted projects persist");
        let chat_root = std::path::Path::new("C:\\chat-opened-folder");
        assert!(!loaded.is_authorized(chat_root), "a restarted store can never authorize a chat-opened folder");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn an_unreadable_store_is_preserved_by_load() {
        let path = std::env::temp_dir().join("paige-project-store-unreadable.json");
        std::fs::write(&path, b"not a projects store at all").unwrap();
        // Simulate the load path new() takes for a present, unreadable store:
        // load refuses, and the original bytes stay on disk untouched.
        assert!(load_state(&path).is_none(), "an unreadable store must not load");
        let preserved = std::fs::read_to_string(&path).unwrap();
        assert_eq!(preserved, "not a projects store at all", "the unreadable store is never modified by loading");
        let _ = std::fs::remove_file(&path);
    }
}

/// One approved operation on one linked worktree, one branch and one destination.
/// No renderer command. Only the native Build approval path consumes a Plan.
pub(crate) mod git_sync {
    use super::{ProjectState, WorktreeIdentity, display_path};
    use std::{
        io::Read,
        path::{Path, PathBuf},
        process::{Command, Stdio},
        sync::atomic::{AtomicBool, Ordering},
        thread,
        time::{Duration, Instant},
    };

    #[derive(Clone, Debug, PartialEq, Eq)]
    pub(crate) struct Plan {
        root: PathBuf,
        identity: WorktreeIdentity,
        action: String,
        alias: String,
        url: String,
        branch: String,
    }

    fn command(root: &Path) -> Command {
        #[cfg(windows)]
        let mut cmd = Command::new(r"C:\Program Files\Git\cmd\git.exe");
        #[cfg(not(windows))]
        let mut cmd = Command::new("git");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        for (k, _) in std::env::vars_os() {
            if k.to_string_lossy().to_ascii_uppercase().starts_with("GIT_") {
                cmd.env_remove(k);
            }
        }
        // Do not inherit model-facing shell settings, user rewrites or
        // automatically authenticate through interactive credential prompts.
        cmd.current_dir(root)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env(
                "GIT_CONFIG_GLOBAL",
                if cfg!(windows) { "NUL" } else { "/dev/null" },
            )
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GCM_INTERACTIVE", "never")
            .env(
                "GIT_ALLOW_PROTOCOL",
                if cfg!(test) { "file" } else { "https" },
            )
            .args([
                "--no-pager",
                "--no-optional-locks",
                "--no-lazy-fetch",
                "--no-replace-objects",
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "core.fsmonitor=false",
                "-c",
                "gc.auto=0",
                "-c",
                "maintenance.auto=false",
                "-c",
                "http.followRedirects=false",
                "-c",
                "credential.helper=",
                "-c",
                "credential.interactive=false",
                "-c",
                "fetch.prune=false",
                "-c",
                "fetch.pruneTags=false",
                "-c",
                "push.followTags=false",
                "-c",
                "push.gpgSign=false",
                "-c",
                "commit.gpgSign=false",
            ]);
        #[cfg(all(windows, not(test)))]
        cmd.args([
            "-c",
            "credential.helper=manager",
            "-c",
            "http.sslBackend=schannel",
        ]);
        cmd
    }

    pub(super) fn worktree_records(root: &Path, cancel: &AtomicBool) -> Result<String,String> {
        git(root, &["worktree","list","--porcelain","-z"], cancel)
    }

    // Local path discovery only. No model-supplied flags, pathspec magic or shell.
    pub(crate) fn source_paths(root: &Path, prefix: &str, cancel: &AtomicBool) -> Result<String,String> {
        let top = git(root, &["rev-parse", "--show-toplevel"], cancel)?;
        if std::fs::canonicalize(top).ok().as_deref() != Some(root) {
            return Err("Select the repository root for source discovery.".into());
        }
        let mut args = vec!["--literal-pathspecs","ls-files","-z","--cached","--others","--exclude-standard","--"];
        if !prefix.is_empty() { args.push(prefix); }
        git_bounded(root, &args, cancel, 2 * 1024 * 1024)
            .map_err(|_| "Source enumeration did not complete. Try a narrower folder.".into())
    }

    const STOP: &str = "Git did not finish. Check local and remote refs before retrying.";
    fn git(root: &Path, args: &[&str], cancel: &AtomicBool) -> Result<String, String> {
        git_bounded(root, args, cancel, 65536)
    }

    fn git_bounded(root: &Path, args: &[&str], cancel: &AtomicBool, limit: usize) -> Result<String, String> {
        if cancel.load(Ordering::Acquire) {
            return Err(STOP.into());
        }
        let mut child = command(root)
            .args(args)
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|_| "Could not start Git for this worktree.")?;
        let mut stream = child.stdout.take().ok_or(STOP)?;
        let (tx, rx) = std::sync::mpsc::channel();
        thread::spawn(move || {
            let mut bytes = Vec::new();
            if stream.by_ref().take(limit as u64 + 1).read_to_end(&mut bytes).is_ok() && bytes.len() <= limit {
                let _ = tx.send(bytes);
            }
        });
        let start = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(s)) if s.success() => break,
                Ok(Some(_)) => return Err(STOP.into()),
                Ok(None)
                    if !cancel.load(Ordering::Acquire)
                        && start.elapsed() < Duration::from_secs(45) =>
                {
                    thread::sleep(Duration::from_millis(15));
                    continue;
                }
                _ => {
                    #[cfg(windows)]
                    {
                        use std::os::windows::process::CommandExt;
                        let _ = Command::new(r"C:\Windows\System32\taskkill.exe")
                            .creation_flags(0x08000000)
                            .args(["/PID", &child.id().to_string(), "/T", "/F"])
                            .output();
                    }
                    let _ = child.kill();
                    let _ = child.try_wait();
                    return Err(STOP.into());
                }
            }
        }
        let bytes = rx.recv_timeout(Duration::from_secs(1)).map_err(|_| STOP)?;
        String::from_utf8(bytes)
            .map(|v| v.trim_end_matches(['\r', '\n']).to_owned())
            .map_err(|_| STOP.into())
    }

    fn safe(name: &str) -> bool {
        !name.is_empty()
            && name.len() <= 128
            && !name.starts_with(['-', '.'])
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    }
    pub(crate) fn valid_branch(name: &str) -> bool {
        name.len() <= 200 && !name.eq_ignore_ascii_case("HEAD") && !oid(name)
            && name.split('/').all(|part| safe(part) && !part.contains("..")
                && !part.ends_with('.') && !part.to_ascii_lowercase().ends_with(".lock"))
    }
    fn approved_url(url: &str) -> bool {
        #[cfg(test)]
        if Path::new(url).is_absolute() && Path::new(url).is_dir() {
            return true;
        }
        let Some(path) = url.strip_prefix("https://github.com/") else {
            return false;
        };
        path.split('/').count() == 2 && path.split('/').all(safe)
    }
    fn oid(s: &str) -> bool {
        matches!(s.len(), 40 | 64) && s.bytes().all(|c| c.is_ascii_hexdigit())
    }

    #[cfg(test)]
    pub(crate) fn prepare(
        state: &ProjectState,
        root: &str,
        action: &str,
        remote: Option<&str>,
        branch: Option<&str>,
    ) -> Result<Plan, String> {
        inspect(state, root, action, remote, branch, &AtomicBool::new(false))
    }

    pub(crate) fn inspect(
        state: &ProjectState,
        root: &str,
        action: &str,
        remote: Option<&str>,
        branch: Option<&str>,
        cancel: &AtomicBool,
    ) -> Result<Plan, String> {
        let alias = remote.unwrap_or("origin");
        if !matches!(action, "git_fetch" | "git_pull" | "git_push" | "git_create_branch" | "check_branch") || !safe(alias) {
            return Err("Select a configured remote.".into());
        }
        let cwd = super::validate_git_root(state, root).map_err(|_|
            "Use Add project to authorize this project or worktree, then select it in the chat.")?;
        let read = |args: &[&str]| git(&cwd, args, cancel);
        // Verify exact top-level and linked identity with bounded, isolated processes.
        let fields = read(&[
            "rev-parse",
            "--path-format=absolute",
            "--show-toplevel",
            "--absolute-git-dir",
            "--git-common-dir",
            "HEAD",
        ])?;
        let fields: Vec<_> = fields.lines().collect();
        let [top, dir, common, head] = fields.as_slice() else {
            return Err("Select a linked worktree.".into());
        };
        let canon =
            |p: &str| std::fs::canonicalize(p).map_err(|_| "Worktree identity is unavailable.");
        let identity = WorktreeIdentity {
            git_dir: canon(dir)?,
            common_dir: canon(common)?,
            head: head.to_string(),
        };
        let local_branch_action = matches!(action, "git_create_branch" | "check_branch");
        let primary_allowed = local_branch_action || action == "git_push";
        let linked = identity
            .git_dir
            .starts_with(identity.common_dir.join("worktrees"));
        let primary = identity.is_primary_checkout();
        if canon(top)? != cwd
            || !(linked || (primary && primary_allowed))
            || !oid(head)
            || display_path(&cwd).chars().any(char::is_control)
        {
            return Err(if primary_allowed {
                "Select the root of an authorized Git project or linked worktree.".into()
            } else {
                "Select the root of an authorized linked worktree.".into()
            });
        }
        let keys = read(&["config", "--show-scope", "--name-only", "--list"])?;
        if keys
            .lines()
            .filter(|line| !line.starts_with("command\t"))
            .map(|line| line.split_once('\t').map_or(line, |(_, k)| k))
            .any(|key| {
                [
                    "url.",
                    "filter.",
                    "include.",
                    "includeif.",
                    "remote.pushdefault",
                    "http.",
                    "credential.",
                    "core.sshcommand",
                    "core.gitproxy",
                    "core.hookspath",
                    "core.fsmonitor",
                    "core.attributesfile",
                    "core.askpass",
                    "core.alternaterefscommand",
                    "merge.",
                    "submodule.",
                    "push.",
                    "fetch.",
                    "gpg.",
                    "protocol.",
                    "maintenance.",
                ]
                .iter()
                .any(|prefix| key.to_ascii_lowercase().starts_with(prefix))
            })
        {
            return Err(
                "This repository uses custom Git configuration. Review it before synchronizing."
                    .into(),
            );
        }
        let name = read(&["symbolic-ref", "--quiet", "HEAD"])?;
        let current = name
            .strip_prefix("refs/heads/")
            .ok_or("Choose a checked-out branch.")?;
        if current.len() > 200
            || !current.split('/').all(safe)
            || branch.is_some_and(|b| b != current)
        {
            return Err("Only the currently checked-out branch can be synchronized.".into());
        }
        if action == "git_push" {
            super::check_push_branch(current)?;
        }
        let url = if matches!(action,"git_create_branch"|"check_branch") {
            String::new()
        } else {
            let url = read(&["config", "--get-all", &format!("remote.{alias}.url")])?;
            if !approved_url(&url)
                || read(&["remote", "get-url", "--all", alias])? != url
                || read(&["remote", "get-url", "--push", "--all", alias])? != url
            {
                return Err(
                    "Select one configured HTTPS GitHub repository with matching fetch and push URLs."
                        .into(),
                );
            }
            url
        };
        if matches!(action, "git_pull" | "git_create_branch")
            && (!read(&[
                "status",
                "--porcelain",
                "--untracked-files=normal",
                "--ignore-submodules=none",
            ])?
            .is_empty()
                || [
                    "MERGE_HEAD",
                    "REBASE_HEAD",
                    "CHERRY_PICK_HEAD",
                    "REVERT_HEAD",
                    "rebase-merge",
                    "rebase-apply",
                    "sequencer",
                    "index.lock",
                ]
                .iter()
                .any(|f| identity.git_dir.join(f).exists()))
        {
            return Err(
                "Finish pending Git operations and preserve local changes before changing branches or pulling.".into(),
            );
        }
        Ok(Plan {
            root: cwd,
            identity,
            action: action.into(),
            alias: alias.into(),
            url,
            branch: current.into(),
        })
    }

    impl Plan {
        pub(crate) fn local_status(&self, cancel: &AtomicBool) -> Result<String, String> {
            let dirty = !git(
                &self.root,
                &[
                    "status",
                    "--porcelain",
                    "--untracked-files=normal",
                    "--ignore-submodules=none",
                ],
                cancel,
            )?
            .is_empty();
            let track = format!("refs/remotes/{}/{}", self.alias, self.branch);
            // A missing ref is normal before the first fetch. A failed or cancelled
            // command must never masquerade as a completed inspection.
            let refs = git(&self.root, &["for-each-ref", "--format=%(refname) %(objectname)", &track], cancel)?;
            let recent = refs.lines().filter_map(|row|row.split_once(' '))
                .find_map(|(name, hash)| (name == track && oid(hash)).then_some(hash))
                .unwrap_or("unavailable");
            if cancel.load(Ordering::Acquire) { return Err(STOP.into()); }
            Ok(format!(
                "Branch {} · {}\nLocal HEAD: {}\nLast local record of {}: {}",
                self.branch,
                if dirty { "changes present" } else { "clean" },
                self.identity.head,
                track,
                recent
            ))
        }

        pub(crate) fn summary(&self) -> String {
            let effect = match self.action.as_str() {
                "git_push" => "Publish this commit and its history to the remote branch",
                "git_pull" => "Fetch the remote branch and fast-forward this clean worktree",
                _ => "Download the remote branch and update its tracking ref",
            };
            format!(
                "{effect}\nWorktree: {}\nRemote: {} ({})\nBranch: {}\nLocal HEAD: {}",
                display_path(&self.root),
                self.url,
                self.alias,
                self.branch,
                self.identity.head
            )
        }
        pub(crate) fn branch_summary(&self, name: &str) -> String {
            format!(
                "Create and switch to a new local branch. Nothing will be published.\nWorktree: {}\nFrom: {}\nAt: {}\nNew branch: {}",
                display_path(&self.root), self.branch, self.identity.head, name
            )
        }

        fn recheck(&self, state: &ProjectState, cancel: &AtomicBool) -> Result<(), String> {
            let now = inspect(
                state, &display_path(&self.root), &self.action,
                Some(&self.alias), Some(&self.branch), cancel,
            )?;
            if now != *self {
                return Err("Git state changed. Review it again before continuing.".into());
            }
            Ok(())
        }

        pub(crate) fn create(
            &self, state: &ProjectState, name: &str, cancel: &AtomicBool,
        ) -> Result<String, String> {
            if self.action != "git_create_branch" || !valid_branch(name) {
                return Err("Choose a valid new local branch name.".into());
            }
            self.recheck(state, cancel)?;
            git(&self.root, &["check-ref-format", "--branch", name], cancel)?;
            // -b refuses an existing branch. Never reset, discard or stash a user's work.
            git(&self.root, &["checkout", "--no-track", "--no-recurse-submodules",
                "--no-overwrite-ignore", "-b", name, &self.identity.head], cancel)
                .map_err(|_| "Branch switch unconfirmed. Inspect local Git status before retrying.")?;
            self.check_created(state, name, cancel)?;
            Ok(format!("Verified local branch {name} at {}.", self.identity.head))
        }

        pub(crate) fn check_created(
            &self, state: &ProjectState, name: &str, cancel: &AtomicBool,
        ) -> Result<(), String> {
            if self.action != "git_create_branch" || !valid_branch(name) || name == self.branch {
                return Err("The requested branch does not match this operation.".into());
            }
            let mut expected = self.clone();
            expected.branch = name.to_owned();
            expected.recheck(state, cancel)
        }
        pub(crate) fn check_after_edit(&self,state:&ProjectState,name:&str,cancel:&AtomicBool)->Result<(),String>{
            let mut expected=self.clone();
            expected.action="check_branch".into();
            expected.branch=name.into();
            expected.recheck(state,cancel)
        }

        pub(crate) fn execute(
            &self,
            state: &ProjectState,
            cancel: &AtomicBool,
        ) -> Result<String, String> {
            if matches!(self.action.as_str(),"git_create_branch"|"check_branch") {
                return Err("Branch creation requires a reviewed branch name.".into());
            }
            let check = || self.recheck(state, cancel);
            check()?;
            let run = |args: &[&str]| git(&self.root, args, cancel);
            let reference = format!("refs/heads/{}", self.branch);
            let track = format!("refs/remotes/{}/{}", self.alias, self.branch);
            let head = &self.identity.head;
            if self.action == "git_push" {
                run(&[
                    "push",
                    "--porcelain",
                    "--no-recurse-submodules",
                    "--",
                    &self.url,
                    &format!("{head}:{reference}"),
                ])?;
                let after = run(&[
                    "ls-remote",
                    "--exit-code",
                    "--refs",
                    "--",
                    &self.url,
                    &reference,
                ])?;
                if after != format!("{head}\t{reference}") {
                    return Err(STOP.into());
                }
                return Ok(format!("Verified remote branch {} at {head}.", self.branch));
            }
            run(&[
                "fetch",
                "--no-tags",
                "--no-recurse-submodules",
                "--no-write-fetch-head",
                "--no-prune",
                "--",
                &self.url,
                &format!("{reference}:{track}"),
            ])?;
            let target = run(&["rev-parse", "--verify", &track])?;
            if !oid(&target) {
                return Err(STOP.into());
            }
            if self.action == "git_fetch" {
                return Ok(format!("Verified {track} at {target}."));
            }
            check().map_err(
                |_| "Tracking ref updated. Worktree changed before fast-forward. Check Git status.",
            )?;
            run(&["merge-base","--is-ancestor",head,&target])
                .map_err(|_|"Tracking ref updated. Cannot fast-forward without replacing local history. Inspect Git status.")?;
            run(&[
                "merge",
                "--ff-only",
                "--no-autostash",
                "--no-overwrite-ignore",
                "--no-edit",
                &target,
            ])?;
            if run(&["rev-parse", "HEAD"])? != target
                || run(&["symbolic-ref", "HEAD"])? != reference
            {
                return Err(STOP.into());
            }
            Ok(format!(
                "Verified fast-forward of {} from {head} to {target}.",
                self.branch
            ))
        }
    }

    #[cfg(test)]
    mod tests {
        use super::super::ProjectGrant;
        use super::*;
        struct Fixture {
            dir: PathBuf,
            state: ProjectState,
            root: String,
            remote: String,
        }
        impl Drop for Fixture {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.dir);
            }
        }
        fn run(path: &Path, args: &[&str]) -> String {
            let output = command(path)
                .args([
                    "-c",
                    "user.name=Fixture",
                    "-c",
                    "user.email=fixture@example.invalid",
                    "-c",
                    "commit.gpgSign=false",
                ])
                .args(args)
                .stderr(Stdio::piped())
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{args:?}: {}",
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8(output.stdout).unwrap().trim().into()
        }
        fn commit(path: &Path, value: &str) -> String {
            std::fs::write(path.join("fixture.txt"), value).unwrap();
            run(path, &["add", "fixture.txt"]);
            run(path, &["commit", "-qm", value]);
            run(path, &["rev-parse", "HEAD"])
        }
        impl Fixture {
            fn new() -> Self {
                let dir = std::env::temp_dir().join(format!(
                    "paige-gitsync-{}-{}",
                    std::process::id(),
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap()
                        .as_nanos()
                ));
                std::fs::create_dir(&dir).unwrap();
                run(
                    &dir,
                    &["init", "-q", "--bare", "-b", "paige/feature", "remote.git"],
                );
                run(&dir, &["init", "-q", "-b", "main", "parent"]);
                let parent = dir.join("parent");
                let remote = display_path(&dir.join("remote.git"));
                let root = display_path(&dir.join("linked"));
                run(&parent, &["remote", "add", "origin", &remote]);
                commit(&parent, "one");
                run(&parent, &["worktree", "add", "-q", "-b", "paige/feature", &root]);
                run(&parent, &["push", "origin", "main:paige/feature"]);
                let grant = ProjectGrant {
                    id: "scope".into(),
                    name: "Fixture".into(),
                    root: root.clone(),
                    granted_at: 1,
                    revoked: false,
                    workflow_only: false,
                    workflow_identity: None,
                };
                let state = ProjectState {
                    grants: [("scope".into(), grant)].into(),
                    next_id: 2,
                    store_unsupported: false,
                };
                Self {
                    dir,
                    state,
                    root,
                    remote,
                }
            }
            fn plan(&self, name: &str) -> Result<Plan, String> {
                prepare(&self.state, &self.root, name, None, Some("paige/feature"))
            }
            fn advance(&self) -> String {
                let parent = self.dir.join("parent");
                let sha = commit(&parent, "two");
                run(&parent, &["push", "origin", "main:paige/feature"]);
                sha
            }
        }

        #[test]
        fn linked_sync_round_trip() {
            let f = Fixture::new();
            let cancel = AtomicBool::new(false);
            let root = Path::new(&f.root);
            let old = run(root, &["rev-parse", "HEAD"]);
            run(root, &["tag", "feature"]);
            assert!(inspect(&f.state,&f.root,"git_fetch",None,None,&AtomicBool::new(true)).is_err());
            let status = f.plan("git_fetch").unwrap();
            assert!(status.local_status(&AtomicBool::new(true)).is_err());
            assert!(status.local_status(&cancel).unwrap().contains(&old));
            let next = f.advance();
            f.plan("git_fetch")
                .unwrap()
                .execute(&f.state, &cancel)
                .unwrap();
            assert_eq!(
                run(root, &["rev-parse", "refs/remotes/origin/paige/feature"]),
                next
            );
            assert_eq!(run(root, &["rev-parse", "HEAD"]), old);
            f.plan("git_pull")
                .unwrap()
                .execute(&f.state, &cancel)
                .unwrap();
            assert_eq!(run(root, &["rev-parse", "HEAD"]), next);
            assert_eq!(
                std::fs::read_to_string(root.join("fixture.txt")).unwrap(),
                "two"
            );
            let head = commit(root, "three");
            let plan = prepare(&f.state, &f.root, "git_push", None, None).unwrap();
            assert!(plan.summary().contains(&head));
            plan.execute(&f.state, &cancel).unwrap();
            assert_eq!(
                run(Path::new(&f.remote), &["rev-parse", "refs/heads/paige/feature"]),
                head
            );
            assert_eq!(run(root, &["rev-parse", "refs/tags/feature"]), old);

            // Local branching must also work without a remote or a fixed namespace.
            run(root, &["remote", "remove", "origin"]);
            for bad in ["HEAD", "", "-B", "topic/../new", "foo..bar", "topic/.hidden", "a.lock", "foo.", "a b"] {
                assert!(!valid_branch(bad));
            }
            assert!(f.plan("check_branch").unwrap().local_status(&cancel).unwrap().contains(&head));
            let first = f.plan("git_create_branch").unwrap();
            assert!(first.branch_summary("fix/vision").contains(&head));
            assert!(first.execute(&f.state, &cancel).is_err());
            assert!(first.create(&f.state, "cancelled", &AtomicBool::new(true)).is_err());
            first.create(&f.state, "fix/vision", &cancel).unwrap();
            first.check_created(&f.state, "fix/vision", &cancel).unwrap();
            assert!(first.create(&f.state, "stale", &cancel).is_err());
            let second = prepare(&f.state, &f.root, "git_create_branch", None, None).unwrap();
            assert!(second.create(&f.state, "paige/feature", &cancel).is_err());
            second.create(&f.state, "experiment", &cancel).unwrap();
            assert!(first.check_created(&f.state, "fix/vision", &cancel).is_err());
            let third = prepare(&f.state, &f.root, "git_create_branch", None, None).unwrap();
            std::fs::write(root.join("draft.txt"), "keep").unwrap();
            assert!(third.create(&f.state, "dirty", &cancel).is_err());
            assert_eq!(std::fs::read_to_string(root.join("draft.txt")).unwrap(), "keep");
            assert_eq!(run(root, &["symbolic-ref", "HEAD"]), "refs/heads/experiment");
            assert_eq!(run(root, &["rev-parse", "HEAD"]), head);
        }

        #[test]
        fn primary_checkout_push_uses_paige_allowlist_and_fetch_pull_stay_linked_only() {
            let dir = std::env::temp_dir().join(format!(
                "paige-primary-gitsync-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            run(&dir, &["init", "-q", "--bare", "-b", "paige/primary-publish", "remote.git"]);
            run(&dir, &["init", "-q", "-b", "paige/primary-publish", "primary"]);
            let primary = dir.join("primary");
            let remote = display_path(&dir.join("remote.git"));
            run(&primary, &["remote", "add", "origin", &remote]);
            commit(&primary, "one");
            let root = display_path(&primary);
            let grant = ProjectGrant {
                id: "primary".into(),
                name: "Fixture".into(),
                root: root.clone(),
                granted_at: 1,
                revoked: false,
                workflow_only: false,
                // Merge adaptation: Codex G-6/workspace90 added workflow_identity to ProjectGrant.
                workflow_identity: None,
            };
            let state = ProjectState {
                grants: [("primary".into(), grant)].into(),
                next_id: 2,
                store_unsupported: false,
            };
            let plan = prepare(&state, &root, "check_branch", None, Some("paige/primary-publish")).unwrap();
            assert_eq!(plan.branch, "paige/primary-publish");
            assert!(prepare(&state, &root, "git_create_branch", None, None).is_ok(),
                "primary checkout must support the local branch lifecycle");
            for remote in ["git_fetch", "git_pull"] {
                assert!(prepare(&state, &root, remote, None, None).is_err(),
                    "{remote} must remain limited to linked worktrees");
            }
            let head = run(&primary, &["rev-parse", "HEAD"]);
            let cancel = AtomicBool::new(false);
            let push = prepare(&state, &root, "git_push", None, Some("paige/primary-publish")).unwrap();
            push.execute(&state, &cancel).unwrap();
            assert_eq!(
                run(&dir.join("remote.git"), &["rev-parse", "refs/heads/paige/primary-publish"]),
                head
            );
            for denied in ["main", "master", "release/rc25"] {
                run(&primary, &["checkout", "-q", "-b", denied]);
                let err = prepare(&state, &root, "git_push", None, Some(denied)).unwrap_err();
                assert!(err.contains("paige/**"), "{denied}: {err}");
            }
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn reject_scope_drift_and_divergence() {
            let mut f = Fixture::new();
            let root = Path::new(&f.root);
            assert!(approved_url("https://github.com/fixture/example.git"));
            for url in [
                "https://x@github.com/a/b",
                "https://github.com.other/a/b",
                "https://github.com/a/b?x",
                "ssh://github.com/a/b",
            ] {
                assert!(!approved_url(url));
            }
            let cancel = AtomicBool::new(false);
            let plan = f.plan("git_push").unwrap();
            assert!(plan.execute(&f.state, &AtomicBool::new(true)).is_err());
            assert!(prepare(&f.state, &f.root, "git_fetch", Some("unknown"), None).is_err());
            assert!(prepare(&f.state, &f.root, "git_push", None, Some("main")).is_err());
            run(
                root,
                &[
                    "remote",
                    "set-url",
                    "--push",
                    "origin",
                    "https://github.com/other/repo",
                ],
            );
            assert!(plan.execute(&f.state, &cancel).is_err());
            run(root, &["config", "--unset", "remote.origin.pushurl"]);
            let next = f.advance();
            std::fs::write(root.join("draft.txt"), "draft").unwrap();
            assert!(f.plan("git_pull").is_err());
            std::fs::remove_file(root.join("draft.txt")).unwrap();
            let local = commit(root, "other");
            assert!(plan.execute(&f.state, &cancel).is_err());
            assert!(
                f.plan("git_pull")
                    .unwrap()
                    .execute(&f.state, &cancel)
                    .is_err()
            );
            assert!(
                f.plan("git_push")
                    .unwrap()
                    .execute(&f.state, &cancel)
                    .is_err()
            );
            assert_eq!(run(root, &["rev-parse", "HEAD"]), local);
            assert_eq!(
                run(Path::new(&f.remote), &["rev-parse", "refs/heads/paige/feature"]),
                next
            );
            assert_eq!(
                std::fs::read_to_string(root.join("fixture.txt")).unwrap(),
                "other"
            );
            f.state.grants.get_mut("scope").unwrap().revoked = true;
            assert!(f.plan("git_fetch").is_err());
        }
    }
}

#[cfg(test)]
mod project_switch_tests {
    use super::*;
    #[test]
    fn identifies_exact_conversation_and_rejects_ambiguous_labels() {
        assert_eq!(project_switch_summary("chat-402",None).unwrap(),"Conversation: chat-402\nFrom: No project\nTo: ");
        assert!(project_switch_summary("chat-401",Some("Old folder")).unwrap().contains("From: Old folder\nTo: "));
        for invalid in ["", " ", "fake\nTo: X", "hidden\u{2066}"] {
            assert!(project_switch_summary(invalid,None).is_err());
            assert!(project_switch_summary("chat",Some(invalid)).is_err());
        }
    }
}
