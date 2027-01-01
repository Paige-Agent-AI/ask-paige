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
use std::sync::atomic::{AtomicBool, Ordering};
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
    pub output_complete: bool,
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
    pub output_complete: bool,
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
        return Err(crate::scope::protection_note(&canon));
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
    Draining,
    Running,
    Exited(i32),
    Killed,
    KillFailed,
}

struct ManagedSession {
    chat: Option<String>,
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
    sessions: HashMap<String, ManagedSession>,
    receipts: Vec<TerminalReceipt>,
    pending: HashMap<String, PendingExecution>,
}

struct PendingExecution {
    chat: Option<String>,
    request: TerminalExecuteRequest,
    resolved_exe: PathBuf,
    risk: TerminalRisk,
    command_line: String,
    created_at: u64,
}

impl TerminalState {
    pub fn new() -> Self {
        Self {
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

fn readers_done(rx: &mpsc::Receiver<bool>, limit: Duration) -> bool {
    let started = std::time::Instant::now();
    let mut complete = true;
    for _ in 0..2 {
        match rx.recv_timeout(limit.saturating_sub(started.elapsed())) {
            Ok(ok) => complete &= ok,
            Err(_) => return false,
        }
    }
    complete
}

fn record_stream(app: &AppHandle, id: &str, stream: &str, pipe: impl std::io::Read) -> bool {
    let mut complete = true;
    for result in BufReader::new(pipe).lines() {
        let line = match result {
            Ok(line) => line,
            Err(e) if e.kind() == std::io::ErrorKind::InvalidData => {
                complete = false;
                continue;
            }
            Err(_) => return false,
        };
        let event = TerminalOutputEvent {
            session_id: id.to_owned(), stream: stream.to_owned(), line, timestamp: now_secs(),
        };
        if let Some(ts) = app.try_state::<Mutex<TerminalState>>() {
            let mut state = ts.lock().unwrap();
            if let Some(session) = state.sessions.get_mut(id) {
                if session.output.len() < 10_000 {
                    session.output.push(event.clone());
                } else {
                    complete = false;
                }
                if stream == "stdout" {
                    session.stdout_lines += 1;
                } else {
                    session.stderr_lines += 1;
                }
            } else {
                complete = false;
            }
        } else {
            complete = false;
        }
        let _ = app.emit("terminal-output", &event);
    }
    complete
}

fn spawn_and_manage(
    app: AppHandle,
    state: &Mutex<TerminalState>,
    request: TerminalExecuteRequest,
    resolved_exe: PathBuf,
    command_line: String,
    _risk: TerminalRisk,
    chat: Option<String>,
) -> Result<TerminalSession, String> {
    let cwd = resolve_cwd(request.cwd.as_deref())?;

    // Never alias a prior process after an application restart. Fail before spawn.
    let mut nonce = [0u8; 16];
    os_random_bytes(&mut nonce)?;
    let session_id = format!("term-{}", hex::encode(nonce));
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

    let started_at = now_secs();
    let sid_out = session_id.clone();
    let sid_err = session_id.clone();
    let sid_exit = session_id.clone();
    let command_line_out = command_line.clone();
    let cwd_out = cwd.clone();

    // process manager / waiter / input / kill
    let (ctrl_tx, ctrl_rx) = mpsc::channel::<ControlMsg>();
    {
        let mut s = state.lock().unwrap();
        s.sessions.insert(
            session_id.clone(),
            ManagedSession {
                chat,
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

    // The session must exist before either reader can publish its first line.
    let (done, drained) = mpsc::channel();
    let out_done = done.clone();
    let out_app = app.clone();
    thread::spawn(move || {
        let complete = record_stream(&out_app, &sid_out, "stdout", stdout);
        let _ = out_done.send(complete);
    });
    let err_app = app.clone();
    thread::spawn(move || {
        let complete = record_stream(&err_app, &sid_err, "stderr", stderr);
        let _ = done.send(complete);
    });

    let app_manager = app.clone();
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

        // Do not hold the terminal mutex across IO. The process no longer accepts
        // input or cancellation, but inherited pipes can outlive it.
        if let Some(ts) = app_manager.try_state::<Mutex<TerminalState>>() {
            if let Some(sess) = ts.lock().unwrap().sessions.get_mut(&sid_exit) {
                sess.status = SessionStatus::Draining;
            }
        }
        let output_complete = readers_done(&drained, Duration::from_secs(2));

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
                output_complete,
                session_id: sid_exit.clone(),
                command_line: command_line_out.clone(),
                cwd: display_path(&cwd_out),
                exit_code,
                started_at,
                finished_at,
                stdout_lines: stdout_count,
                stderr_lines: stderr_count,
                status: status_str.clone(),
            });
        }
        // An exit listener can immediately fetch the settled receipt.
        let _ = app_manager.emit(
            "terminal-exit",
            &TerminalExitEvent {
                session_id: sid_exit.clone(),
                output_complete,
                exit_code,
                finished_at,
                status: status_str.clone(),
            },
        );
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
    use std::os::windows::process::CommandExt;
    // No project or PATH lookup. This receives only an owned child's PID.
    let mut stop = Command::new(r"C:\Windows\System32\taskkill.exe")
        .creation_flags(0x08000000)
        .args(["/F", "/T", "/PID", &pid.to_string()])
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("failed to run taskkill: {e}"))?;
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(status) = stop.try_wait().map_err(|e| e.to_string())? {
            return status.success().then_some(()).ok_or_else(|| format!("taskkill exited with {status}"));
        }
        if std::time::Instant::now() >= deadline {
            let _ = stop.kill();
            return Err("Process tree stop could not be verified.".into());
        }
        thread::sleep(Duration::from_millis(25));
    }
}

// ---------------------------------------------------------------------------
// Programmatic synchronous execution (shared engine, used by the Ask PAIGE
// tool loop in Increment 1E). Same allowlist, classification, cwd validation
// and fail-closed root handling as the interactive terminal.
// ---------------------------------------------------------------------------

const SYNC_MAX_OUTPUT_BYTES: usize = 256 * 1024;

/// Filter the in-memory capture before it becomes a tool receipt, checkpoint,
/// UI event or model input. A best-effort guard, not a secret-store boundary.
pub(crate) fn diagnostic_text(input: &str) -> (String, bool) {
    let mut output = String::with_capacity(input.len());
    let mut filtered = false;
    let mut private_block = false;
    let mut continuation = false;
    for line in input.split_inclusive('\n') {
        let lower = line.to_ascii_lowercase();
        let compact: String = lower.chars().filter(|c| !matches!(c, ' ' | '\t' | '"' | '\'' | '_' | '-' | '\r' | '\0')).collect();
        let key_start = lower.contains("-----begin ") && lower.contains("private key-----");
        let key_end = lower.contains("-----end ") && lower.contains("private key-----");
        let assignment = ["authorization", "apikey", "accesskey", "token", "secret", "password",
            "passwd", "connectionstring", "cookie", "signature", "credential", "privatekey"]
            .iter().any(|key| compact.match_indices(key).any(|(at, word)| {
                compact[at+word.len()..].starts_with([':', '='])
            }));
        let url_auth = lower.split("://").skip(1).any(|s| s.split(['/', '?', '#', ' ', '\t']).next().is_some_and(|host| host.contains('@')));
        let sensitive = private_block || key_start || key_end || continuation || assignment || url_auth
            || ["bearer ", "--password ", "--token ", "--api-key ", "github_pat_", "ghp_", "sk-proj-", "sk-ant-", "x-api-key ", "x-amz-security-token "]
                .iter().any(|s| lower.contains(s));
        private_block = (private_block || key_start) && !key_end;
        continuation = (assignment && compact.trim_end().ends_with([':', '=']))
            || (sensitive && line.trim_end().ends_with('\\'))
            || line.trim_end()=="[Output shortened]";
        if sensitive {
            filtered = true;
            output.push_str("[Sensitive diagnostic withheld]");
            if line.ends_with('\n') { output.push('\n'); }
        } else {
            output.push_str(line);
        }
    }
    (output, filtered)
}
const SYNC_TIMEOUT_SECS: u64 = 180;

#[derive(Clone, Serialize)]
pub struct SyncRunResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub killed: bool,
    pub cancelled: bool,
    pub output_complete: bool,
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
    cancel: &AtomicBool,
) -> Result<SyncRunResult, String> {
    let workdir = resolve_cwd(cwd)?;
    run_to_completion_at(command, args, &workdir, approved, cancel)
}

/// Ask PAIGE checks the broker root and obtains native confirmation before calling this.
pub(crate) const SPAWN_FAILED: &str = "failed to spawn process: ";

pub(crate) fn run_confirmed_workflow_test(command: &str, args: &[String], workdir: &Path, cancel: &AtomicBool) -> Result<SyncRunResult, String> {
    run_to_completion_at(command, args, workdir, false, cancel)
}

fn run_to_completion_at(command: &str, args: &[String], workdir: &Path, approved: bool, cancel: &AtomicBool) -> Result<SyncRunResult, String> {
    if cancel.load(Ordering::Acquire) { return Err("cancelled".into()); }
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
    supervise(&mut cmd, command_line, workdir, cancel, Duration::from_secs(SYNC_TIMEOUT_SECS))
}

pub(crate) const STOP_UNKNOWN: &str = "Command may still be running. Check its effects before retrying.";

// Keep draining after the capture limit so a verbose test cannot deadlock on a full pipe.
// Preserve the last diagnostics and distinguish a shortened or broken stream from success.
fn capture(mut pipe: impl std::io::Read) -> (String, bool) {
    use std::io::Read;
    let mut data = Vec::new();
    let first = pipe.by_ref().take((SYNC_MAX_OUTPUT_BYTES + 1) as u64).read_to_end(&mut data);
    let mut complete = first.is_ok();
    if data.len() > SYNC_MAX_OUTPUT_BYTES {
        const HALF: usize = SYNC_MAX_OUTPUT_BYTES / 2;
        let mut tail = std::collections::VecDeque::from(data.split_off(HALF));
        let mut chunk = [0u8; 8192];
        loop {
            match pipe.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    tail.drain(..tail.len() + n - HALF);
                    tail.extend(&chunk[..n]);
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => { complete = false; break; }
            }
        }
        data.extend_from_slice(b"\n[Output shortened]\n");
        data.extend(tail);
    }
    if !complete { data.extend_from_slice(b"\n[Output interrupted]\n"); }
    let full = complete && data.len() <= SYNC_MAX_OUTPUT_BYTES && std::str::from_utf8(&data).is_ok();
    (String::from_utf8_lossy(&data).into_owned(), full)
}

fn supervise(cmd: &mut Command, command_line: String, workdir: &Path, cancel: &AtomicBool, timeout: Duration) -> Result<SyncRunResult, String> {
    if cancel.load(Ordering::Acquire) { return Err("cancelled".into()); }
    let mut child = cmd.spawn().map_err(|e| format!("{SPAWN_FAILED}{e}"))?;
    let pid = child.id();
    let stdout_pipe = child.stdout.take().ok_or(STOP_UNKNOWN)?;
    let stderr_pipe = child.stderr.take().ok_or(STOP_UNKNOWN)?;
    let (tx_out, rx_out) = mpsc::channel();
    let (tx_err, rx_err) = mpsc::channel();
    thread::spawn(move || { let _ = tx_out.send(capture(stdout_pipe)); });
    thread::spawn(move || { let _ = tx_err.send(capture(stderr_pipe)); });

    let deadline = std::time::Instant::now() + timeout;
    let mut timed_out = false;
    let mut cancelled = false;
    let mut killed = false;
    let exit_code;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                exit_code = status.code().unwrap_or(-1);
                break;
            }
            Ok(None) => {
                cancelled = cancel.load(Ordering::Acquire);
                if cancelled || std::time::Instant::now() >= deadline {
                    timed_out = !cancelled;
                    let tree = kill_process_tree(pid);
                    if tree.is_err() { let _ = child.kill(); }
                    let until = std::time::Instant::now() + Duration::from_secs(2);
                    while child.try_wait().map_err(|_| STOP_UNKNOWN)?.is_none() {
                        if std::time::Instant::now() >= until { return Err(STOP_UNKNOWN.into()); }
                        thread::sleep(Duration::from_millis(25));
                    }
                    tree.map_err(|_| STOP_UNKNOWN)?;
                    killed = true;
                    exit_code = -1;
                    break;
                }
                thread::sleep(Duration::from_millis(50));
            }
            Err(_) => return Err(STOP_UNKNOWN.into()),
        }
    }

    let until = std::time::Instant::now() + Duration::from_secs(5);
    let received = |rx: mpsc::Receiver<(String, bool)>| rx.recv_timeout(until.saturating_duration_since(std::time::Instant::now()))
        .unwrap_or_else(|_| ("[Output unavailable]".into(), false));
    let (stdout, out_ok) = received(rx_out);
    let (stderr, err_ok) = received(rx_err);

    Ok(SyncRunResult {
        exit_code,
        stdout, stderr,
        output_complete: out_ok && err_ok && !killed,
        cancelled,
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
    execute_bound(app, state.inner(), request, None)
}

// Only trusted native dispatch supplies the conversation identity. It is
// deliberately absent from renderer and model request schemas.
pub(crate) fn execute_in_chat(
    app: AppHandle,
    state: &Mutex<TerminalState>,
    request: TerminalExecuteRequest,
    chat: Option<&str>,
) -> Result<serde_json::Value, String> {
    let chat = chat.filter(|id| !id.trim().is_empty())
        .ok_or("Save this conversation so PAIGE can track the command. Nothing ran.")?;
    if request.cwd.as_deref().is_none_or(|root| root.trim().is_empty()) {
        return Err("Reopen the authorized worktree. Nothing ran.".into());
    }
    match execute_bound(app, state, request, Some(chat))? {
        TerminalExecuteResponse::Session(session) => Ok(serde_json::json!({
            "session_id":session.session_id, "status":session.status,
            "started_at":session.started_at, "output_complete":false, "exit_code":null
        })),
        TerminalExecuteResponse::ApprovalRequired { token, .. } => {
            // The owner panel only receives tokens from its own invocations.
            // Never advertise a pending review that the owner cannot see.
            state.lock().unwrap().pending.remove(&token);
            Err("This command requires owner approval. No prompt was delivered and nothing ran. The owner can review and run it directly in Terminal.".into())
        }
    }
}

/// Model-dispatched terminal execution after the native owner approval flow
/// already approved a privileged command inside Ask.
pub(crate) fn execute_in_chat_approved(
    app: AppHandle,
    state: &Mutex<TerminalState>,
    request: TerminalExecuteRequest,
    chat: Option<&str>,
) -> Result<serde_json::Value, String> {
    let chat = chat.filter(|id| !id.trim().is_empty())
        .ok_or("Save this conversation so PAIGE can track the command. Nothing ran.")?;
    if request.cwd.as_deref().is_none_or(|root| root.trim().is_empty()) {
        return Err("Reopen the authorized worktree. Nothing ran.".into());
    }
    match execute_bound_inner(app, state, request, Some(chat), true)? {
        TerminalExecuteResponse::Session(session) => Ok(serde_json::json!({
            "session_id":session.session_id, "status":session.status,
            "started_at":session.started_at, "output_complete":false, "exit_code":null
        })),
        TerminalExecuteResponse::ApprovalRequired { .. } => {
            Err("This command requires owner approval. Nothing ran.".into())
        }
    }
}

fn execute_bound(
    app: AppHandle,
    state: &Mutex<TerminalState>,
    request: TerminalExecuteRequest,
    chat: Option<&str>,
) -> Result<TerminalExecuteResponse, String> {
    execute_bound_inner(app, state, request, chat, false)
}

fn execute_bound_inner(
    app: AppHandle,
    state: &Mutex<TerminalState>,
    request: TerminalExecuteRequest,
    chat: Option<&str>,
    approved: bool,
) -> Result<TerminalExecuteResponse, String> {
    let chat = chat.filter(|id| !id.trim().is_empty()).map(str::to_owned);
    // Garbage-collect expired approval tokens from previous requests.
    sweep_expired_pending(state);

    let command = request.command.trim().to_string();
    let risk = classify_command(&command, &request.args);
    let resolved_exe = resolve_executable(&command)?;
    let command_line = format_command_line(&command, &request.args);

    // Privileged/destructive commands require explicit owner approval.
    if risk == TerminalRisk::Privileged && !approved {
        let mut raw = [0u8; 32];
        os_random_bytes(&mut raw).map_err(|e| format!("secure RNG failed: {e}"))?;
        let token = hex::encode(raw);
        let reason = command_description(risk, &command_line);
        {
            let mut s = state.lock().unwrap();
            s.pending.insert(
                token.clone(),
                PendingExecution {
                    chat,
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

    let session = spawn_and_manage(app, state, request, resolved_exe, command_line, risk, chat)?;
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
        pending.chat,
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

// Reuse the manager and receipts. The owner's terminal list, raw argv, output
// and process identifiers are never a model-facing status query.
pub(crate) fn chat_sessions(
    state: &Mutex<TerminalState>,
    chat: &str,
    workspace: &str,
) -> Result<Vec<serde_json::Value>, String> {
    if chat.trim().is_empty() {
        return Err("Select the conversation that started this command.".into());
    }
    let root = resolve_cwd(Some(workspace))?;
    let guard = state.lock().unwrap();
    Ok(session_results(&guard, chat, &root))
}

fn session_results(s: &TerminalState, chat: &str, root: &Path) -> Vec<serde_json::Value> {
    let receipts: HashMap<_, _> = s.receipts.iter().map(|r| (r.session_id.as_str(), r)).collect();
    let mut rows = Vec::new();
    for (id, sess) in &s.sessions {
        if sess.chat.as_deref() != Some(chat) || sess.cwd != root {
            continue;
        }
        let (state, exit) = match sess.status {
            SessionStatus::Running => ("running", None),
            SessionStatus::Draining => ("draining", None),
            SessionStatus::Exited(code) => ("exited", Some(code)),
            SessionStatus::Killed => ("killed", None),
            SessionStatus::KillFailed => ("kill_failed", None),
        };
        let mut row = serde_json::json!({
            "session_id": id, "status": state, "exit_code": exit,
            "started_at": sess.started_at, "output_complete": false,
        });
        if let Some(r) = receipts.get(id.as_str()) {
            row["finished_at"] = r.finished_at.into();
            row["stdout_lines"] = r.stdout_lines.into();
            row["stderr_lines"] = r.stderr_lines.into();
            row["output_complete"] = r.output_complete.into();
        }
        rows.push(row);
    }
    rows.sort_by(|a, b| {
        a["started_at"].as_u64().cmp(&b["started_at"].as_u64())
            .then_with(|| a["session_id"].as_str().cmp(&b["session_id"].as_str()))
    });
    rows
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
                SessionStatus::Draining => "draining".to_string(),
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
    fn completion_requires_both_readers_and_no_loss() {
        for (signals, complete) in [
            (vec![], false),
            (vec![true], false),
            (vec![false, true], false),
            (vec![true, false], false),
            (vec![true, true], true),
        ] {
            let (send, recv) = mpsc::channel();
            for ok in signals {
                send.send(ok).unwrap();
            }
            assert_eq!(readers_done(&recv, Duration::ZERO), complete);
        }
        let (send, recv) = mpsc::channel();
        drop(send);
        assert!(!readers_done(&recv, Duration::from_secs(1)));
    }

    #[test]
    fn status_excludes_other_conversations_and_does_not_reveal_arguments() {
        let mut state = TerminalState::new();
        let root = Path::new("workspace");
        for (id, chat, cwd) in [
            ("owned", Some("a"), "workspace"),
            ("elsewhere", Some("a"), "another"),
            ("other", Some("b"), "workspace"),
            ("panel", None, "workspace"),
        ] {
            let (input_tx, _) = mpsc::channel();
            state.sessions.insert(id.into(), ManagedSession {
                chat: chat.map(str::to_string), pid: 42, command_line: "private arguments".into(),
                cwd: cwd.into(), started_at: 1, status: SessionStatus::Running, input_tx,
                output: vec![], stdout_lines: 0, stderr_lines: 0,
            });
        }
        for (status, expected) in [
            (SessionStatus::Running, "running"),
            (SessionStatus::Draining, "draining"),
            (SessionStatus::Killed, "killed"),
            (SessionStatus::KillFailed, "kill_failed"),
        ] {
            state.sessions.get_mut("owned").unwrap().status = status;
            let rows = session_results(&state, "a", root);
            assert_eq!(rows.len(), 1);
            assert_eq!(rows[0], serde_json::json!({
                "session_id":"owned","status":expected,"started_at":1,
                "exit_code":null,"output_complete":false
            }));
        }
        assert!(session_results(&state, "missing", root).is_empty());
    }

    #[test]
    fn command_capture_drains_without_losing_late_errors() {
        let mut data = vec![b'a'; SYNC_MAX_OUTPUT_BYTES * 4];
        data.extend_from_slice(b"late diagnostic");
        let (text, full) = capture(&data[..]);
        assert!(!full && text.ends_with("late diagnostic") && text.len() < SYNC_MAX_OUTPUT_BYTES + 64);
        assert!(capture(&data[..SYNC_MAX_OUTPUT_BYTES]).1);
        assert!(!capture(&data[..SYNC_MAX_OUTPUT_BYTES+1]).1);
        assert!(!capture(&[255][..]).1);
    }

    #[test]
    fn command_lifetime_fixture() {
        if std::env::var("PAIGE_CHILD_FIXTURE").as_deref() == Ok("sensitive-lines") {
            println!("compiling demo\nAuthorization: Bearer fictional-auth\nerror E0123: type mismatch");
            eprintln!("API_KEY=fictional-key\n-----BEGIN PRIVATE KEY-----\nfictional-body\n-----END PRIVATE KEY-----\nsee src/lib.rs:71");
            return;
        }
        if std::env::var("PAIGE_CHILD_FIXTURE").as_deref() != Ok("terminal-sleep") { return; }
        eprintln!("fixture started");
        thread::sleep(Duration::from_secs(12));
        eprintln!("fixture finished");
    }

    #[test]
    fn command_receipt_protects_both_streams_and_preserves_failure_context() {
        let _scope = crate::secrets::scope_test_config_dir("diagnostic_fixture");
        let temp = std::env::temp_dir();
        let mut cmd = Command::new(std::env::current_exe().unwrap());
        cmd.args(["--exact", "terminal::tests::command_lifetime_fixture", "--nocapture"])
            .env("PAIGE_CHILD_FIXTURE", "sensitive-lines")
            .current_dir(&temp).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let run = supervise(&mut cmd, "fixture".into(), &temp, &AtomicBool::new(false), Duration::from_secs(15)).unwrap();
        assert!(run.stdout.contains("fictional-auth") && run.stderr.contains("fictional-body"));
        let receipt = crate::ask::command_receipt(run);
        let text = receipt.to_string();
        assert!(!text.contains("fictional-"));
        assert!(text.contains("error E0123") && text.contains("src/lib.rs:71"));
        assert_eq!(receipt["exit_code"], 0);
        assert_eq!(receipt["output_redacted"], true);
        assert_eq!(receipt["output_complete"], false);
    }

    #[test]
    fn command_lifetime_cancel_timeout_and_normal_exit() {
        let _scope = crate::secrets::scope_test_config_dir("terminal_lifetime");
        let temp = std::env::temp_dir();
        let exe = std::env::current_exe().unwrap();
        let run = |slow: bool, cancel: &AtomicBool, seconds| {
            let mut cmd = Command::new(&exe);
            cmd.args(["--exact", "terminal::tests::command_lifetime_fixture", "--nocapture"])
                .env("PAIGE_CHILD_FIXTURE", if slow {"terminal-sleep"} else {"quick"})
                .current_dir(&temp).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
            supervise(&mut cmd,"fixture".into(),&temp,cancel,Duration::from_secs(seconds))
        };
        let cancel = AtomicBool::new(false);
        let normal = run(false,&cancel,8).unwrap();
        assert!(normal.output_complete && normal.exit_code == 0 && normal.stdout.contains("1 passed"));
        assert!(!normal.cancelled && !normal.killed && !normal.timed_out);
        let timeout = run(true,&cancel,1).unwrap();
        assert!(timeout.timed_out && !timeout.cancelled && timeout.killed && !timeout.output_complete);
        let stopped = thread::scope(|s| {
            s.spawn(|| {
                thread::sleep(Duration::from_millis(900));
                cancel.store(true,Ordering::Release);
            });
            run(true,&cancel,20).unwrap()
        });
        assert!(stopped.cancelled && stopped.killed && !stopped.timed_out && !stopped.output_complete);
        assert!(stopped.stderr.contains("fixture started") && !stopped.stderr.contains("fixture finished"));
        assert!(matches!(run(true,&cancel,1), Err(e) if e=="cancelled"));
    }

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
                chat: None,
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
                chat: None,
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
