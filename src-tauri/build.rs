/// UTC wall-clock stamp from unix seconds, without pulling a date crate into the build.
fn utc_stamp(secs: u64) -> String {
    let days = (secs / 86400) as i64;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 1 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y0 = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y0 + 1 } else { y0 };
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", y, m, d,
        (secs % 86400) / 3600, (secs % 3600) / 60, secs % 60)
}

fn main() {
    // Build identity: the Owner must be able to verify which build is live on their own workstation
    // instead of trusting an agent's report. Override with PAIGE_BUILD_REV when the source tree is
    // not a checkout; unknown stays unknown rather than becoming a guess.
    let rev = std::env::var("PAIGE_BUILD_REV").ok().filter(|s| !s.is_empty())
        .or_else(|| std::process::Command::new("git")
            .args(["rev-parse", "--short", "HEAD"]).output().ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
            .filter(|s| !s.is_empty()))
        .unwrap_or_else(|| "unknown".to_owned());
    println!("cargo:rustc-env=PAIGE_BUILD_REV={}", rev);
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs()).unwrap_or(0);
    println!("cargo:rustc-env=PAIGE_BUILD_UTC={}", utc_stamp(secs));
    println!("cargo:rerun-if-env-changed=PAIGE_BUILD_REV");
    println!("cargo:rerun-if-changed=canonical/PAIGE-VOICE.md");
    println!("cargo:rerun-if-changed=canonical/PAIGE-ORIGINS.md");
    let mut app_manifest = tauri_build::AppManifest::new();
    app_manifest = app_manifest.commands(&[
        "greet",
        "skills_installed",
        "skills_search",
        "skills_catalog",
        "skills_prepare",
        "skills_install",
        "broker_status",
        "broker_grant_root",
        "broker_revoke",
        "broker_list_files",
        "broker_read_file",
        "broker_propose_write",
        "broker_approve",
        "broker_deny",
        "broker_cancel",
        "broker_apply",
        "broker_operations",
        #[cfg(feature = "insecure-test-bypass")]
        "broker_test_force_readback_failure",
        "broker_reconcile",
        "terminal_execute",
        "terminal_execute_approved",
        "terminal_input",
        "terminal_kill",
        "terminal_list",
        "terminal_receipts",
        "terminal_output",
        "ask_status",
        "ask_probe",
        "ask_probe_picker_route",
        "ask_begin_connection_change",
        "ask_connect_openrouter",
        "ask_disconnect_openrouter",
        "ask_set_model_selection",
        "ask_send",
        "ask_resume",
        "ask_provider_writes",
        "ask_set_provider_writes",
        "ask_set_provider_writes_reviewed",
        "ask_project_routes",
        "ask_sovereign_roster",
        "ask_set_sovereign_roster",
        "ask_set_third_party_intelligence",
        "ask_set_project_routes",
        "ask_end_task",
        "workflow_accept_artifact",
        "workflow_outputs",
        "workflow_read_output",
        "workflow_reveal_output",
        "workflow_decide_output",
        "workflow_read_word",
        "workflow_read_visual",
        "chat_read_image",
        "workflow_compare_visual",
        "workflow_retry_visual_test",
        "ask_cancel",
        "ask_open_confirmation",
        "ask_receipts",
        "ask_connect_opencode_go",
        "ask_disconnect_opencode_go",
        "ask_set_opencode_go_auto",
        "ask_connect_sovereign",
        "ask_disconnect_sovereign",
        "ask_set_reasoning_level",
        "ask_set_sovereign_window",
        "account_identity_status",
        "account_identity_register",
        "account_identity_switch",
        "account_identity_remove",
        "account_identity_active_dir",
        "chat_list",
        "chat_search",
        "chat_new",
        "chat_select",
        "chat_pin_workspace",
        "chat_rename",
        "chat_review_draft",
        "chat_composer_draft",
        "chat_archive",
        "chat_delete",
        "chat_export",
        "team_roster",
        "team_create",
        "team_name_specialist",
        "mcp_status",
        "mcp_add_stdio",
        "mcp_add_remote",
        "mcp_gmail_oauth",
        "mcp_drive_oauth",
        "mcp_google_client",
        "mcp_linear_oauth",
        "mcp_supabase_oauth",
        "mcp_notion_oauth",
        "mcp_paige_oauth",
        "mcp_paige_operator_login",
        "mcp_github_oauth",
        "mcp_github_pat",
        "mcp_oauth_cancel",
        "mcp_connect",
        "mcp_disconnect",
        "mcp_reconnect",
        "mcp_revoke",
        "mcp_call_tool",
        "mcp_receipts",
        "mcp_server_icon",
        "project_grant",
        "project_rename",
        "project_remove",
        "project_open_folder",
        "project_provision_worktree",
        "project_pick_folder",
        "attachment_pick",
        "attachment_inspect",
        "project_revoke",
        "project_list",
        "project_status",
        "git_files",
        "git_log_cmd",
        "git_diff_cmd",
        "git_branches_cmd",
        "git_worktrees_cmd",
        "git_create_worktree_cmd",
        "git_remove_worktree_cmd",
        "git_create_branch_cmd",
        "git_checkout_cmd",
        "git_add_cmd",
        "git_commit_cmd",
        "scope_status",
        "scope_set_mode",
        "scope_add_root",
        "scope_remove_root",
        "scope_revoke_all",
    ]);
    let attributes = tauri_build::Attributes::new().app_manifest(app_manifest);
    // Package only the disposable QA window's readback fault. Never write
    // a capability into the shared source directory or customer manifest.
    #[cfg(feature = "insecure-test-bypass")]
    let attributes = {
        println!("cargo:rerun-if-changed=capabilities");
        let base = include_str!("capabilities/default.json");
        let qa = r#"{"identifier":"qa-readback","local":true,"windows":["main"],"permissions":["allow-broker-test-force-readback-failure"]}"#;
        let file = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap())
            .join("qa-readback.json");
        std::fs::write(&file, format!("[{base},{qa}]")).expect("QA capability");
        let path = file.to_str().expect("UTF-8 build directory").replace('\\', "/");
        assert!(!path.contains(['*', '?', '[', ']']), "Expected a literal path");
        attributes.capabilities_path_pattern(path.leak())
    };
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
