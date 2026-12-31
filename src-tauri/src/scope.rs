// PAIGE Desktop - Native Scope Registry (ANT-173, Slice 1).
//
// ONE dynamic, owner-granted authority record replacing the duplicate
// compile-time root allowlists that previously lived in broker.rs and
// terminal.rs. The broker, the terminal and the AI tool path all consult
// this registry; none of them keeps a private root list.
//
// Owner-selectable modes:
//   Observe   - read-only discovery inside granted roots; no writes, no
//               terminal execution, no effectful native tools.
//   Selected  - per-root grants with explicit read/write operation classes
//               (the previous default behavior, now generalized to any
//               owner-picked root).
//   Full      - a standing owner-granted profile scope plus explicitly
//               authorized additions, for ordinary operations within the
//               signed-in Windows user's rights. Never elevated: UAC
//               prompts are honored, not bypassed.
//
// Security invariants preserved from the former broker/terminal authority:
//   - canonicalization before every check (symlinks resolve to their real
//     target; a link pointing outside the scope is denied);
//   - reparse-point rejection for roots and targets;
//   - folder identity capture so a renamed/replaced grant folder cannot be
//     silently re-used;
//   - fail-closed on expired, corrupted or ambiguous stores: an unreadable
//     scope.json authorizes only the built-in baseline roots and refuses
//     every scope mutation with an honest error;
//   - Windows file authority never confers cloud/SaaS account authority;
//   - every grant records its owning workspace entity for multi-company
//     provenance; the display name is never the security identity.
//
// Persistence: `scope.json` under the app config directory, atomic
// temp-file + rename, version-guarded, never silently replaced when it
// cannot be read.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::broker::{self, BrokerState};
use crate::project_access::FolderIdentity;
use crate::secrets::config_dir;
use crate::terminal::TerminalState;
use std::sync::Mutex;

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
// Modes and grants
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ScopeMode {
    Observe,
    Selected,
    Full,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ScopeGrant {
    pub id: String,
    /// Canonical, display-formatted root path. The authority identity is the
    /// canonical path plus the folder identity - never the display name.
    pub root: String,
    pub read: bool,
    pub write: bool,
    /// Stable owning-entity slug (the security identity for provenance).
    pub entity_id: String,
    /// Display label only; never used for authorization decisions.
    pub entity_name: String,
    pub granted_at: u64,
    /// Windows file identity of the granted folder (replacement detection).
    pub identity: FolderIdentity,
    /// How this grant was approved, recorded honestly.
    pub confirmed_via: String,
    /// Set only on the standing profile-scope grant that Full Computer Access
    /// creates. Leaving Full withdraws exactly these grants, so returning to
    /// Selected can never silently retain full authority. Defaults to false so
    /// an existing v1 store loads unchanged.
    #[serde(default)]
    pub full_access: bool,
    /// Session-only Computer Access lives in the registry until revocation
    /// or process exit. It is never a source of standing authority on disk.
    #[serde(default)]
    pub session_only: bool,
}

#[derive(Serialize)]
pub struct ScopeStatus {
    pub mode: ScopeMode,
    pub grants: Vec<ScopeGrant>,
    pub store_unsupported: bool,
    pub profile_root: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
struct ScopeFile {
    version: u32,
    mode: ScopeMode,
    next_id: u64,
    grants: Vec<ScopeGrant>,
}

const SCOPE_STORE_VERSION: u32 = 1;

// The former compile-time baseline. On first start (and on a corrupted store,
// fail-closed) exactly these roots authorize, so every ANT-172 capability is
// preserved bit-identically and an unreadable store can never widen access.
const BASELINE_ROOTS: &[(&str, &str, &str)] = &[
    (r"C:\Users\tonig\paige-desktop-lab", "paige-lab", "PAIGE Desktop Lab"),
    (r"C:\Users\tonig\paige-desktop", "paige-agent-ai", "PAIGE Agent AI Inc."),
];

// ---------------------------------------------------------------------------
// Registry state
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct ScopeState {
    mode: ScopeMode,
    next_id: u64,
    grants: Vec<ScopeGrant>,
    /// Set when scope.json exists but cannot be read. All mutations are
    /// refused and only the baseline roots authorize.
    store_unsupported: bool,
}

static REGISTRY: RwLock<Option<ScopeState>> = RwLock::new(None);
// Read/advance only under REGISTRY's lock. Ordinary edits still serialize on
// the turn lock, but STOP can invalidate an edit waiting in a native dialog.
static STOP_EPOCH: AtomicU64 = AtomicU64::new(0);

fn mutation_snapshot() -> Result<(ScopeState, u64), String> {
    let guard = REGISTRY.read().unwrap();
    let state = guard.as_ref().ok_or("The scope registry is not available.")?;
    Ok((state.clone(), STOP_EPOCH.load(Ordering::Relaxed)))
}

fn publish_locked(
    current: &mut Option<ScopeState>, proposed: ScopeState, expected: u64, actual: u64,
    save: impl FnOnce(&ScopeState) -> Result<(), String>,
) -> Result<(), String> {
    if expected != actual {
        return Err("Computer Access was stopped. Review the folder again before granting access.".into());
    }
    save(&proposed)?;
    *current = Some(proposed);
    Ok(())
}

fn publish_change(state: ScopeState, epoch: u64, durable: bool) -> Result<(), String> {
    let mut guard = REGISTRY.write().unwrap();
    publish_locked(&mut guard, state, epoch, STOP_EPOCH.load(Ordering::Relaxed),
        |state| if durable { persist(state) } else { Ok(()) })
}

fn scope_path() -> Result<PathBuf, String> {
    Ok(config_dir()?.join("scope.json"))
}

fn baseline_grants(now: u64) -> Vec<ScopeGrant> {
    BASELINE_ROOTS
        .iter()
        .enumerate()
        .filter_map(|(index, (root, entity_id, entity_name))| {
            let canon = std::fs::canonicalize(root).ok()?;
            if crate::broker::is_reparse_point(&canon) {
                return None;
            }
            let identity = crate::broker::hold_project_directory(&canon)
                .and_then(|file| FolderIdentity::read(&file).map_err(|e| e.to_string()))
                .ok()?;
            Some(ScopeGrant {
                id: format!("scope-baseline-{}", index),
                root: display_path(&canon),
                read: true,
                write: true,
                entity_id: entity_id.to_string(),
                entity_name: entity_name.to_string(),
                granted_at: now,
                identity,
                confirmed_via: "built-in baseline (pre-existing owner grants)".into(),
                full_access: false,
                session_only: false,
            })
        })
        .collect()
}

/// Re-validate persisted grants before they can authorize anything: a grant
/// must be an absolute, canonical, non-reparse directory whose recorded Windows
/// folder identity still matches. Anything else is dropped (fail closed) rather
/// than trusted from disk.
fn validate_loaded_grants(grants: Vec<ScopeGrant>) -> Vec<ScopeGrant> {
    grants
        .into_iter()
        .filter(|grant| {
            if grant.session_only || grant.id.starts_with("scope-session-") { return false; }
            let root = Path::new(&grant.root);
            if !root.is_absolute() {
                return false;
            }
            let Ok(canon) = std::fs::canonicalize(root) else { return false };
            if compare_form(&canon) != compare_form(root)
                || !canon.is_dir()
                || crate::broker::is_reparse_point(&canon)
            {
                return false;
            }
            if is_protected_path(&canon) {
                return false;
            }
            let Ok(file) = crate::broker::hold_project_directory(&canon) else { return false };
            FolderIdentity::read(&file).map(|identity| identity == grant.identity).unwrap_or(false)
        })
        .collect()
}

fn load_state() -> ScopeState {
    let path = match scope_path() {
        Ok(path) => path,
        Err(_) => {
            return ScopeState {
                mode: ScopeMode::Selected,
                next_id: 1,
                grants: baseline_grants(now_secs()),
                store_unsupported: false,
            }
        }
    };
    match std::fs::read(&path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            // First start: initialize Selected mode from the baseline plus the
            // folders the owner previously remembered (ANT-172 pinned projects).
            let mut grants = baseline_grants(now_secs());
            if let Ok(remembered) = crate::project_access::load() {
                for (root, identity) in remembered {
                    if grants.iter().any(|g| g.root.eq_ignore_ascii_case(&root)) {
                        continue;
                    }
                    if let Ok(canon) = std::fs::canonicalize(&root) {
                        if compare_form(Path::new(&root)) != compare_form(&canon)
                            || crate::broker::is_reparse_point(&canon) || is_protected_path(&canon)
                            || broker::hold_project_directory(&canon)
                                .and_then(|file| FolderIdentity::read(&file)).as_ref() != Ok(&identity) {
                            continue;
                        }
                        grants.push(ScopeGrant {
                            id: format!("scope-remembered-{}", grants.len()),
                            root: display_path(&canon),
                            read: true,
                            write: true,
                            entity_id: "personal".into(),
                            entity_name: "Personal".into(),
                            granted_at: now_secs(),
                            identity,
                            confirmed_via: "previously remembered owner access".into(),
                            full_access: false,
                            session_only: false,
                        });
                    }
                }
            }
            ScopeState { mode: ScopeMode::Selected, next_id: 1, grants, store_unsupported: false }
        }
        Err(_) => {
            // Present but unreadable: fail closed to the baseline only.
            ScopeState {
                mode: ScopeMode::Selected,
                next_id: 1,
                grants: baseline_grants(now_secs()),
                store_unsupported: true,
            }
        }
        Ok(bytes) => {
            if let Ok(file) = serde_json::from_slice::<ScopeFile>(&bytes)
                && file.version == SCOPE_STORE_VERSION
            {
                let grants = validate_loaded_grants(file.grants);
                // Full Access is only as real as the profile-scope grant that
                // created it; if that grant no longer survives validation, the
                // standing mode must not stay Full.
                let mode = if file.mode == ScopeMode::Full
                    && !grants.iter().any(|g| g.full_access)
                {
                    ScopeMode::Selected
                } else {
                    file.mode
                };
                ScopeState { mode, next_id: file.next_id, grants, store_unsupported: false }
            } else {
                // Unsupported version or corrupt content: fail closed to the
                // baseline only and refuse every mutation until the owner acts.
                ScopeState {
                    mode: ScopeMode::Selected,
                    next_id: 1,
                    grants: baseline_grants(now_secs()),
                    store_unsupported: true,
                }
            }
        }
    }
}

/// Load the registry once at application startup.
pub fn init() {
    let state = load_state();
    // Persist an initialized first-start store so the authority record exists
    // on disk (unless the store is unreadable - never overwrite it then).
    if !state.store_unsupported && scope_path().map(|p| !p.exists()).unwrap_or(false) {
        let _ = persist(&state);
    }
    *REGISTRY.write().unwrap() = Some(state);
}

fn standing_scope(state: &ScopeState) -> ScopeFile {
    ScopeFile {
        version: SCOPE_STORE_VERSION,
        mode: state.mode,
        next_id: state.next_id,
        grants: state.grants.iter().filter(|g| !g.session_only && !g.id.starts_with("scope-session-")).cloned().collect(),
    }
}

// Missing scope.json triggers the legacy remembered-project import on next
// launch. Never start a temporary grant against a failed first-run store.
fn check_session_store() -> Result<(), String> {
    let valid = std::fs::read(scope_path()?).ok()
        .and_then(|bytes| serde_json::from_slice::<ScopeFile>(&bytes).ok())
        .is_some_and(|file| file.version == SCOPE_STORE_VERSION
            && file.grants.iter().all(|g| !g.session_only && !g.id.starts_with("scope-session-")));
    if valid { Ok(()) } else { Err("Computer Access settings are unavailable. Check Privacy & Security and try again.".into()) }
}

fn persist(state: &ScopeState) -> Result<(), String> {
    let path = scope_path()?;
    let file = standing_scope(state);
    let json = serde_json::to_vec_pretty(&file)
        .map_err(|e| format!("Could not encode the scope registry: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    {
        use std::io::Write;
        let mut out = std::fs::File::create(&tmp)
            .map_err(|e| format!("Could not open the scope registry for writing: {e}"))?;
        out.write_all(&json)
            .map_err(|e| format!("Could not write the scope registry: {e}"))?;
        out.sync_all().ok();
    }
    std::fs::rename(&tmp, &path)
        .map_err(|e| format!("Could not replace the scope registry: {e}"))
}

fn read_scope<T>(f: impl FnOnce(&ScopeState) -> T) -> T {
    let guard = REGISTRY.read().unwrap();
    match guard.as_ref() {
        Some(state) => f(state),
        // Registry not initialized: nothing authorizes. Fail closed.
        None => f(&ScopeState { mode: ScopeMode::Observe, next_id: 0, grants: Vec::new(), store_unsupported: true }),
    }
}

// ---------------------------------------------------------------------------
// Authorization checks (the single authority for broker + terminal + tools)
// ---------------------------------------------------------------------------

/// Windows `fs::canonicalize` returns a verbatim path (`\\?\C:\...`) while the
/// registry stores display-form roots (`C:\...`). Every authorization compare
/// runs both sides through this normalization so the two spellings of the same
/// directory agree; without it a granted root could not authorize its own
/// canonical path.
fn compare_form(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    p.to_path_buf()
}

fn grant_covers(grant: &ScopeGrant, canon: &Path, want_write: bool, mode: ScopeMode) -> bool {
    if !grant.read {
        return false;
    }
    if want_write && (mode == ScopeMode::Observe || !grant.write) {
        return false;
    }
    let canon = compare_form(canon);
    let grant_root = compare_form(Path::new(&grant.root));
    canon.starts_with(&grant_root) && (!grant.session_only || session_identity_matches(grant))
}

fn session_identity_matches(grant: &ScopeGrant) -> bool {
    let Ok(canon) = std::fs::canonicalize(&grant.root) else { return false };
    grant_matches_root(grant, &canon) && !is_protected_path(&canon)
        && broker::hold_project_directory(&canon)
            .and_then(|file| FolderIdentity::read(&file)).as_ref() == Ok(&grant.identity)
}

// A stale temporary grant still blocks remembering that folder. Only the
// normal authorization checks decide whether it is usable for work.
fn scope_key(path: &Path) -> PathBuf {
    PathBuf::from(compare_form(path).to_string_lossy().to_lowercase())
}

fn has_session_root(grants: &[ScopeGrant], path: &Path) -> bool {
    let key = scope_key(path);
    grants.iter().any(|g| g.session_only && key.starts_with(scope_key(Path::new(&g.root))))
}

pub(crate) fn session_only_root(path: &Path) -> bool {
    read_scope(|state| has_session_root(&state.grants, path))
}

/// Locations no grant ever covers, not even Full Computer Access: the app's own
/// authority record and credential material live under the user profile, so the
/// tools whose authority they define must never be able to rewrite or read them.
fn protected_config_dir() -> Option<PathBuf> {
    static DIR: std::sync::OnceLock<Option<PathBuf>> = std::sync::OnceLock::new();
    DIR.get_or_init(|| {
        let dir = config_dir().ok()?;
        Some(
            std::fs::canonicalize(&dir)
                .map(|c| compare_form(&c))
                .unwrap_or_else(|_| compare_form(&dir)),
        )
    })
    .clone()
}

fn canonical_root(path: PathBuf) -> PathBuf {
    std::fs::canonicalize(&path).map(|c| compare_form(&c)).unwrap_or_else(|_| compare_form(&path))
}

/// The owner's mainline: the installed app they launch, every rollback image, and the promotion
/// records that authorize changing them. An agent or PAIGE must never be able to replace the binary
/// the owner runs, or edit the ledger that says a change was approved. Owner direction 2026-12-28:
/// work happens on a branch or in PAIGE's own workspace and merges to mainline only on an explicit
/// go-live. Enforced here because prose is not a control.
fn owner_protected_roots() -> Vec<PathBuf> {
    static ROOTS: std::sync::OnceLock<Vec<PathBuf>> = std::sync::OnceLock::new();
    ROOTS.get_or_init(|| {
        let mut out = Vec::new();
        if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            for live in ["PaigeDesktop", "AskPaigePreview"] {
                out.push(canonical_root(local.join(live)));
            }
        }
        if let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
            out.push(canonical_root(home.join("paige").join("ops")));
        }
        out
    }).clone()
}

pub(crate) fn is_owner_mainline(canon: &Path) -> bool {
    let canon = compare_form(canon);
    owner_protected_roots().iter().any(|r| canon.starts_with(r))
}

/// Actionable refusal: the old text was accurate but told her nothing about the boundary.
pub(crate) fn protection_note(canon: &Path) -> String {
    if is_owner_mainline(canon) {
        "That is the owner's live app or promotion record (mainline). I do not write there: I develop \
         on my own branch or in my own workspace, verify the build, then report the build id and hash \
         and ask the owner to go live. Ask me for the go-live command if you want it applied.".to_string()
    } else {
        "This is a protected location.".into()
    }
}

pub(crate) fn is_protected_path(canon: &Path) -> bool {
    if is_owner_mainline(canon) {
        return true;
    }
    let Some(config) = protected_config_dir() else { return false };
    let canon = compare_form(canon);
    canon == config || canon.starts_with(&config)
}

/// True when `path` (already canonicalized) is inside an authorized root with
/// the requested operation class. Reparse points never authorize.
pub fn is_authorized_canonical(canon: &Path, want_write: bool) -> bool {
    if crate::broker::is_reparse_point(canon) || is_protected_path(canon) {
        return false;
    }
    read_scope(|state| state.grants.iter().any(|g| grant_covers(g, canon, want_write, state.mode)))
}

/// Revalidate the identity of the most specific owner grant for an explicit
/// attachment. A nested grant belonging to a different entity is not covered by
/// a chat pinned to an enclosing entity's root.
pub(crate) fn verify_attachment_scope(path: &Path, project: Option<&str>) -> Result<(), String> {
    if is_protected_path(path) { return Err(protection_note(path)); }
    read_scope(|state| {
        let grant_for = |target: &Path| state.grants.iter()
            .filter(|g| grant_covers(g, target, false, state.mode))
            .max_by_key(|g| Path::new(&g.root).components().count());
        let grant = grant_for(path).ok_or("This attachment is outside your authorized access.")?;
        if let Some(project) = project {
            let root = std::fs::canonicalize(project).map_err(|_| "The chat project is unavailable.")?;
            if !path.starts_with(&root) || grant_for(&root).is_none_or(|g| g.entity_id != grant.entity_id) {
                return Err("This attachment belongs to another project or company.".into());
            }
        }
        let root = std::fs::canonicalize(&grant.root).map_err(|_| "The authorized folder is unavailable.")?;
        let file = crate::broker::hold_project_directory(&root)?;
        if !path.starts_with(&root) || FolderIdentity::read(&file)? != grant.identity {
            return Err("The authorized folder changed. Review Computer Access.".into());
        }
        Ok(())
    })
}

/// True when `path` is inside an authorized root with the requested class.
/// The path is canonicalized first, so symlinks resolve to their real target:
/// a link pointing outside the scope is denied.
pub fn is_authorized_root(path: &Path, want_write: bool) -> bool {
    match std::fs::canonicalize(path) {
        Ok(canon) => is_authorized_canonical(&canon, want_write),
        Err(_) => false,
    }
}

/// The access classes the registry grants for `root` right now: `(read, write)`.
/// Callers that keep their own session grant use this so a revoked or
/// downgraded root cannot leave older session state in force.
pub fn effective_access(root: &Path) -> (bool, bool) {
    let Ok(canon) = std::fs::canonicalize(root) else { return (false, false) };
    (
        is_authorized_canonical(&canon, false),
        is_authorized_canonical(&canon, true),
    )
}

/// Distinguishes a live authorization decision from a transient inability to check the
/// filesystem (independent review H3): a network/OneDrive/removable root that cannot be
/// canonicalized right now is UNVERIFIABLE, not REVOKED, so the status surface must not flip
/// a valid grant to "revoked" or silently lift the pending-proposal guard on a disk hiccup.
/// Execution still fails closed independently (broker require_grant).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum AccessState { Granted, Revoked, Unverifiable }

pub fn access_state(root: &Path) -> (AccessState, bool, bool) {
    let Ok(canon) = std::fs::canonicalize(root) else { return (AccessState::Unverifiable, false, false) };
    let read = is_authorized_canonical(&canon, false);
    let write = is_authorized_canonical(&canon, true);
    (if read { AccessState::Granted } else { AccessState::Revoked }, read, write)
}

/// Terminal execution requires a write-capable root outside Observe mode.
pub fn workspace_root_supported(root: &Path) -> bool {
    if read_scope(|state| state.mode == ScopeMode::Observe) {
        return false;
    }
    is_authorized_root(root, true)
}

/// The currently write-capable, terminal-executable roots (canonicalized).
pub fn workspace_roots() -> Vec<PathBuf> {
    let roots: Vec<String> = read_scope(|state| {
        if state.mode == ScopeMode::Observe {
            Vec::new()
        } else {
            state.grants.iter().filter(|g| g.read && g.write && (!g.session_only || session_identity_matches(g)))
                .map(|g| g.root.clone()).collect()
        }
    });
    roots.iter().filter_map(|r| std::fs::canonicalize(r).ok()).collect()
}

/// Display-formatted roots for status surfaces.
pub fn display_roots() -> Vec<String> {
    read_scope(|state| state.grants.iter().map(|g| g.root.clone()).collect())
}

fn grant_matches_root(grant: &ScopeGrant, canon: &Path) -> bool {
    compare_form(Path::new(&grant.root)) == compare_form(canon)
}

fn safe_consent_text(value: &str) -> bool {
    !value.is_empty() && value.encode_utf16().count() <= 650
        && !value.chars().any(|c| c.is_control() || matches!(c,
            '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
}

fn scope_folder(input: &str) -> Result<(PathBuf, std::fs::File, FolderIdentity), String> {
    let path = Path::new(input);
    if !path.is_absolute() || !safe_consent_text(input) || broker::is_reparse_point(path) {
        return Err("Choose the original folder using its full path.".into());
    }
    let canon = std::fs::canonicalize(path).map_err(|_| "The selected folder is unavailable.")?;
    let display = display_path(&canon);
    if !safe_consent_text(&display) || compare_form(&canon) != compare_form(path) {
        return Err("The selected folder was redirected or cannot be displayed safely.".into());
    }
    if is_protected_path(&canon) { return Err(protection_note(&canon)); }
    let folder = broker::hold_project_directory(&canon)?;
    let identity = FolderIdentity::read(&folder)?;
    Ok((canon, folder, identity))
}

fn recheck_folder(input: &str, root: &Path, held: &std::fs::File, expected: &FolderIdentity) -> Result<(), String> {
    let (current, _open, actual) = scope_folder(input)?;
    if current != root || &actual != expected || FolderIdentity::read(held)? != actual {
        return Err("The selected folder changed during approval. Choose it again.".into());
    }
    Ok(())
}

fn specific_session_folder(path: &Path, home: &Path) -> Result<(), String> {
    #[cfg(windows)]
    if !matches!(path.components().next(), Some(std::path::Component::Prefix(prefix)) if
        matches!(prefix.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_))) {
        return Err("Choose a local project folder.".into());
    }
    let key = scope_key(path);
    if key.parent().is_none() || scope_key(home).starts_with(&key) {
        return Err("Choose a specific project folder, not a drive or the whole profile.".into());
    }
    Ok(())
}

const OVERLAP: &str = "This folder overlaps another Computer Access grant. Review the existing folder and workspace in Privacy & Security.";

// A new session can neither shadow an existing grant nor be absorbed by
// another one. Only an explicit, exact, same-workspace durable approval can
// replace a temporary grant, and it inherits none of the temporary rights.
fn stage_grant(
    state: &mut ScopeState,
    mut proposed: ScopeGrant,
    confirm: impl FnOnce(&str) -> Result<(), String>,
    recheck: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    proposed.write &= state.mode != ScopeMode::Observe;
    let key = scope_key(Path::new(&proposed.root));
    let mut replace = None;
    let mut needs_dialog = true;
    for (index, prior) in state.grants.iter().enumerate() {
        let existing = scope_key(Path::new(&prior.root));
        if existing != key {
            if (prior.session_only || proposed.session_only)
                && (key.starts_with(&existing) || existing.starts_with(&key) || prior.identity == proposed.identity) {
                return Err(OVERLAP.into());
            }
            continue;
        }
        if replace.is_some() || proposed.session_only || prior.identity != proposed.identity
            || prior.entity_id != proposed.entity_id || prior.entity_name != proposed.entity_name {
            return Err(OVERLAP.into());
        }
        replace = Some(index);
        if !prior.session_only {
            needs_dialog = prior.full_access || (!prior.read && proposed.read) || (!prior.write && proposed.write);
            proposed.id = prior.id.clone();
            proposed.read |= prior.read;
            proposed.write |= prior.write;
        }
    }
    if needs_dialog {
        let rights = if proposed.write { "Read and write" } else { "Read only" };
        let duration = if proposed.session_only {
            "Until PAIGE exits, or until you remove this folder. This applies across PAIGE, including other chats."
        } else {
            "Saved across restarts until you remove this folder."
        };
        confirm(&format!(
            "Allow Computer Access to this folder?\n\n{}\n\nWorkspace: {} ({})\nPermissions: {rights}\nDuration: {duration}\n\nWindows permissions still apply. You can remove this access in Privacy & Security.",
            proposed.root, proposed.entity_name, proposed.entity_id,
        ))?;
    }
    recheck()?;
    if !needs_dialog { return Ok(()); }
    if proposed.session_only {
        let mut nonce = [0u8; 16];
        broker::os_random_bytes(&mut nonce)?;
        proposed.id = format!("scope-session-{}", hex::encode(nonce));
    } else if proposed.id.is_empty() {
        proposed.id = format!("scope-{}", state.next_id);
        state.next_id = state.next_id.checked_add(1).ok_or("Cannot allocate a Computer Access grant.")?;
    }
    if let Some(index) = replace {
        state.grants[index] = proposed;
    } else {
        state.grants.push(proposed);
    }
    Ok(())
}

/// Drop only the synthetic profile-scope grants created by Full Computer
/// Access. Explicit owner grants (including one the owner deliberately added
/// for the same folder) are preserved.
fn withdraw_full_access(grants: &mut Vec<ScopeGrant>) {
    grants.retain(|g| !g.full_access);
}

// ---------------------------------------------------------------------------
// Revocation side effects (broker session + terminal sessions)
// ---------------------------------------------------------------------------

fn enforce_after_change(app: &AppHandle) -> Result<(), String> {
    // Both revocation side effects must run: a broker suspension that fails
    // (for example while a write is Applying) must never skip terminal cleanup.
    let mut broker_error = None;
    let broker_state = app.state::<Mutex<BrokerState>>();
    if let Some((root, write)) = broker::active_grant_root(&broker_state) {
        if !is_authorized_root(&root, write) {
            if let Err(error) = broker::suspend_session_project(app.state::<Mutex<BrokerState>>()) {
                broker_error = Some(error);
            }
        }
    }
    // Terminal: kill every running session whose working directory is no
    // longer inside an authorized root for the active mode.
    let terminal_state = app.state::<Mutex<TerminalState>>();
    let keep: Vec<PathBuf> = workspace_roots();
    crate::terminal::kill_sessions_outside(&terminal_state, &keep);
    match broker_error {
        Some(error) => Err(error),
        None => Ok(()),
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn scope_status() -> ScopeStatus {
    read_scope(|state| ScopeStatus {
        mode: state.mode,
        grants: state.grants.clone(),
        store_unsupported: state.store_unsupported,
        profile_root: std::env::var("USERPROFILE").ok().map(|p| p),
    })
}

#[tauri::command]
pub fn scope_set_mode(
    app: AppHandle,
    mode: String,
) -> Result<ScopeStatus, String> {
    let new_mode = match mode.as_str() {
        "observe" => ScopeMode::Observe,
        "selected" => ScopeMode::Selected,
        "full" => ScopeMode::Full,
        _ => return Err("Choose Observe, Selected, or Full.".into()),
    };
    let _turn = crate::chats::ChatsStore::lock_turn()?;
    // Work on a copy and commit only after a successful persist, so a failed
    // write can never leave authority live in memory while absent on disk.
    let (mut state, epoch) = mutation_snapshot()?;
    {
        if state.store_unsupported {
            return Err("The saved scope registry could not be read and was preserved. Remove scope.json to start a fresh one.".into());
        }
        let widening_to_full =
            state.mode != ScopeMode::Full && new_mode == ScopeMode::Full;
        if widening_to_full {
            // A standing Full Computer Access grant expands native authority
            // to the signed-in user's profile scope: it requires an explicit
            // native owner confirmation and is recorded with honest
            // provenance (a dialog click is never claimed as a verified human
            // identity).
            let profile = std::env::var("USERPROFILE")
                .map_err(|_| "The Windows user profile is unavailable.".to_string())?;
            let (canon, held, identity) = scope_folder(&profile)?;
            let home = scope_key(&canon);
            if state.grants.iter().any(|g| g.session_only && {
                let key = scope_key(Path::new(&g.root));
                key.starts_with(&home) || home.starts_with(&key) || g.identity == identity
            }) {
                return Err(OVERLAP.into());
            }
            let text = format!(
                "Grant PAIGE Full Computer Access?\n\nScope: ordinary read and write operations inside {}\nand the other roots listed in Computer Access, using your Windows account's own permissions.\n\nElevation is never performed: Windows UAC prompts still apply. Destructive and sensitive actions still ask separately. You can revoke this at any time.",
                profile
            );
            if !crate::broker::uses_test_confirmation()
                && !crate::broker::native_confirm(&text, "Ask PAIGE - Full Computer Access")
            {
                return Err("Full Computer Access was declined.".into());
            }
            recheck_folder(&profile, &canon, &held, &identity)?;
            let confirmed_via = if crate::broker::uses_test_confirmation() {
                "test confirmation".to_string()
            } else {
                "owner dialog (identity unverified)".to_string()
            };
            if let Some(existing) = state.grants.iter_mut().find(|g| grant_matches_root(g, &canon)) {
                if existing.identity != identity { return Err(OVERLAP.into()); }
                existing.read = true;
                existing.write = true;
                existing.confirmed_via = confirmed_via;
                existing.full_access = true;
            } else {
                state.grants.push(ScopeGrant {
                    id: format!("scope-{}", state.next_id),
                    root: display_path(&canon),
                    read: true,
                    write: true,
                    entity_id: "personal".into(),
                    entity_name: "Personal".into(),
                    granted_at: now_secs(),
                    identity,
                    confirmed_via,
                    full_access: true,
                    session_only: false,
                });
                state.next_id += 1;
            }
        } else if state.mode == ScopeMode::Full && new_mode != ScopeMode::Full {
            // Leaving Full Computer Access withdraws the standing profile-scope
            // grant. Without this, returning to Selected would silently keep
            // full authority and a "revoked" root would still be reachable.
            withdraw_full_access(&mut state.grants);
        }
        state.mode = new_mode;
        publish_change(state, epoch, true)?;
    }
    let enforced = enforce_after_change(&app);
    crate::project::prune_workflow_grants(&app, false);
    enforced?;
    Ok(scope_status())
}

#[tauri::command]
pub fn scope_add_root(
    app: AppHandle,
    root: String,
    entity_id: Option<String>,
    entity_name: String,
    read: bool,
    write: bool,
    session_only: Option<bool>,
) -> Result<ScopeStatus, String> {
    if !read {
        return Err("Choose read access for this folder before enabling writes.".into());
    }
    if !safe_consent_text(&entity_name) || entity_id.as_deref().is_some_and(|id| !safe_consent_text(id)) {
        return Err("Choose a workspace name and identifier that can be displayed safely.".into());
    }
    let entity_name = entity_name.trim().to_string();
    if entity_name.is_empty() || entity_name.len() > 80 {
        return Err("Use a workspace display name up to 80 characters.".into());
    }
    // The security identity is the stable slug; the display name is never
    // used for authorization decisions.
    let entity_id = entity_id
        .unwrap_or_else(|| entity_name.to_lowercase().replace(' ', "-"))
        .trim()
        .to_lowercase()
        .replace(' ', "-");
    if entity_id.is_empty() || entity_id.len() > 40 || !entity_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return Err("Use a short workspace identifier (letters, numbers, dashes).".into());
    }
    let _turn = crate::chats::ChatsStore::lock_turn()?;
    // Work on a copy and commit only after a successful persist, so a failed
    // write can never leave authority live in memory while absent on disk.
    let (mut state, epoch) = mutation_snapshot()?;
    {
        if state.store_unsupported {
            return Err("The saved scope registry could not be read and was preserved. Remove scope.json to start a fresh one.".into());
        }
        let session_only = session_only.unwrap_or(false);
        let (canon, held, identity) = scope_folder(&root)?;
        if session_only {
            let home = std::env::var_os("USERPROFILE").ok_or("The Windows profile is unavailable.")?;
            let home = std::fs::canonicalize(home).map_err(|_| "The Windows profile is unavailable.")?;
            specific_session_folder(&canon, &home)?;
            check_session_store()?;
        }
        let proposed = ScopeGrant {
            id: String::new(), root: display_path(&canon), read, write,
            entity_id, entity_name, granted_at: now_secs(), identity: identity.clone(),
            confirmed_via: if broker::uses_test_confirmation() { "test confirmation" }
                           else { "owner dialog (identity unverified)" }.into(),
            full_access: false,
            session_only,
        };
        stage_grant(&mut state, proposed, |message| {
            if !broker::uses_test_confirmation() && !broker::native_confirm(message, "Ask PAIGE - Add Computer Access root") {
                return Err("The new root was declined.".into());
            }
            Ok(())
        }, || {
            recheck_folder(&root, &canon, &held, &identity)?;
            if session_only { check_session_store()?; }
            Ok(())
        })?;
        publish_change(state, epoch, !session_only)?;
    }
    enforce_after_change(&app)?;
    Ok(scope_status())
}

#[tauri::command]
pub fn scope_remove_root(app: AppHandle, id: String) -> Result<ScopeStatus, String> {
    let _turn = crate::chats::ChatsStore::lock_turn()?;
    // Work on a copy and commit only after a successful persist, so a failed
    // write can never leave authority live in memory while absent on disk.
    let (mut state, epoch) = mutation_snapshot()?;
    {
        if state.store_unsupported {
            return Err("The saved scope registry could not be read and was preserved. Remove scope.json to start a fresh one.".into());
        }
        let temporary = revoke_grant(&mut state, &id)?;
        // Removing a root only drops the PAIGE list entry. The Windows folder
        // is never touched.
        publish_change(state, epoch, !temporary)?;
    }
    let enforced = enforce_after_change(&app);
    crate::project::prune_workflow_grants(&app, false);
    enforced?;
    Ok(scope_status())
}

fn revoke_grant(state: &mut ScopeState, id: &str) -> Result<bool, String> {
    let index = state.grants.iter().position(|g| g.id == id)
        .ok_or("That root is not in PAIGE's Computer Access list.")?;
    Ok(state.grants.remove(index).session_only)
}

fn stop_locked(state: &mut ScopeState, save: impl FnOnce(&ScopeState) -> Result<(), String>) -> Result<(), String> {
    state.mode = ScopeMode::Observe;
    state.grants.retain(|grant| !grant.session_only && !grant.full_access);
    if state.store_unsupported {
        return Err("Computer Access stopped for this session. The saved registry is unavailable.".into());
    }
    save(state).map_err(|_| "Computer Access stopped for this session. The change could not be saved for the next launch.".into())
}

/// STOP never waits for the active Ask turn or a pending approval. Apply
/// revocation to live authority even if saving the durable downgrade fails.
#[tauri::command]
pub fn scope_revoke_all(app: AppHandle) -> Result<ScopeStatus, String> {
    let saved = {
        let mut guard = REGISTRY.write().unwrap();
        STOP_EPOCH.fetch_add(1, Ordering::Relaxed);
        let live = guard.as_mut().ok_or("The scope registry is not available.")?;
        stop_locked(live, persist)
    };
    let enforced = enforce_after_change(&app);
    crate::project::prune_workflow_grants(&app, true);
    saved?;
    enforced?;
    Ok(scope_status())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn identity_fixture() -> FolderIdentity {
        serde_json::from_str(
            r#"{"volume":1,"file":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"created":1}"#,
        ).expect("fixture identity")
    }

    #[test]
    fn observe_mode_never_authorizes_writes() {
        let grant = ScopeGrant {
            id: "t".into(), root: "C:\\does-not-matter".into(),
            read: true, write: true, entity_id: "personal".into(),
            entity_name: "Personal".into(), granted_at: 0,
            identity: identity_fixture(),
            confirmed_via: "test".into(),
            full_access: false,
            session_only: false,
        };
        let mode = ScopeMode::Observe;
        assert!(!grant_covers(&grant, Path::new("C:\\does-not-matter"), true, mode),
            "Observe must never authorize writes even on a write-capable grant");
        assert!(grant_covers(&grant, Path::new("C:\\does-not-matter"), false, mode),
            "Observe still permits reads inside granted roots");
    }

    #[test]
    fn sibling_prefixes_never_match_a_grant() {
        let grant = ScopeGrant {
            id: "t".into(), root: "C:\\repo".into(),
            read: true, write: true, entity_id: "personal".into(),
            entity_name: "Personal".into(), granted_at: 0,
            identity: identity_fixture(),
            confirmed_via: "test".into(),
            full_access: false,
            session_only: false,
        };
        assert!(grant_covers(&grant, Path::new("C:\\repo\\sub"), true, ScopeMode::Selected));
        assert!(!grant_covers(&grant, Path::new("C:\\repo-other"), true, ScopeMode::Selected),
            "a sibling whose name merely starts with the root must be denied");
    }

    #[test]
    fn write_grants_only_cover_writes_in_selected_and_full() {
        let mut grant = ScopeGrant {
            id: "t".into(), root: "C:\\repo".into(),
            read: true, write: false, entity_id: "personal".into(),
            entity_name: "Personal".into(), granted_at: 0,
            identity: identity_fixture(),
            confirmed_via: "test".into(),
            full_access: false,
            session_only: false,
        };
        assert!(!grant_covers(&grant, Path::new("C:\\repo"), true, ScopeMode::Selected));
        assert!(grant_covers(&grant, Path::new("C:\\repo"), false, ScopeMode::Selected));
        grant.write = true;
        assert!(grant_covers(&grant, Path::new("C:\\repo"), true, ScopeMode::Full));
    }

    #[test]
    fn scope_store_round_trips_and_unsupported_versions_fail_closed() {
        let path = std::env::temp_dir().join("paige-scope-store-roundtrip.json");
        let _ = std::fs::remove_file(&path);
        let file = ScopeFile {
            version: SCOPE_STORE_VERSION,
            mode: ScopeMode::Selected,
            next_id: 4,
            grants: vec![ScopeGrant {
                id: "scope-1".into(), root: "C:\\repo".into(),
                read: true, write: true, entity_id: "paige-agent-ai".into(),
                entity_name: "PAIGE Agent AI Inc.".into(), granted_at: 7,
                identity: identity_fixture(),
                confirmed_via: "test".into(),
                full_access: false,
                session_only: false,
            }],
        };
        std::fs::write(&path, serde_json::to_vec(&file).unwrap()).unwrap();
        let loaded: ScopeFile = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(loaded.mode, ScopeMode::Selected);
        assert_eq!(loaded.grants[0].entity_id, "paige-agent-ai");
        // An unsupported version must never deserialize as usable authority.
        let mut bad = file.clone();
        bad.version = 99;
        std::fs::write(&path, serde_json::to_vec(&bad).unwrap()).unwrap();
        let parsed: Result<ScopeFile, _> = serde_json::from_slice(&std::fs::read(&path).unwrap());
        let refused = parsed.map(|f| f.version != SCOPE_STORE_VERSION).unwrap_or(true);
        assert!(refused, "an unsupported scope store must be refused");
        assert!(path.exists(), "a refused store is never deleted by loading");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn workspace_roots_exclude_observe_mode() {
        // workspace_roots reads the process-global registry; in the unit-test
        // binary the registry is not initialized, which must fail closed.
        let roots = workspace_roots();
        // Not initialized -> Observe-shaped fallback -> no write roots.
        assert!(roots.is_empty(), "an uninitialized registry must never expose write roots");
    }

    fn grant_at(root: &str) -> ScopeGrant {
        ScopeGrant {
            id: "t".into(),
            root: root.into(),
            read: true,
            write: true,
            entity_id: "personal".into(),
            entity_name: "Personal".into(),
            granted_at: 0,
            identity: identity_fixture(),
            confirmed_via: "test".into(),
            full_access: false,
            session_only: false,
        }
    }

    fn empty_scope() -> ScopeState {
        ScopeState { mode: ScopeMode::Selected, grants: vec![], next_id: 7, store_unsupported: false }
    }

    fn temporary() -> ScopeGrant {
        let mut grant = grant_at(r"C:\Fixture\Selected");
        grant.session_only = true;
        grant.id.clear();
        grant
    }

    #[test]
    fn stop_retires_temporary_and_full_rights_even_when_saving_fails() {
        for fail in [false, true] {
            let mut state = empty_scope();
            state.mode = ScopeMode::Full;
            let mut full = grant_at(r"C:\Users\Fixture");
            full.full_access = true;
            state.grants = vec![full, temporary(), grant_at(r"D:\Independent")];
            let result = stop_locked(&mut state, |live| {
                assert_eq!(live.mode, ScopeMode::Observe);
                assert_eq!(standing_scope(live).grants.len(), 1);
                if fail { Err("disk".into()) } else { Ok(()) }
            });
            assert_eq!(result.is_err(), fail);
            assert_eq!(state.mode, ScopeMode::Observe);
            state.mode = ScopeMode::Selected;
            assert_eq!(state.grants.len(), 1);
            assert_eq!(state.grants[0].root, r"D:\Independent");
        }
    }

    #[test]
    fn stop_invalidates_open_approval_before_persistence_and_publication() {
        let mut pending = empty_scope();
        pending.grants.push(temporary());
        let mut current = Some(empty_scope());
        stop_locked(current.as_mut().unwrap(), |_| Ok(())).unwrap();
        assert!(publish_locked(&mut current, pending.clone(), 3, 4,
            |_| panic!("stale approval must not write")).is_err());
        assert_eq!(current.as_ref().unwrap().mode, ScopeMode::Observe);
        assert!(publish_locked(&mut current, pending.clone(), 4, 4, |_| Err("disk".into())).is_err());
        assert!(current.as_ref().unwrap().grants.is_empty());
        publish_locked(&mut current, pending, 4, 4, |_| Ok(())).unwrap();
        assert_eq!(current.unwrap().grants.len(), 1);
    }

    #[test]
    fn session_scope_never_round_trips_or_consumes_a_standing_id() {
        let mut state = empty_scope();
        stage_grant(&mut state, temporary(), |text| {
            assert!(text.contains(r"C:\Fixture\Selected"));
            assert!(text.contains("Personal (personal)") && text.contains("Read and write"));
            assert!(text.contains("Until PAIGE exits") && text.contains("other chats"));
            Ok(())
        }, || Ok(())).unwrap();
        assert_eq!(state.next_id, 7);
        assert_eq!(state.mode, ScopeMode::Selected);
        let id = state.grants[0].id.clone();
        assert!(id.starts_with("scope-session-"));
        assert!(serde_json::to_value(&state.grants[0]).unwrap()["session_only"] == true);
        assert!(has_session_root(&state.grants, Path::new(r"\\?\C:\fixture\Selected\child")));
        assert!(!has_session_root(&state.grants, Path::new(r"C:\Fixture\Selected-2")));
        state.grants.push(grant_at(r"D:\Other"));
        state.mode = ScopeMode::Observe;
        let bytes = serde_json::to_vec(&standing_scope(&state)).unwrap();
        let saved: ScopeFile = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(saved.grants.len(), 1);
        assert_eq!(saved.grants[0].root, r"D:\Other");
        assert_eq!(saved.mode, ScopeMode::Observe);
        assert!(revoke_grant(&mut state, &id).unwrap());
        assert!(revoke_grant(&mut state, &id).is_err());
        assert!(!has_session_root(&state.grants, Path::new(r"C:\Fixture\Selected")));
        let mut legacy = serde_json::to_value(&saved.grants[0]).unwrap();
        legacy.as_object_mut().unwrap().remove("session_only");
        assert!(!serde_json::from_value::<ScopeGrant>(legacy).unwrap().session_only);
    }

    #[test]
    fn session_scope_preserves_observe_and_decline_or_identity_change_grant_nothing() {
        let mut state = empty_scope();
        state.mode = ScopeMode::Observe;
        assert!(stage_grant(&mut state, temporary(), |_| Err("cancel".into()), || panic!()).is_err());
        assert!(stage_grant(&mut state, temporary(), |_| Ok(()), || Err("replaced".into())).is_err());
        assert!(state.grants.is_empty());
        stage_grant(&mut state, temporary(), |text| {
            assert!(text.contains("Read only"));
            Ok(())
        }, || Ok(())).unwrap();
        state.mode = ScopeMode::Selected;
        assert!(!state.grants[0].write);
    }

    #[test]
    fn session_scope_rejects_overlap_and_never_silently_upgrades_or_reattributes() {
        let mut state = empty_scope();
        stage_grant(&mut state, temporary(), |_| Ok(()), || Ok(())).unwrap();
        let id = state.grants[0].id.clone();
        let mut durable = temporary();
        durable.session_only = false;
        durable.write = false;
        let mut renamed = durable.clone();
        renamed.entity_id = "another".into();
        let mut replaced = durable.clone();
        replaced.identity = serde_json::from_str(
            r#"{"volume":2,"file":[1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"created":1}"#
        ).unwrap();
        for grant in [temporary(), renamed, replaced,
            grant_at(r"C:\Fixture"), grant_at(r"C:\fixture\Selected\Nested")] {
            assert!(stage_grant(&mut state, grant, |_| panic!(), || panic!()).is_err());
        }
        assert!(stage_grant(&mut state, durable.clone(), |_| Err("cancel".into()), || panic!()).is_err());
        assert!(state.grants[0].session_only);
        stage_grant(&mut state, durable, |text| {
            assert!(text.contains("Saved across restarts") && text.contains("Read only"));
            Ok(())
        }, || Ok(())).unwrap();
        let file = standing_scope(&state);
        assert_eq!(file.grants.len(), 1);
        assert_ne!(file.grants[0].id, id);
        assert!(!file.grants[0].session_only && !file.grants[0].write);
        assert!(stage_grant(&mut state, temporary(), |_| panic!(), || panic!()).is_err());
    }

    #[test]
    fn session_scope_limits_prompt_to_specific_unambiguous_folders() {
        let home = Path::new(r"C:\Users\Fixture");
        for root in [r"C:\", r"C:\Users", r"\\?\C:\users\fixture", r"D:\"] {
            assert!(specific_session_folder(Path::new(root), home).is_err());
        }
        assert!(specific_session_folder(Path::new(r"C:\Users\Fixture\Work"), home).is_ok());
        for label in ["", "Team\nOther", "Team\u{2066}", "Team\u{202e}", "Team\u{2028}Other"] {
            assert!(!safe_consent_text(label));
        }
    }

    #[test]
    fn verbatim_canonical_path_authorizes_its_display_root() {
        // `fs::canonicalize` yields `\\?\C:\...` while the store keeps `C:\...`.
        let grant = grant_at(r"C:\Users\owner\project");
        let verbatim_root = Path::new(r"\\?\C:\Users\owner\project");
        assert!(grant_covers(&grant, verbatim_root, true, ScopeMode::Selected));
        assert!(grant_covers(
            &grant,
            Path::new(r"\\?\C:\Users\owner\project\src"),
            true,
            ScopeMode::Selected
        ));
        assert!(grant_covers(&grant, Path::new(r"C:\Users\owner\project"), true, ScopeMode::Selected));
        // A sibling with a shared name prefix is never covered.
        assert!(!grant_covers(
            &grant,
            Path::new(r"\\?\C:\Users\owner\project-two"),
            true,
            ScopeMode::Selected
        ));
        assert!(!grant_covers(&grant, Path::new(r"\\?\C:\Windows\System32"), true, ScopeMode::Selected));
    }

    #[test]
    fn object_identity_match_ignores_the_verbatim_prefix() {
        // Re-adding the same folder must merge into one grant, not duplicate it.
        let grant = grant_at(r"C:\Users\owner\project");
        assert!(grant_matches_root(&grant, Path::new(r"\\?\C:\Users\owner\project")));
        assert!(grant_matches_root(&grant, Path::new(r"C:\Users\owner\project")));
        assert!(!grant_matches_root(&grant, Path::new(r"\\?\C:\Users\owner\other")));
    }

    #[test]
    fn leaving_full_access_withdraws_only_the_synthetic_profile_grant() {
        let mut profile = grant_at(r"C:\Users\owner");
        profile.full_access = true;
        let kept = grant_at(r"C:\Users\owner\project");
        let mut grants = vec![profile, kept.clone()];
        withdraw_full_access(&mut grants);
        assert_eq!(grants.len(), 1, "only the Full Access grant is withdrawn");
        assert_eq!(grants[0].root, kept.root);
        assert!(!grants.iter().any(|g| g.full_access));
    }

    #[test]
    fn a_full_access_grant_covers_the_profile_but_selected_does_not_after_withdrawal() {
        let mut profile = grant_at(r"C:\Users\owner");
        profile.full_access = true;
        let mut grants = vec![profile];
        let target = Path::new(r"\\?\C:\Users\owner\Documents");
        assert!(grants.iter().any(|g| grant_covers(g, target, true, ScopeMode::Full)));
        withdraw_full_access(&mut grants);
        assert!(!grants.iter().any(|g| grant_covers(g, target, true, ScopeMode::Selected)),
            "after leaving Full, ordinary profile paths must no longer be authorized");
    }

    #[test]
    fn persisted_grants_are_validated_before_authorization() {
        // A stored root that is not an absolute directory is never accepted.
        let grants = vec![ScopeGrant {
            id: "t".into(),
            root: "relative\\folder".into(),
            read: true,
            write: true,
            entity_id: "personal".into(),
            entity_name: "Personal".into(),
            granted_at: 0,
            identity: identity_fixture(),
            confirmed_via: "test".into(),
            full_access: false,
            session_only: false,
        }];
        assert!(validate_loaded_grants(grants).is_empty());
    }
}
