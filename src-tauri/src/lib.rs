// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
mod ask;
mod capacity;
mod account_identity;
mod attachments;
mod continuation;
mod execution;
mod conversation_commands;
mod linear_lookup;
mod notion_lookup;
mod supabase_logs;
mod broker;
mod chats;
mod compaction;
mod chat_images;
mod connected_tools;
mod gateway;
mod github_mcp;
mod github_skills;
mod mcp;
mod project;
mod project_access;
mod provider_oauth;
mod secrets;
#[cfg(all(feature = "insecure-test-bypass", not(test)))]
mod qa_profile;
mod scope;
mod skills;
mod terminal;
mod team;
mod workflows;
mod outputs;
mod visual_qa;
#[cfg(windows)]
mod window_capture;
mod workbench_plan;
mod route_evidence;
mod identity;
mod web_search;
mod word_report;
mod spreadsheet;
mod pdf_report;

use ask::AskState;
use broker::BrokerState;
use mcp::McpState;
use project::ProjectState;
use terminal::TerminalState;
use std::sync::Mutex;

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

fn restrict_fixture<H>(offline: bool, handler: H) -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static
where
    H: Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
{
    move |invoke| {
        if offline && !matches!(invoke.message.command(),
            "chat_list" | "chat_search" | "ask_status" | "ask_probe" | "ask_probe_picker_route") {
            if matches!(invoke.message.command(), "ask_send" | "ask_resume" | "terminal_execute" | "broker_apply") {
                eprintln!("Unexpected execution attempt in offline qualification");
            }
            invoke.resolver.reject("Command unavailable in offline qualification");
            return true;
        }
        handler(invoke)
    }
}

// Fail closed before any profile discovery. The offline desktop tests use only
// the synthetic sibling folders created by scripts/test-founder-reopen.mjs.
fn fixture_ready() -> bool {
    use std::{env, fs, path::PathBuf};
    let Some(root) = env::var_os("PAIGE_OFFLINE_FIXTURE").map(PathBuf::from) else { return false };
    if !root.is_absolute() || !root.parent().and_then(|v| v.file_name())
        .and_then(|v| v.to_str()).is_some_and(|v| v.starts_with("ask-founder-reopen-")) {
        return false;
    }
    let Ok(root) = root.canonicalize() else { return false };
    if fs::read(root.join(".fixture")).ok().as_deref() != Some(b"ask-founder-v1") {
        return false;
    }
    for (var, leaf) in [("PAIGE_TEST_CONFIG_DIR", "settings"), ("APPDATA", "roaming"),
        ("LOCALAPPDATA", "local"), ("USERPROFILE", "user"), ("WEBVIEW2_USER_DATA_FOLDER", "webview")] {
        let Some(input) = env::var_os(var).map(PathBuf::from) else { return false };
        if !input.is_absolute() || !input.is_dir() || input.canonicalize().ok() != Some(root.join(leaf)) {
            return false;
        }
    }
    true
}

/// Instance mutex name derived from the executable PATH, not the product identifier.
#[cfg(windows)]
fn instance_key(exe: &std::path::Path) -> String {
    use std::hash::{Hash, Hasher};
    let normalized = exe.to_string_lossy().to_lowercase();
    let normalized = normalized.trim_start_matches(r"\\?\");
    let mut h = std::collections::hash_map::DefaultHasher::new();
    normalized.hash(&mut h);
    format!("Local\\PAIGE-SI-{:016x}", h.finish())
}

/// A second launch of the SAME executable restores and focuses the existing window and
/// exits, instead of stacking duplicate instances (owner, Dec 30: repeated taskbar clicks
/// opened five Ask PAIGE windows; OpenCode and Codex focus-and-return).
///
/// Deliberately path-keyed, not identifier-keyed: the Z1 zone workspaces run other builds
/// of this product side by side (the owner's mainline plus a candidate under test), and the
/// stock plugin's identifier-scoped mutex would block exactly the parallel release testing
/// that keeps builds safe. Two launches of the same path converge; different paths stay
/// independent by construction.
///
/// Fail-open by design: if the guard cannot enumerate, we still boot rather than leave the
/// owner staring at nothing - a visible duplicate instance is recoverable, an invisible
/// launch is not.
#[cfg(windows)]
fn claim_instance_or_focus_existing() {
    use windows::core::{BOOL, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, GetLastError, LPARAM, ERROR_ALREADY_EXISTS, HWND};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, CreateMutexW,
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextLengthW, GetWindowThreadProcessId,
        IsWindowVisible, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };

    struct Scan<'a> {
        my_exe: &'a str,
        my_pid: u32,
        focused: bool,
    }

    let Ok(exe) = std::env::current_exe() else { return };
    let mutex_name: Vec<u16> = instance_key(&exe).encode_utf16().chain(std::iter::once(0)).collect();
    let mutex = match unsafe { CreateMutexW(None, true, PCWSTR(mutex_name.as_ptr())) } {
        Ok(h) => h,
        Err(_) => return, // a guard that cannot initialize must never veto booting
    };
    if unsafe { GetLastError() } != ERROR_ALREADY_EXISTS {
        // Ownership held for the process lifetime; the kernel releases it at exit.
        std::mem::forget(mutex);
        return;
    }

    let my_path = {
        let n = exe.to_string_lossy().to_lowercase();
        n.trim_start_matches(r"\\?\").to_string()
    };
    let mut ctx = Scan { my_exe: &my_path, my_pid: std::process::id(), focused: false };
    unsafe extern "system" fn scan(hwnd: HWND, lparam: LPARAM) -> BOOL {
        unsafe {
            let ctx = &mut *(lparam.0 as *mut Scan<'_>);
            if (!IsWindowVisible(hwnd)).into() || GetWindowTextLengthW(hwnd) == 0 {
                return true.into();
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid == ctx.my_pid {
                return true.into();
            }
            let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
                return true.into();
            };
            let mut buf = [0u16; 4096];
            let mut size = buf.len() as u32;
            let same_path = QueryFullProcessImageNameW(
                handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut size,
            )
            .is_ok_and(|()| {
                let other = String::from_utf16_lossy(&buf[..size as usize]).to_lowercase();
                other.trim_start_matches(r"\\?\") == ctx.my_exe
            });
            let _ = CloseHandle(handle);
            if !same_path {
                return true.into();
            }
            let _ = ShowWindow(hwnd, SW_RESTORE);
            let _ = SetForegroundWindow(hwnd);
            ctx.focused = true;
            false.into() // stop on the first window we raised
        }
    }
    let lp = LPARAM(&raw mut ctx as isize);
    unsafe { let _ = EnumWindows(Some(scan), lp); }
    unsafe { let _ = CloseHandle(mutex); }
    if ctx.focused {
        std::process::exit(0);
    }
}

#[cfg(all(test, windows))]
mod instance_guard_tests {
    use super::instance_key;
    use std::path::Path;

    #[test]
    fn same_path_different_casing_is_one_instance() {
        let a = instance_key(Path::new(r"C:\Users\t\AppData\Local\PaigeDesktop\ant174\paige-desktop.exe"));
        let b = instance_key(Path::new(r"c:\users\t\appdata\local\paigedesktop\ant174\PAIGE-DESKTOP.EXE"));
        assert_eq!(a, b, "NTFS paths are case-insensitive; casing must not fork instances");
        assert!(a.starts_with("Local\\PAIGE-SI-"));
    }

    #[test]
    fn verbatim_prefix_is_normalized() {
        let plain = instance_key(Path::new(r"C:\apps\rc\paige-desktop.exe"));
        let verbatim = instance_key(Path::new(r"\\?\C:\apps\rc\paige-desktop.exe"));
        assert_eq!(plain, verbatim, "Win32 canonicalization noise must not fork instances");
    }

    #[test]
    fn zone_workspaces_never_share_a_key_with_mainline() {
        // The entire reason this guard is path-keyed: the owner's app and a zone candidate
        // run side by side on purpose. A collision here would silently veto the candidate.
        let mainline = instance_key(Path::new(r"C:\Users\t\AppData\Local\PaigeDesktop\ant174\paige-desktop.exe"));
        let zone = instance_key(Path::new(r"C:\Users\t\AppData\Local\PaigeZones\RC23\paige-desktop.exe"));
        assert_ne!(mainline, zone);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(all(feature = "insecure-test-bypass", not(test)))]
    if qa_profile::settings().is_none() { return; }
    let offline = std::env::var_os("PAIGE_OFFLINE_FIXTURE").is_some();
    if offline && !fixture_ready() { return; }
    let mcp_state = Mutex::new(McpState::new());
    if !offline { mcp::load_persisted_servers(&mcp_state); }
    let project_state = Mutex::new(ProjectState::new());
    // Load the single dynamic scope registry before any broker/terminal state
    // exists: it is the root authority for every subsequent check.
    if !offline { scope::init(); }
    // Converge duplicate launches BEFORE any state exists (no store writes, no relay, no
    // windows). Fixture/QA runs are exempt: automated harnesses may launch the same exe
    // repeatedly by design.
    #[cfg(windows)]
    if !offline { claim_instance_or_focus_existing(); }
    tauri::Builder::default()
        .manage(Mutex::new(BrokerState::new()))
        .manage(Mutex::new(TerminalState::new()))
        .manage(Mutex::new(AskState::new()))
        .manage(execution::SharedExecution::default())
        .manage(capacity::SharedCapacity::new())
        .manage(account_identity::AccountIdentityState::new())
        .manage(mcp_state)
        .manage(project_state)
        .manage(github_skills::SkillInstallState::default())
        .setup(move |app| {
            #[cfg(windows)]
            if !offline { observe_document_downloads(app); }
            // Restore the selected chat's verified project before opening the workspace.
            if !offline {
                let _ = chats::chat_select(app.handle().clone(), None);
                mcp::reconnect_saved_oauth(app.handle().clone());
            }
            Ok(())
        })
        .invoke_handler(restrict_fixture(offline, tauri::generate_handler![
            greet,
            github_skills::skills_installed,
            github_skills::skills_search,
            github_skills::skills_catalog,
            github_skills::skills_prepare,
            github_skills::skills_install,
            broker::broker_status,
            broker::broker_operations,
            broker::broker_grant_root,
            broker::broker_revoke,
            broker::broker_list_files,
            broker::broker_read_file,
            broker::broker_propose_write,
            broker::broker_approve,
            broker::broker_deny,
            broker::broker_cancel,
            broker::broker_apply,
            broker::broker_reconcile,
            #[cfg(feature = "insecure-test-bypass")]
            broker::broker_test_force_readback_failure,
            terminal::terminal_execute,
            terminal::terminal_execute_approved,
            terminal::terminal_input,
            terminal::terminal_kill,
            terminal::terminal_list,
            terminal::terminal_receipts,
            terminal::terminal_output,
            ask::ask_status,
            ask::ask_probe,
            ask::ask_probe_picker_route,
            ask::ask_begin_connection_change,
            ask::ask_connect_openrouter,
            ask::ask_disconnect_openrouter,
            ask::ask_set_model_selection,
ask::ask_connect_sovereign,
ask::ask_disconnect_sovereign,
ask::ask_set_reasoning_level,
            ask::ask_set_sovereign_window,
            ask::ask_send,
            account_identity::account_identity_status,
            account_identity::account_identity_register,
            account_identity::account_identity_switch,
            account_identity::account_identity_remove,
            account_identity::account_identity_active_dir,
            ask::ask_resume,
            ask::ask_provider_writes,
            ask::ask_set_provider_writes,
            ask::ask_set_provider_writes_reviewed,
            ask::ask_project_routes,
            ask::ask_sovereign_roster,
            ask::ask_set_sovereign_roster,
            ask::ask_set_third_party_intelligence,
            ask::ask_set_project_routes,
            ask::ask_end_task,
            workflows::workflow_accept_artifact,
            outputs::workflow_outputs,
            outputs::workflow_read_output,
            outputs::workflow_reveal_output,
            outputs::workflow_decide_output,
            workflows::workflow_read_word,
            visual_qa::workflow_read_visual,
            chats::chat_read_image,
            visual_qa::workflow_compare_visual,
            visual_qa::workflow_retry_visual_test,
            ask::ask_cancel,
            ask::ask_open_confirmation,
            ask::ask_receipts,
            ask::ask_connect_opencode_go,
            ask::ask_disconnect_opencode_go,
            ask::ask_set_opencode_go_auto,
            mcp::mcp_status,
            mcp::mcp_add_stdio,
            mcp::mcp_add_remote,
            mcp::mcp_gmail_oauth,
            mcp::mcp_drive_oauth,
            mcp::mcp_google_client,
            mcp::mcp_linear_oauth,
            mcp::mcp_supabase_oauth,
            mcp::mcp_notion_oauth,
            mcp::mcp_paige_oauth,
            provider_oauth::mcp_paige_operator_login,
            mcp::mcp_github_oauth,
            mcp::mcp_github_pat,
            provider_oauth::mcp_oauth_cancel,
            mcp::mcp_connect,
            mcp::mcp_disconnect,
            mcp::mcp_reconnect,
            mcp::mcp_revoke,
            mcp::mcp_call_tool,
            mcp::mcp_receipts,
            mcp::mcp_server_icon,
            project::project_grant,
            project::project_rename,
            project::project_remove,
            project::project_open_folder,
            project::project_provision_worktree,
            project::project_pick_folder,
            attachments::attachment_pick,
            attachments::attachment_inspect,
            project::project_revoke,
            project::project_list,
            project::project_status,
            project::git_files,
            project::git_log_cmd,
            project::git_diff_cmd,
            project::git_branches_cmd,
            project::git_worktrees_cmd,
            project::git_create_worktree_cmd,
            project::git_remove_worktree_cmd,
            project::git_create_branch_cmd,
            project::git_checkout_cmd,
            project::git_push_cmd,
            project::git_add_cmd,
            project::git_commit_cmd,
            scope::scope_status,
            scope::scope_set_mode,
            scope::scope_add_root,
            scope::scope_remove_root,
            scope::scope_revoke_all,
            chats::chat_list,
            chats::chat_search,
            chats::chat_new,
            chats::chat_select,
            chats::chat_pin_workspace,
            chats::chat_rename,
            chats::chat_review_draft,
            chats::chat_composer_draft,
            chats::chat_archive,
            chats::chat_delete,
            chats::chat_export,
            team::team_roster,
            team::team_create,
            team::team_name_specialist,
        ]))
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

// Observe only the originating main WebView's local blob downloads. Windows
// retains control of directories, collision naming, cancellation and prompts.
// This adds neither a file-writing command nor a new filesystem capability.
#[cfg(windows)]
fn observe_document_downloads(app: &tauri::App) {
    use tauri::{Manager, Emitter};
    use windows::core::{Interface, PWSTR};
    use webview2_com::{DownloadStartingEventHandler, StateChangedEventHandler, take_pwstr,
        Microsoft::Web::WebView2::Win32::{ICoreWebView2_4, COREWEBVIEW2_DOWNLOAD_STATE,
            COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED, COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS}};
    let Some(window) = app.get_webview_window("main") else { return };
    let handle = app.handle().clone();
    // All COM interfaces remain on the WebView thread. Missing support must
    // never block a launch or cause a browser download to be dispatched twice.
    let _ = window.with_webview(move |view| unsafe {
        let Ok(core) = view.controller().CoreWebView2() else { return };
        let Ok(view4) = core.cast::<ICoreWebView2_4>() else { return };
        let on_start = DownloadStartingEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let operation = args.DownloadOperation()?;
            let mut uri = PWSTR::null();
            operation.Uri(&mut uri)?;
            let uri = take_pwstr(uri);
            if !uri.starts_with("blob:") { return Ok(()) }
            let app = handle.clone();
            let on_change = StateChangedEventHandler::create(Box::new(move |operation, _| {
                let Some(operation) = operation else { return Ok(()) };
                let mut state = COREWEBVIEW2_DOWNLOAD_STATE::default();
                operation.State(&mut state)?;
                if state == COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS { return Ok(()) }
                let complete = state == COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED;
                let mut name = String::new();
                if complete {
                    let mut path = PWSTR::null();
                    operation.ResultFilePath(&mut path)?;
                    let path = take_pwstr(path);
                    name = std::path::Path::new(&path).file_name().and_then(|v| v.to_str()).unwrap_or("").to_owned();
                }
                let _ = app.emit_to("main", "paige-document-download",
                    serde_json::json!({"url":uri,"complete":complete,"name":name}));
                Ok(())
            }));
            operation.add_StateChanged(&on_change, &mut 0)?;
            Ok(())
        }));
        let _ = view4.add_DownloadStarting(&on_start, &mut 0);
    });
}
