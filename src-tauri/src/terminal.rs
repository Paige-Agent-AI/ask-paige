// PAIGE Desktop - scoped native terminal / process execution authority (Increment 1C).
//
// This module is the security authority for local subprocess execution. It is
// intentionally designed so the same process-spawn/stdio/kill machinery can be
// reused later for native MCP `stdio` server connections: a single managed
// process engine, not a duplicate one.
//
// Scope for Increment 1C:
// - Allowlisted development commands only.
// - Execution confined to authorized project roots (currently the lab directory).
// - Risk-based authority: read/standard-write run automatically; privileged or
//   materially destructive actions require explicit owner approval.
// - Output streaming, stdin write, process kill, and verifiable receipts.
// - No shell injection, no unrestricted PATH execution, no global system commands.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

// --- shared helpers with broker ---
#[link(name = "bcrypt")]
unsafe extern "system" {
    fn BCryptGenRandom(
        h_algorithm: *mut std::ffi::c_void,
        p_buffer: *mut u8,
        cb_buffer: u32,
        dw_flags: u32,
    ) -> i32;
}
const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x00000002;

fn os_random_bytes(buf: &mut [u8]) -> Result<(), String> {
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            buf.as_mut_ptr(),
            buf.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status != 0 {
        Err(format!("BCryptGenRandom failed: 0x{status:08x}"))
    } else {
        Ok(())
    }
}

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

// Compile-time authorized project roots. A command may only run inside one of
// these roots (or a subdirectory). An agent cannot extend this list at runtime.
// 1F (ANT-174): the real PAIGE Desktop source repository is owner-authorized.
// Root authority lives in the single dynamic scope registry (crate::scope),
// shared with the broker and the AI tool path. Terminal execution requires a
// write-capable root outside Observe mode; the broker consults
// scope::workspace_root_supported directly.

const APPROVAL_TTL_SECS: u64 = 300;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub enum TerminalRisk {
    Read,
    StandardWrite,
    Privileged,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TerminalExecuteRequest {
    pub command: String,
    pub args: Vec<String>,
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
}

#[derive(Clone, Serialize)]
pub struct TerminalSession {
    pub session_id: String,
    pub pid: u32,
    pub command_line: String,
    pub cwd: String,
    pub status: String,
    pub started_at: u64,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TerminalExecuteResponse {
    Session(TerminalSession),
    ApprovalRequired {
        token: String,
        reason: String,
        command_line: String,
    },
}

#[derive(Clone, Serialize, Deserialize)]
pub struct TerminalInputRequest {
    pub session_id: String,
    pub input: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct TerminalOutputRequest {
    pub session_id: String,
}

#[derive(Clone, Serialize)]
pub struct TerminalReceipt {
    pub session_id: String,
    pub command_line: String,
    pub cwd: String,
    pub exit_code: i32,
    pub started_at: u64,
    pub finished_at: u64,
    pub stdout_lines: usize,
    pub stderr_lines: usize,
    pub status: String,
}

#[derive(Clone, Serialize)]
pub struct TerminalOutputEvent {
    pub session_id: String,
    pub stream: String,
    pub line: String,
    pub timestamp: u64,
}

#[derive(Clone, Serialize)]
pub struct TerminalExitEvent {
    pub session_id: String,
    pub exit_code: i32,
    pub finished_at: u64,
    pub status: String,
}

// ---------------------------------------------------------------------------
// Command allowlist and risk classification
// ---------------------------------------------------------------------------

struct CommandProfile {
    name: &'static str,
    risk: TerminalRisk,
}

const ALLOWED_COMMANDS: &[CommandProfile] = &[
    CommandProfile { name: "cargo", risk: TerminalRisk::StandardWrite },
    CommandProfile { name: "node", risk: TerminalRisk::Read },
    CommandProfile { name: "npm", risk: TerminalRisk::StandardWrite },
    CommandProfile { name: "npx", risk: TerminalRisk::StandardWrite },
    CommandProfile { name: "pnpm", risk: TerminalRisk::StandardWrite },
    CommandProfile { name: "yarn", risk: TerminalRisk::StandardWrite },
    CommandProfile { name: "python", risk: TerminalRisk::Read },
    CommandProfile { name: "python3", risk: TerminalRisk::Read },
    CommandProfile { name: "pip", risk: TerminalRisk::StandardWrite },
    CommandProfile { name: "git", risk: TerminalRisk::StandardWrite },
    CommandProfile { name: "rustc", risk: TerminalRisk::Read },
    CommandProfile { name: "tsc", risk: TerminalRisk::Read },
    CommandProfile { name: "eslint", risk: TerminalRisk::Read },
    CommandProfile { name: "prettier", risk: TerminalRisk::StandardWrite },
    CommandProfile { name: "vitest", risk: TerminalRisk::Read },
    CommandProfile { name: "jest", risk: TerminalRisk::Read },
    CommandProfile { name: "mocha", risk: TerminalRisk::Read },
    CommandProfile { name: "cls", risk: TerminalRisk::Read },
    CommandProfile { name: "echo", risk: TerminalRisk::Read },
    CommandProfile { name: "dir", risk: TerminalRisk::Read },
];

const PRIVILEGED_NAMES: &[&str] = &[
    "del", "erase", "rd", "rmdir", "format", "diskpart", "reg", "net", "sc",
    "powercfg", "shutdown", "taskkill", "msiexec", "sdelete", "cipher", "takeown",
    "icacls", "cacls", "attrib", "fsutil", "vssadmin", "wbadmin", "dism", "sfc",
    "chkdsk", "defrag", "compact", "expand", "makecab", "extrac32", "robocopy",
    "xcopy", "move", "rename", "ren", "mklink", "cmd", "powershell", "pwsh",
    "bash", "sh", "zsh", "wsl", "curl", "wget", "certutil",
];

// Git subcommands that never mutate the repository, regardless of arguments
// (with the --output redirection guard applied separately).
const GIT_READ_SUBCOMMANDS: &[&str] = &[
    "status", "log", "diff", "show", "blame", "shortlog", "describe",
    "rev-parse", "ls-files", "cat-file", "count-objects",
];
// List-style subcommands are read-only only without a write operand or a
// mutating flag after them.
const SAFE_BRANCH_FLAGS: &[&str] = &[
    "-a", "--all", "-v", "-vv", "--verbose", "-r", "--remotes", "--list", "--show-current",
];
const SAFE_TAG_FLAGS: &[&str] = &["-l", "--list", "-n"];
const SAFE_REMOTE_FLAGS: &[&str] = &["-v", "--verbose"];
// Global git flags that consume the next argument as a value.
const GIT_VALUE_FLAGS: &[&str] = &[
    "-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix",
];

fn git_first_subcommand(args: &[String]) -> Option<(usize, &str)> {
    let mut expect_value = false;
    for (index, arg) in args.iter().enumerate() {
        if expect_value {
            expect_value = false;
            continue;
        }
        if arg == "--" {
            return None;
        }
        if arg.starts_with('-') {
            if !arg.contains('=') && GIT_VALUE_FLAGS.contains(&arg.as_str()) {
                expect_value = true;
            }
            continue;
        }
        return Some((index, arg.as_str()));
    }
    None
}

fn git_subcommand_is_read_only(args: &[String]) -> bool {
    let Some((index, sub)) = git_first_subcommand(args) else {
        return false;
    };
    let rest = &args[index + 1..];
    // Redirecting a read-only subcommand's output to a file is a write.
    if rest.iter().any(|a| a == "--output" || a.starts_with("--output=")) {
        return false;
    }
    if GIT_READ_SUBCOMMANDS.contains(&sub) {
        return true;
    }
    match sub {
        "branch" => rest.iter().all(|a| SAFE_BRANCH_FLAGS.contains(&a.as_str())),
        "tag" => rest.iter().all(|a| SAFE_TAG_FLAGS.contains(&a.as_str())),
        "remote" => rest.iter().all(|a| SAFE_REMOTE_FLAGS.contains(&a.as_str())),
        _ => false,
    }
}

pub fn classify_command(name: &str, args: &[String]) -> TerminalRisk {
    let lower = name.to_lowercase();

    // Explicitly privileged system tooling is never auto-approved.
    if PRIVILEGED_NAMES.contains(&lower.as_str()) {
        return TerminalRisk::Privileged;
    }

    // Some subcommands of otherwise-allowed tools are materially destructive.
    if lower == "git" {
        if args.iter().any(|a| a == "clean" || a == "reset") {
            return TerminalRisk::Privileged;
        }
        // Operation-specific: a bounded set of genuinely read-only git
        // subcommands is classified Read so PLAN mode can inspect a repository
        // without permitting arbitrary git usage.
        if git_subcommand_is_read_only(args) {
            return TerminalRisk::Read;
        }
    }

    if let Some(profile) = ALLOWED_COMMANDS.iter().find(|p| p.name.eq_ignore_ascii_case(&lower)) {
        profile.risk
    } else {
        // Unknown commands are treated as privileged until explicitly allowed.
        TerminalRisk::Privileged
    }
}

fn command_description(risk: TerminalRisk, command_line: &str) -> String {
    match risk {
        TerminalRisk::Read => format!("Read-only command: {command_line}"),
        TerminalRisk::StandardWrite => format!("Standard write command: {command_line}"),
        TerminalRisk::Privileged => format!("Privileged/destructive command requires approval: {command_line}"),
    }
}

// Resolve a command name to an absolute executable path using PATH/PATHEXT.
// Rejects explicit relative/absolute paths that contain path separators.
pub fn resolve_executable(name: &str) -> Result<PathBuf, String> {
    if name.is_empty() {
        return Err("empty command".to_string());
    }
    if name.contains('/') || name.contains('\\') {
        return Err("command paths are not allowed; use a command name only".to_string());
    }

    let path_var = std::env::var("PATH").map_err(|_| "PATH environment variable is not set".to_string())?;
    let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string());
    let exts: Vec<&str> = pathext.split(';').filter(|e| !e.is_empty()).collect();

    let base = name.to_lowercase();
    let explicit_extension = Path::new(name).extension().is_some();
    for dir in path_var.split(';') {
        if dir.is_empty() {
            continue;
        }
        let d = PathBuf::from(dir);
        // Windows Node installs an extensionless Unix shim next to npm.cmd.
        // Let PATHEXT choose a Windows launcher for a bare command name.
        let exact = d.join(name);
        if (!cfg!(windows) || explicit_extension) && exact.is_file() {
            return Ok(exact);
        }
        for ext in &exts {
            let candidate = d.join(format!("{base}{ext}"));
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }

    Err(format!("command '{name}' not found in PATH"))
}

// ---------------------------------------------------------------------------
// Root / cwd validation
// ---------------------------------------------------------------------------

fn validate_cwd(cwd: &str, allowed_roots: &[PathBuf]) -> Result<PathBuf, String> {
    let p = PathBuf::from(cwd);
    if !p.is_absolute() {
        return Err("working directory must be absolute".to_string());
    }
    let canon = std::fs::canonicalize(&p)
        .map_err(|e| format!("working directory is inaccessible: {e}"))?;
    if !canon.is_dir() {
        return Err("working directory is not a directory".to_string());
    }
    // The same protected-location invariant the broker applies must hold for
    // every native execution surface, including the terminal.
    if crate::scope::is_protected_path(&canon) {
        return Err("working directory is inside a protected PAIGE location".to_string());
    }
    let allowed = allowed_roots.iter().any(|r| canon == *r || canon.starts_with(r));
    if !allowed {
        return Err("working directory is outside authorized project roots".to_string());
    }
    Ok(canon)
}

// ---------------------------------------------------------------------------
// Process management
// ---------------------------------------------------------------------------

enum ControlMsg {
    Input(String),
    Kill,
}

enum SessionStatus {
    Running,
    Exited(i32),
    Killed,
    KillFailed,
}

struct ManagedSession {
    pid: u32,
    command_line: String,
    cwd: PathBuf,
    started_at: u64,
    status: SessionStatus,
    input_tx: mpsc::Sender<ControlMsg>,
    output: Vec<TerminalOutputEvent>,
    stdout_lines: usize,
    stderr_lines: usize,
}

pub struct TerminalState {
    next_id: u64,
    sessions: HashMap<String, ManagedSession>,
    receipts: Vec<TerminalReceipt>,
    pending: HashMap<String, PendingExecution>,
}

struct PendingExecution {
    request: TerminalExecuteRequest,
    resolved_exe: PathBuf,
    risk: TerminalRisk,
    command_line: String,
    created_at: u64,
}

impl TerminalState {
    pub fn new() -> Self {
        Self {
            next_id: 1,
            sessions: HashMap::new(),
            receipts: Vec::new(),
            pending: HashMap::new(),
        }
    }
}

// Validate a cwd from the request, or fall back to the first valid allowed root.
// Fail closed when no authorized root is available: never panic, never launch.
// The allowed roots always come from the single dynamic scope registry.
fn resolve_cwd(requested: Option<&str>) -> Result<PathBuf, String> {
    let allowed = crate::scope::workspace_roots();
    if let Some(cwd) = requested {
        return validate_cwd(cwd, &allowed);
    }
    allowed
        .first()
        .cloned()
        .ok_or_else(|| "no authorized project root is available; execution refused (fail closed)".to_string())
}

fn format_command_line(command: &str, args: &[String]) -> String {
    let mut parts = vec![command.to_string()];
    parts.extend(args.iter().cloned());
    // Simple, safe display; not shell-quoted.
    parts.join(" ")
}

// Garbage-collect expired pending approval tokens. Expired tokens were already
// rejected at approval time; this sweep removes them from memory.
fn sweep_expired_pending(state: &Mutex<TerminalState>) {
    let now = now_secs();
    let mut s = state.lock().unwrap();
    s.pending
        .retain(|_, p| now.saturating_sub(p.created_at) <= APPROVAL_TTL_SECS);
}

fn spawn_and_manage(
    app: AppHandle,
    state: &Mutex<TerminalState>,
    request: TerminalExecuteRequest,
    resolved_exe: PathBuf,
    command_line: String,
    _risk: TerminalRisk,
) -> Result<TerminalSession, String> {
    let cwd = resolve_cwd(request.cwd.as_deref())?;

    let mut cmd = Command::new(&resolved_exe);
    cmd.args(&request.args)
        .current_dir(&cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(Stdio::piped());

    if !request.env.is_empty() {
        cmd.envs(&request.env);
    }

    let mut child = cmd.spawn().map_err(|e| format!("failed to spawn process: {e}"))?;
    let pid = child.id();
    let stdout = child.stdout.take().ok_or("failed to capture stdout")?;
    let stderr = child.stderr.take().ok_or("failed to capture stderr")?;
    let stdin = child.stdin.take().ok_or("failed to capture stdin")?;

    let session_id = {
        let mut s = state.lock().unwrap();
        let id = format!("term-{}", s.next_id);
        s.next_id += 1;
        id
    };

    let started_at = now_secs();
    let sid_out = session_id.clone();
    let sid_err = session_id.clone();
    let sid_exit = session_id.clone();
    let command_line_out = command_line.clone();
    let cwd_out = cwd.clone();

    // stdout reader
    let app_stdout = app.clone();
    thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            if let Ok(line) = line {
                let event = TerminalOutputEvent {
                    session_id: sid_out.clone(),
                    stream: "stdout".to_string(),
                    line,
                    timestamp: now_secs(),
                };
                let _ = app_stdout.emit("terminal-output", &event);
                if let Some(ts) = app_stdout.try_state::<Mutex<TerminalState>>() {
                    let mut s = ts.lock().unwrap();
                    if let Some(sess) = s.sessions.get_mut(&sid_out) {
                        if sess.output.len() < 10_000 {
                            sess.output.push(event);
                        }
                        sess.stdout_lines += 1;
                    }
                }
            }
        }
    });

    // stderr reader
    let app_stderr = app.clone();
    thread::spawn(move || {
        let reader = BufReader::new(stderr);
        for line in reader.lines() {
            if let Ok(line) = line {
                let event = TerminalOutputEvent {
                    session_id: sid_err.clone(),
                    stream: "stderr".to_string(),
                    line,
                    timestamp: now_secs(),
                };
                let _ = app_stderr.emit("terminal-output", &event);
                if let Some(ts) = app_stderr.try_state::<Mutex<TerminalState>>() {
                    let mut s = ts.lock().unwrap();
                    if let Some(sess) = s.sessions.get_mut(&sid_err) {
                        if sess.output.len() < 10_000 {
                            sess.output.push(event);
                        }
                        sess.stderr_lines += 1;
                    }
                }
            }
        }
    });

    // process manager / waiter / input / kill
    let (ctrl_tx, ctrl_rx) = mpsc::channel::<ControlMsg>();
    {
        let mut s = state.lock().unwrap();
        s.sessions.insert(
            session_id.clone(),
            ManagedSession {
                pid,
                command_line: command_line.clone(),
                cwd: cwd.clone(),
                started_at,
                status: SessionStatus::Running,
                input_tx: ctrl_tx,
                output: Vec::new(),
                stdout_lines: 0,
                stderr_lines: 0,
            },
        );
    }

    let app_manager = app.clone();
    let _state_manager = state;
    thread::spawn(move || {
        let mut stdin = stdin;
        let mut kill_error: Option<String> = None;
        let mut kill_requested = false;
        let exit_code = loop {
            match ctrl_rx.recv_timeout(Duration::from_millis(100)) {
                Ok(ControlMsg::Input(text)) => {
                    let _ = stdin.write_all(text.as_bytes());
                    let _ = stdin.write_all(b"\n");
                    let _ = stdin.flush();
                }
                Ok(ControlMsg::Kill) => {
                    kill_requested = true;
                    // Verify the actual kill result and report failures truthfully.
                    if let Err(e) = kill_process_tree(pid) {
                        kill_error = Some(e);
                    }
                    // After asking Windows to kill the tree, wait for the child.
                    let _ = child.wait();
                    break -1;
                }
                Err(RecvTimeoutError::Timeout) => {
                    if let Ok(Some(status)) = child.try_wait() {
                        break status.code().unwrap_or(-1);
                    }
                }
                Err(RecvTimeoutError::Disconnected) => {
                    break child.wait().map(|s| s.code().unwrap_or(-1)).unwrap_or(-1);
                }
            }
        };

        let finished_at = now_secs();
        // Report the termination truthfully:
        // - normal exit -> "exited"
        // - kill requested and taskkill succeeded -> "killed"
        // - kill requested but taskkill failed -> "kill_failed: <error>"
        let status_str = if !kill_requested {
            "exited".to_string()
        } else if let Some(e) = &kill_error {
            format!("kill_failed: {e}")
        } else {
            "killed".to_string()
        };

        let _ = app_manager.emit(
            "terminal-exit",
            &TerminalExitEvent {
                session_id: sid_exit.clone(),
                exit_code,
                finished_at,
                status: status_str.clone(),
            },
        );

        // Update state and store receipt.
        if let Some(ts) = app_manager.try_state::<Mutex<TerminalState>>() {
            let mut s = ts.lock().unwrap();
            let mut stdout_count = 0usize;
            let mut stderr_count = 0usize;
            if let Some(sess) = s.sessions.get_mut(&sid_exit) {
                // Report termination truthfully: normal exit, verified kill, or
                // failed kill (uncertain termination) as distinct states.
                sess.status = if !kill_requested {
                    SessionStatus::Exited(exit_code)
                } else if kill_error.is_some() {
                    SessionStatus::KillFailed
                } else {
                    SessionStatus::Killed
                };
                stdout_count = sess.stdout_lines;
                stderr_count = sess.stderr_lines;
            }
            s.receipts.push(TerminalReceipt {
                session_id: sid_exit.clone(),
                command_line: command_line_out.clone(),
                cwd: display_path(&cwd_out),
                exit_code,
                started_at,
                finished_at,
                stdout_lines: stdout_count,
                stderr_lines: stderr_count,
                status: status_str,
            });
        }
    });

    Ok(TerminalSession {
        session_id,
        pid,
        command_line,
        cwd: display_path(&cwd),
        status: "running".to_string(),
        started_at,
    })
}

fn kill_process_tree(pid: u32) -> Result<(), String> {
    let status = Command::new("taskkill")
        .args(["/F", "/T", "/PID", &pid.to_string()])
        .status()
        .map_err(|e| format!("failed to run taskkill: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("taskkill exited with {status}"))
    }
}

// ---------------------------------------------------------------------------
// Programmatic synchronous execution (shared engine, used by the Ask PAIGE
// tool loop in Increment 1E). Same allowlist, classification, cwd validation
// and fail-closed root handling as the interactive terminal.
// ---------------------------------------------------------------------------

const SYNC_MAX_OUTPUT_BYTES: usize = 256 * 1024;
const SYNC_TIMEOUT_SECS: u64 = 180;

#[derive(Clone, Serialize)]
pub struct SyncRunResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub killed: bool,
    pub command_line: String,
    pub cwd: String,
}

/// Run an allowlisted command to completion and capture its output.
/// Read/StandardWrite commands run directly. Privileged commands are REJECTED
/// here (they require the interactive owner-approval flow) unless
/// `approved` is true, set only after the owner approved via the native dialog.
pub fn run_to_completion(
    _state: &Mutex<TerminalState>,
    command: &str,
    args: &[String],
    cwd: Option<&str>,
    approved: bool,
) -> Result<SyncRunResult, String> {
    let workdir = resolve_cwd(cwd)?;
    run_to_completion_at(command, args, &workdir, approved)
}

/// Ask PAIGE checks the broker root and obtains native confirmation before calling this.
pub(crate) const SPAWN_FAILED: &str = "failed to spawn process: ";

pub(crate) fn run_confirmed_workflow_test(command: &str, args: &[String], workdir: &Path) -> Result<SyncRunResult, String> {
    run_to_completion_at(command, args, workdir, false)
}

fn run_to_completion_at(command: &str, args: &[String], workdir: &Path, approved: bool) -> Result<SyncRunResult, String> {
    let command = command.trim().to_string();
    let risk = classify_command(&command, args);
    if risk == TerminalRisk::Privileged && !approved {
        return Err("privileged/destructive command requires explicit owner approval".to_string());
    }
    let resolved_exe = resolve_executable(&command)?;
    let command_line = format_command_line(&command, args);

    let mut cmd = Command::new(&resolved_exe);
    cmd.args(args)
        .current_dir(&workdir)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(Stdio::null());

    // Scoped offline Tauri tests must never inherit the live Ask PAIGE profile.
    // This isolates configuration and credentials, not arbitrary repository code.
    if command.eq_ignore_ascii_case("cargo") && args.starts_with(&[
        "test".into(),"--offline".into(),"--locked".into(),"--manifest-path".into(),
        "src-tauri/Cargo.toml".into(),"--lib".into()
    ]) {
        let manifest=workdir.join("src-tauri").join("Cargo.toml");
        let root=std::fs::canonicalize(workdir).map_err(|_|"Test workspace unavailable.")?;
        if std::fs::canonicalize(&manifest).ok()!=Some(root.join("src-tauri").join("Cargo.toml")){
            return Err("Check the project manifest location before testing.".into());
        }
        let stamp=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .map_err(|_|"Clock unavailable.")?.as_nanos();
        let scratch=std::env::temp_dir().join(format!("paige-cargo-{}-{stamp}",std::process::id()));
        std::fs::create_dir(&scratch).map_err(|_|"Cannot isolate the test profile.")?;
        cmd.env_clear();
        for key in ["SystemRoot","SystemDrive","WINDIR","PATH","PATHEXT","COMSPEC","PROGRAMFILES",
            "PROGRAMFILES(X86)","PROGRAMW6432","PROGRAMDATA","NUMBER_OF_PROCESSORS","PROCESSOR_ARCHITECTURE",
            "RUSTUP_HOME","CARGO_HOME"] {
            if let Some(value)=std::env::var_os(key){cmd.env(key,value);}
        }
        if let Some(user)=std::env::var_os("USERPROFILE") {
            let home=PathBuf::from(user);
            if std::env::var_os("RUSTUP_HOME").is_none(){cmd.env("RUSTUP_HOME",home.join(".rustup"));}
            if std::env::var_os("CARGO_HOME").is_none(){cmd.env("CARGO_HOME",home.join(".cargo"));}
        }
        for key in ["PAIGE_TEST_CONFIG_DIR","APPDATA","LOCALAPPDATA","USERPROFILE","HOME","TMP","TEMP"] {
            cmd.env(key,&scratch);
        }
        cmd.env("CARGO_NET_OFFLINE","true").env("CARGO_BUILD_JOBS","3")
            .env("CARGO_INCREMENTAL","0").env("CARGO_PROFILE_TEST_DEBUG","0")
            .env("CARGO_PROFILE_DEV_DEBUG","0").env("RUST_TEST_THREADS","2");
    }
    let mut child = cmd.spawn().map_err(|e| format!("{SPAWN_FAILED}{e}"))?;
    let pid = child.id();
    let mut stdout_pipe = child.stdout.take().ok_or("failed to capture stdout")?;
    let mut stderr_pipe = child.stderr.take().ok_or("failed to capture stderr")?;

    let (tx_out, rx_out) = mpsc::channel::<Vec<u8>>();
    let (tx_err, rx_err) = mpsc::channel::<Vec<u8>>();
    thread::spawn(move || {
        let mut buf = Vec::new();
        if std::io::Read::read_to_end(&mut stdout_pipe, &mut buf).is_err() {
            // A partial stream may end with a complete-looking test summary.
            buf.extend_from_slice(b"\n[stdout read interrupted]\n");
        }
        let _ = tx_out.send(buf);
    });
    thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = std::io::Read::read_to_end(&mut stderr_pipe, &mut buf);
        let _ = tx_err.send(buf);
    });

    let deadline = std::time::Instant::now() + Duration::from_secs(SYNC_TIMEOUT_SECS);
    let mut timed_out = false;
    let mut killed = false;
    let exit_code;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                exit_code = status.code().unwrap_or(-1);
                break;
            }
            Ok(None) => {
                if std::time::Instant::now() >= deadline {
                    timed_out = true;
                    killed = true;
                    let _ = kill_process_tree(pid);
                    exit_code = child.wait().map(|s| s.code().unwrap_or(-1)).unwrap_or(-1);
                    break;
                }
                thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("failed to wait for process: {e}")),
        }
    }

    let stdout_bytes = rx_out.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
    let stderr_bytes = rx_err.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
    let cap = |b: Vec<u8>| -> String {
        let cut = &b[..b.len().min(SYNC_MAX_OUTPUT_BYTES)];
        let s = String::from_utf8_lossy(cut).to_string();
        if b.len() > SYNC_MAX_OUTPUT_BYTES {
            format!("{s}\n... [output truncated at {} bytes]", SYNC_MAX_OUTPUT_BYTES)
        } else {
            s
        }
    };

    Ok(SyncRunResult {
        exit_code,
        stdout: cap(stdout_bytes),
        stderr: cap(stderr_bytes),
        timed_out,
        killed,
        command_line,
        cwd: display_path(&workdir),
    })
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn terminal_execute(
    app: AppHandle,
    state: tauri::State<Mutex<TerminalState>>,
    request: TerminalExecuteRequest,
) -> Result<TerminalExecuteResponse, String> {
    // Garbage-collect expired approval tokens from previous requests.
    sweep_expired_pending(state.inner());

    let command = request.command.trim().to_string();
    let risk = classify_command(&command, &request.args);
    let resolved_exe = resolve_executable(&command)?;
    let command_line = format_command_line(&command, &request.args);

    // Privileged/destructive commands require explicit owner approval.
    if risk == TerminalRisk::Privileged {
        let mut raw = [0u8; 32];
        os_random_bytes(&mut raw).map_err(|e| format!("secure RNG failed: {e}"))?;
        let token = hex::encode(raw);
        let reason = command_description(risk, &command_line);
        {
            let mut s = state.lock().unwrap();
            s.pending.insert(
                token.clone(),
                PendingExecution {
                    request,
                    resolved_exe,
                    risk,
                    command_line: command_line.clone(),
                    created_at: now_secs(),
                },
            );
        }
        return Ok(TerminalExecuteResponse::ApprovalRequired {
            token,
            reason,
            command_line,
        });
    }

    let session = spawn_and_manage(app, state.inner(), request, resolved_exe, command_line, risk)?;
    Ok(TerminalExecuteResponse::Session(session))
}

#[tauri::command]
pub fn terminal_execute_approved(
    app: AppHandle,
    state: tauri::State<Mutex<TerminalState>>,
    token: String,
) -> Result<TerminalExecuteResponse, String> {
    let pending = {
        let mut s = state.lock().unwrap();
        let p = s.pending.remove(&token).ok_or("unknown or expired approval token")?;
        if now_secs().saturating_sub(p.created_at) > APPROVAL_TTL_SECS {
            return Err("approval token expired".to_string());
        }
        p
    };

    let session = spawn_and_manage(
        app,
        state.inner(),
        pending.request,
        pending.resolved_exe,
        pending.command_line,
        pending.risk,
    )?;
    Ok(TerminalExecuteResponse::Session(session))
}

#[tauri::command]
pub fn terminal_input(
    state: tauri::State<Mutex<TerminalState>>,
    request: TerminalInputRequest,
) -> Result<(), String> {
    let s = state.lock().unwrap();
    let sess = s
        .sessions
        .get(&request.session_id)
        .ok_or("unknown session")?;
    match sess.status {
        SessionStatus::Running => {
            sess.input_tx
                .send(ControlMsg::Input(request.input))
                .map_err(|_| "session input channel closed".to_string())?;
            Ok(())
        }
        _ => Err("session is not running".to_string()),
    }
}

#[tauri::command]
pub fn terminal_kill(state: tauri::State<Mutex<TerminalState>>, session_id: String) -> Result<(), String> {
    let s = state.lock().unwrap();
    let sess = s.sessions.get(&session_id).ok_or("unknown session")?;
    match sess.status {
        SessionStatus::Running => {
            sess.input_tx
                .send(ControlMsg::Kill)
                .map_err(|_| "session control channel closed".to_string())?;
            Ok(())
        }
        _ => Err("session is not running".to_string()),
    }
}

/// Scope revocation support: kill every running session whose working
/// directory is no longer inside one of the authorized roots. Returns the
/// number of sessions signalled to stop. Exited sessions are left alone.
pub(crate) fn kill_sessions_outside(state: &Mutex<TerminalState>, keep: &[PathBuf]) -> usize {
    let s = state.lock().unwrap();
    let mut stopped = 0;
    for sess in s.sessions.values() {
        if !matches!(sess.status, SessionStatus::Running) {
            continue;
        }
        let inside = keep.iter().any(|root| sess.cwd == *root || sess.cwd.starts_with(root));
        if !inside && sess.input_tx.send(ControlMsg::Kill).is_ok() {
            stopped += 1;
        }
    }
    stopped
}

#[tauri::command]
pub fn terminal_list(state: tauri::State<Mutex<TerminalState>>) -> Vec<TerminalSession> {
    let s = state.lock().unwrap();
    s.sessions
        .iter()
        .map(|(id, sess)| TerminalSession {
            session_id: id.clone(),
            pid: sess.pid,
            command_line: sess.command_line.clone(),
            cwd: display_path(&sess.cwd),
            status: match sess.status {
                SessionStatus::Running => "running".to_string(),
                SessionStatus::Exited(c) => format!("exited:{c}"),
                SessionStatus::Killed => "killed".to_string(),
                SessionStatus::KillFailed => "kill_failed".to_string(),
            },
            started_at: sess.started_at,
        })
        .collect()
}

#[tauri::command]
pub fn terminal_receipts(state: tauri::State<Mutex<TerminalState>>) -> Vec<TerminalReceipt> {
    state.lock().unwrap().receipts.clone()
}

#[tauri::command]
pub fn terminal_output(
    state: tauri::State<Mutex<TerminalState>>,
    request: TerminalOutputRequest,
) -> Vec<TerminalOutputEvent> {
    let s = state.lock().unwrap();
    s.sessions
        .get(&request.session_id)
        .map(|sess| sess.output.clone())
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// Unit tests for pure logic
// ---------------------------------------------------------------------------
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_known_commands() {
        assert_eq!(classify_command("cargo", &[]), TerminalRisk::StandardWrite);
        assert_eq!(classify_command("node", &[]), TerminalRisk::Read);
        assert_eq!(classify_command("dir", &[]), TerminalRisk::Read);
    }

    #[test]
    fn classify_privileged_names() {
        assert_eq!(classify_command("del", &[]), TerminalRisk::Privileged);
        assert_eq!(classify_command("powershell", &[]), TerminalRisk::Privileged);
        assert_eq!(classify_command("cmd", &[]), TerminalRisk::Privileged);
    }

    #[test]
    fn classify_git_destructive_subcommands() {
        assert_eq!(classify_command("git", &["clean".into(), "-fd".into()]), TerminalRisk::Privileged);
        assert_eq!(classify_command("git", &["reset".into(), "--hard".into()]), TerminalRisk::Privileged);
    }

    #[test]
    fn classify_read_only_git_subcommands() {
        assert_eq!(classify_command("git", &["status".into()]), TerminalRisk::Read);
        assert_eq!(classify_command("git", &["status".into(), "--porcelain".into()]), TerminalRisk::Read);
        assert_eq!(classify_command("git", &["log".into(), "--oneline".into(), "-5".into()]), TerminalRisk::Read);
        assert_eq!(classify_command("git", &["diff".into(), "HEAD".into()]), TerminalRisk::Read);
        assert_eq!(classify_command("git", &["show".into(), "HEAD:README.md".into()]), TerminalRisk::Read);
        assert_eq!(classify_command("git", &["-C".into(), "some\\path".into(), "status".into()]), TerminalRisk::Read);
        assert_eq!(classify_command("git", &["--no-pager".into(), "log".into()]), TerminalRisk::Read);
        assert_eq!(classify_command("git", &["branch".into()]), TerminalRisk::Read);
        assert_eq!(classify_command("git", &["branch".into(), "-a".into()]), TerminalRisk::Read);
        assert_eq!(classify_command("git", &["tag".into(), "-l".into()]), TerminalRisk::Read);
        assert_eq!(classify_command("git", &["remote".into(), "-v".into()]), TerminalRisk::Read);
    }

    #[test]
    fn classify_git_writes_and_output_redirection_stay_blocked() {
        assert_eq!(classify_command("git", &["branch".into(), "feature".into()]), TerminalRisk::StandardWrite);
        assert_eq!(classify_command("git", &["branch".into(), "-D".into(), "feature".into()]), TerminalRisk::StandardWrite);
        assert_eq!(classify_command("git", &["tag".into(), "v1.0".into()]), TerminalRisk::StandardWrite);
        assert_eq!(classify_command("git", &["remote".into(), "add".into(), "origin".into(), "url".into()]), TerminalRisk::StandardWrite);
        assert_eq!(classify_command("git", &["commit".into(), "-m".into(), "x".into()]), TerminalRisk::StandardWrite);
        assert_eq!(classify_command("git", &["push".into()]), TerminalRisk::StandardWrite);
        assert_eq!(classify_command("git", &["checkout".into(), "main".into()]), TerminalRisk::StandardWrite);
        assert_eq!(classify_command("git", &["config".into(), "user.name".into()]), TerminalRisk::StandardWrite);
        assert_eq!(classify_command("git", &["diff".into(), "--output=leak.txt".into()]), TerminalRisk::StandardWrite);
        assert_eq!(classify_command("git", &["diff".into(), "--output".into(), "leak.txt".into()]), TerminalRisk::StandardWrite);
    }

    #[test]
    fn classify_unknown_as_privileged() {
        assert_eq!(classify_command("unknown-tool", &[]), TerminalRisk::Privileged);
    }

    #[test]
    fn resolve_finds_common_commands() {
        // cargo should be on PATH in a normal dev environment.
        let r = resolve_executable("cargo");
        assert!(r.is_ok(), "cargo should resolve on PATH: {r:?}");
        let p = r.unwrap();
        assert!(p.is_file());
    }

    #[test]
    fn resolve_rejects_paths() {
        assert!(resolve_executable(r"C:\Windows\System32\cmd.exe").is_err());
        assert!(resolve_executable("..\\evil").is_err());
    }

    #[test]
    fn validate_cwd_inside_root() {
        let _scope = crate::secrets::scope_test_config_dir("validate_cwd_inside_root");
        let root = std::fs::canonicalize(std::env::temp_dir()).unwrap();
        let allowed = vec![root.clone()];
        let sub = root.join("paige-terminal-test-sub");
        let _ = std::fs::create_dir_all(&sub);
        let res = validate_cwd(&sub.to_string_lossy().to_string(), &allowed);
        assert!(res.is_ok(), "{res:?}");
        assert!(res.unwrap().starts_with(&root));
    }

    #[test]
    fn validate_cwd_rejects_outside_root() {
        let _scope = crate::secrets::scope_test_config_dir("validate_cwd_rejects_outside_root");
        let root = std::env::temp_dir();
        let allowed = vec![root.clone()];
        let res = validate_cwd(r"C:\Windows", &allowed);
        assert!(res.is_err());
    }

    #[test]
    fn resolve_cwd_fails_closed_with_no_allowed_roots() {
        let _scope = crate::secrets::scope_test_config_dir("resolve_cwd_fails_closed_with_no_allowed_roots");
        // An empty authorized-root set must fail closed for any existing path:
        // never panic, never launch a command.
        let res = validate_cwd(
            &std::env::temp_dir().to_string_lossy(),
            &[],
        );
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("outside authorized"));
    }

    #[test]
    fn resolve_cwd_honors_requested_cwd() {
        let _scope = crate::secrets::scope_test_config_dir("resolve_cwd_honors_requested_cwd");
        let root = std::fs::canonicalize(std::env::temp_dir()).unwrap();
        let sub = root.join("paige-terminal-test-sub2");
        let _ = std::fs::create_dir_all(&sub);
        let res = validate_cwd(sub.to_string_lossy().to_string().as_str(), &[root]);
        assert!(res.is_ok(), "{res:?}");
    }

    #[test]
    fn sweep_removes_expired_pending_tokens() {
        let mut s = TerminalState {
            next_id: 1,
            sessions: HashMap::new(),
            receipts: Vec::new(),
            pending: HashMap::new(),
        };
        let old_req = TerminalExecuteRequest {
            command: "cmd".to_string(),
            args: vec![],
            cwd: None,
            env: HashMap::new(),
        };
        let old_resolved = PathBuf::from("x");
        let old_time = now_secs().saturating_sub(APPROVAL_TTL_SECS + 60);
        s.pending.insert(
            "expired".to_string(),
            PendingExecution {
                request: old_req,
                resolved_exe: old_resolved,
                risk: TerminalRisk::Privileged,
                command_line: "cmd".to_string(),
                created_at: old_time,
            },
        );
        s.pending.insert(
            "fresh".to_string(),
            PendingExecution {
                request: TerminalExecuteRequest {
                    command: "cmd".to_string(),
                    args: vec![],
                    cwd: None,
                    env: HashMap::new(),
                },
                resolved_exe: PathBuf::from("x"),
                risk: TerminalRisk::Privileged,
                command_line: "cmd".to_string(),
                created_at: now_secs(),
            },
        );
        let state = Mutex::new(s);
        sweep_expired_pending(&state);
        let s = state.lock().unwrap();
        assert!(!s.pending.contains_key("expired"));
        assert!(s.pending.contains_key("fresh"));
    }
}
