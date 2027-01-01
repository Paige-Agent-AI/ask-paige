//! Workbench Outputs. The renderer can select a receipt, never a filesystem path.

pub(crate) mod authoring;

use crate::broker::{self, BrokerState};
use crate::chats::{Chat, ChatsStore, ExecutionEvent};
use crate::{chat_images, pdf_report, spreadsheet, visual_qa, word_report};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, path::{Component, Path}, sync::Mutex};
use tauri::{AppHandle, Manager};

const DECISION: &str = "workflow_output_decision";
const STALE: &str = "This output changed or is unavailable. Refresh Outputs and verify the current file.";

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Preview { Image, Text, Markdown, Html, None }

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Decision { Pending, Accepted, Discarded }

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Action { Accept, Discard }

#[derive(Debug, PartialEq, Eq, Serialize)]
pub(crate) struct Output {
    id: String,
    turn_id: String,
    path: String,
    sha256: String,
    bytes: usize,
    timestamp: u64,
    tool: String,
    preview: Preview,
    // Transient validated-receipt metadata only. Never include workbook
    // data in the Outputs list or treat it as a cached read grant.
    #[serde(skip)]
    document: Option<Value>,
    decision: Decision,
    can_reveal: bool,
    // List-level status on each verified row keeps the existing array contract.
    partial: bool,
}

fn decision(chat: &Chat, turn: &str, path: &str, hash: &str, id: Option<&str>) -> Decision {
    chat.execution.iter().rev().find_map(|event| {
        if event.kind != "approval" || event.turn_id.as_deref() != Some(turn)
            || !matches!(event.tool.as_str(), DECISION | "workflow_acceptance") {
            return None;
        }
        let details: Value = serde_json::from_str(&event.details).ok()?;
        if details["path"] != path || details["sha256"] != hash ||
            (event.tool == DECISION && id.is_some_and(|id| details["id"] != id)) {
            return None;
        }
        match event.outcome.as_str() {
            "accepted" => Some(Decision::Accepted),
            "discarded" if event.tool == DECISION => Some(Decision::Discarded),
            _ => None,
        }
    }).unwrap_or(Decision::Pending)
}

pub(crate) fn already_decided(chat: &Chat, turn: &str, path: &str, hash: &str) -> bool {
    decision(chat, turn, path, hash, None) != Decision::Pending
}

fn relative<'a>(root: &str, path: &'a str) -> Option<&'a str> {
    let path = Path::new(path);
    let rel = path.strip_prefix(root).ok()?;
    (path.is_absolute() && Path::new(root).is_absolute() && rel.file_name().is_some()
        && rel.components().all(|part| matches!(part, Component::Normal(_))))
        .then(|| rel.to_str()).flatten()
}

fn candidate(chat: &Chat, event: &ExecutionEvent, turn: &str, completed: bool) -> Option<Output> {
    let tool = event.tool.as_str();
    let root = match chat.project_roots.as_slice() {
        [] => None,
        [root] if !chat.no_project && !root.is_empty() => Some(root.as_str()),
        _ => return None,
    };
    let details: Value = serde_json::from_str(&event.details).ok()?;
    let (path, hash, bytes, preview) = if tool == chat_images::RECEIPT {
        if event.gateway != chat_images::ROUTE || event.outcome != "verified" { return None; }
        let image: visual_qa::Image = serde_json::from_value(details["image"].clone()).ok()?;
        match details["source"].as_str()? {
            "generated" if !image.captured_window && image.path == "Generated image.png" => {}
            "screenshot" if image.captured_window && image.path == "Ask PAIGE window" => {}
            _ => return None,
        }
        if image.bytes == 0 || image.bytes > visual_qa::MAX_SAVED_PNG_BYTES
            || !(1..=2560).contains(&image.width) || !(1..=1600).contains(&image.height) {
            return None;
        }
        (image.path, image.sha256, image.bytes, Preview::Image)
    } else {
        let root = root?;
        if !chat.turn_bound_to_active_project(turn) { return None; }
        if !completed || !matches!(event.outcome.as_str(), "committed_verified" | "target_verified")
            || details["readback_verified"] != true || details["outcome"] != event.outcome.as_str() {
            return None;
        }
        let run = chat.workflow_runs.iter().find(|run| run.turn_id == turn);
        if run.is_some_and(|run| run.request.workspace_root != root || !run.request.local_tool(tool))
            || (tool != "write_file" && !run.is_some_and(|run| run.request.word_report())) {
            return None;
        }
        let path = details["path"].as_str()?;
        relative(root, path)?;
        let ext = Path::new(path).extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
        let preview = match tool {
            "write_file" => match ext.as_str() {
                "md" | "markdown" => Preview::Markdown,
                "html" | "htm" => Preview::Html,
                _ => Preview::Text,
            },
            word_report::CREATE if ext == "docx" && details["report"].is_object() => {
                if details["report"]["blocks"].is_array() && details["report"]["sources"].is_array() {
                    Preview::Text
                } else { Preview::None }
            }
            spreadsheet::CREATE if ext == "xlsx" && details["workbook"].is_object() => {
                if details["workbook"]["sheets"].is_array() { Preview::Text } else { Preview::None }
            }
            pdf_report::CREATE if ext == "pdf" && details["pdf"].is_object() => Preview::None,
            _ => return None,
        };
        // Restart receipts don't persist a size. Always obtain it from the verified bytes.
        (path.to_owned(), details["after_sha256"].as_str()?.to_owned(), 0, preview)
    };
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) { return None; }
    // Private PNGs belong to the chat even if it gains a project later.
    // load() still checks the current grant whenever the chat is pinned.
    let identity_root = if tool == chat_images::RECEIPT { None } else { root };
    let key = serde_json::to_vec(&(&chat.id, identity_root, turn, tool, &path, &hash)).ok()?;
    let id = hex::encode(Sha256::digest(key));
    Some(Output {
        decision: decision(chat, turn, &path, &hash, Some(&id)),
        document: match tool {
            spreadsheet::CREATE => Some(details["workbook"].clone()),
            word_report::CREATE => Some(details["report"].clone()),
            _ => None,
        },
        id, turn_id: turn.into(), path, sha256: hash, bytes, timestamp: event.timestamp,
        tool: tool.into(), preview, can_reveal: tool != chat_images::RECEIPT && cfg!(windows),
        partial: false,
    })
}

fn candidates(chat: &Chat) -> Vec<Output> {
    if chat.archived { return Vec::new(); }
    // Failed and cancelled turns also have a recorded ID for replay protection.
    let mut recorded: HashSet<_> = chat.recorded_turn_ids.iter().map(String::as_str).collect();
    for event in &chat.execution {
        if event.tool == "turn_ended" && matches!(event.outcome.as_str(), "failed" | "cancelled")
            && let Some(turn) = event.turn_id.as_deref() {
            recorded.remove(turn);
        }
    }
    let mut finished = HashSet::new();
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    for event in chat.execution.iter().rev() {
        let Some(turn) = event.turn_id.as_deref().filter(|s| !s.is_empty() && recorded.contains(s)) else { continue };
        if event.tool == "final_answer" && event.outcome == "complete" { finished.insert(turn); }
        if event.kind != "tool" || !matches!(event.tool.as_str(), "write_file" | word_report::CREATE
            | spreadsheet::CREATE | pdf_report::CREATE | chat_images::RECEIPT) { continue; }
        if let Some(row) = candidate(chat, event, turn, finished.contains(turn)) {
            let key = if row.preview == Preview::Image { row.id.clone() } else { row.path.to_lowercase() };
            if seen.insert(key) { rows.push(row); }
        }
    }
    rows
}

fn selected(chat: &Chat, id: &str) -> Result<Output, String> {
    candidates(chat).into_iter().find(|row| row.id == id).ok_or_else(|| STALE.into())
}

fn pending(chat: &Chat, id: &str) -> Result<Output, String> {
    let row = selected(chat, id)?;
    if row.decision != Decision::Pending { return Err("This output already has a decision.".into()); }
    Ok(row)
}

fn verified(row: &Output, bytes: &[u8]) -> Result<(), String> {
    if hex::encode(Sha256::digest(bytes)) != row.sha256 ||
        (row.preview == Preview::Image && (row.bytes != bytes.len() || !bytes.starts_with(b"\x89PNG\r\n\x1a\n"))) {
        return Err(STALE.into());
    }
    Ok(())
}

// The broker checks the live read grant, Computer Access scope and exact project root.
// Its bounds are 512 KiB for UTF-8 text and 64 KiB for generated documents.
fn load(app: &AppHandle, chat: &Chat, row: &Output) -> Result<Vec<u8>, String> {
    let state = app.state::<Mutex<BrokerState>>();
    let bytes = if row.preview == Preview::Image {
        if let Some(root) = chat.project_roots.first() {
            broker::lock_workflow_root(state, root, false)?;
        }
        visual_qa::saved_png(&chat.id, &row.turn_id, &row.sha256)?
    } else {
        let root = chat.project_roots.first().ok_or(STALE)?;
        let rel = relative(root, &row.path).ok_or(STALE)?;
        if row.preview == Preview::None || row.document.is_some() {
            broker::workflow_read_verified_bytes(state, root, rel, &row.path, &row.sha256)?
        } else {
            let file = broker::read_workflow_file(state, root, rel, false)?;
            if file.path != row.path { return Err(STALE.into()); }
            file.content.into_bytes()
        }
    };
    verified(row, &bytes)?;
    Ok(bytes)
}


fn verified_list(mut rows: Vec<Output>, mut read_size: impl FnMut(&Output) -> Result<usize, String>)
    -> Result<Vec<Output>, String>
{
    let total = rows.len();
    rows.retain_mut(|row| match read_size(row) {
        Ok(size) => { row.bytes = size; true }
        Err(_) => false,
    });
    if rows.is_empty() && total != 0 {
        return Err("No saved output could be verified. Check project access or refresh.".into());
    }
    // Never forward a failed file's identity, count, or broker error.
    if rows.len() != total {
        for row in &mut rows { row.partial = true; }
    }
    Ok(rows)
}

#[tauri::command]
pub(crate) async fn workflow_outputs(app: AppHandle, chat_id: String) -> Result<Vec<Output>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Keep the history lock short when a conversation contains many files.
        let (chat, rows) = ChatsStore::read_outputs(&chat_id, |chat| Ok((chat.clone(), candidates(chat))))?;
        let rows = verified_list(rows, |row| load(&app, &chat, row).map(|bytes| bytes.len()))?;
        ChatsStore::read_outputs(&chat_id, |current| {
            if current.project_roots != chat.project_roots || current.no_project != chat.no_project
                || current.execution != chat.execution { return Err(STALE.into()); }
            Ok(rows)
        })
    }).await.map_err(|_| "The output list was interrupted.".to_string())?
}

fn preview_bytes(row:&Output, bytes:Vec<u8>) -> Result<Vec<u8>,String> {
    let Some(receipt) = row.document.as_ref() else { return Ok(bytes); };
    verified(row,&bytes)?;
    match row.tool.as_str() {
        spreadsheet::CREATE => Ok(spreadsheet::Workbook::reopen_native(&bytes,receipt)?.readback().into_bytes()),
        word_report::CREATE => Ok(word_report::Report::readback(&bytes,receipt)?.into_bytes()),
        _ => Err(STALE.into()),
    }
}

// Optional typed view of the same verified Office output. Never accept a
// renderer path, trust edited cells, or put workbook data in the output list.
fn preview_table(row:&Output, bytes:&[u8]) -> Result<Vec<u8>,String> {
    if row.preview != Preview::Text || row.tool != spreadsheet::CREATE {return Err(STALE.into());}
    verified(row, bytes)?;
    let book=spreadsheet::Workbook::reopen_native(bytes,row.document.as_ref().ok_or(STALE)?)?;
    serde_json::to_vec(&json!({
        "format":"paige-cells-1","outputId":row.id,"sha256":row.sha256,
        "sheets":book.sheets,"readback":book.readback()
    })).map_err(|_|STALE.into())
}

#[tauri::command]
pub(crate) async fn workflow_read_output(
    app: AppHandle, chat_id: String, output_id: String, table: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || ChatsStore::read_outputs(&chat_id, |chat| {
        let row = selected(chat, &output_id)?;
        if row.preview == Preview::None { return Err("This document has no inline preview.".into()); }
        let bytes=load(&app,chat,&row)?;
        if table==Some(true) {
            preview_table(&row,&bytes).map(tauri::ipc::Response::new)
        } else {
            preview_bytes(&row,bytes).map(tauri::ipc::Response::new)
        }
    })).await.map_err(|_| "The output preview was interrupted.".to_string())?
}

#[cfg(windows)]
fn reveal(path: &str) -> Result<(), String> {
    use std::ffi::c_void;
    use windows::Win32::System::Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED};

    // The Windows crate's Shell_Common feature isn't needed elsewhere. Keep PIDLs opaque.
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ILCreateFromPathW(path: *const u16) -> *mut c_void;
        fn SHOpenFolderAndSelectItems(
            folder: *const c_void, count: u32, children: *const *const c_void, flags: u32,
        ) -> i32;
    }
    let path: Vec<_> = path.encode_utf16().chain([0]).collect();
    // With zero children, the absolute PIDL identifies the item to select in its
    // parent folder. No shell command, file association or launch fallback.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()
            .map_err(|_| "Could not connect to Windows Explorer.")?;
        let item = ILCreateFromPathW(path.as_ptr());
        let selected = !item.is_null() && SHOpenFolderAndSelectItems(item, 0, std::ptr::null(), 0) >= 0;
        CoTaskMemFree(Some(item));
        CoUninitialize();
        if selected { Ok(()) } else { Err("Could not select the output in Windows Explorer.".into()) }
    }
}

#[cfg(not(windows))]
fn reveal(_: &str) -> Result<(), String> {
    Err("Show in folder requires Windows Explorer.".into())
}

#[tauri::command]
pub(crate) async fn workflow_reveal_output(
    app: AppHandle, chat_id: String, output_id: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = ChatsStore::read_outputs(&chat_id, |chat| {
            let row = selected(chat, &output_id)?;
            if !row.can_reveal { return Err("This output has no project file to reveal.".into()); }
            load(&app, chat, &row)?;
            Ok(row.path)
        })?;
        reveal(&path)
    }).await.map_err(|_| "Show in folder was interrupted.".to_string())?
}

fn decision_event(row: &Output, action: Action) -> ExecutionEvent {
    let outcome = match action { Action::Accept => "accepted", Action::Discard => "discarded" };
    ExecutionEvent { attempt: None,
        timestamp: 0, turn_id: Some(row.turn_id.clone()), kind: "approval".into(), tool: DECISION.into(),
        gateway: String::new(), model: String::new(), actor: "unknown".into(), outcome: outcome.into(),
        summary: format!("Native dialog confirmed this output was {outcome}. The saved file was unchanged."),
        details: json!({"id":row.id, "path":row.path, "sha256":row.sha256}).to_string(),
    }
}

fn confirm_decision(
    row: &Output, action: Action, confirm: impl FnOnce(&str, &str) -> bool,
    commit: impl FnOnce() -> Result<(), String>,
) -> Result<bool, String> {
    let verb = match action { Action::Accept => "Accept", Action::Discard => "Discard" };
    let message = format!("{verb} this output?\n\n{}\n\nSHA-256: {}\n\nThis records a final decision for this version. The file stays on disk.", row.path, row.sha256);
    if !confirm(&message, "Ask PAIGE - Review output") { return Ok(false); }
    commit()?;
    Ok(true)
}

#[tauri::command]
pub(crate) async fn workflow_decide_output(
    app: AppHandle, chat_id: String, output_id: String, decision: Action,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _turn = ChatsStore::lock_turn()?;
        let row = ChatsStore::read_outputs(&chat_id, |chat| {
            let row = pending(chat, &output_id)?;
            load(&app, chat, &row)?;
            Ok(row)
        })?;
        confirm_decision(&row, decision, broker::native_confirm, || {
            ChatsStore::record_output_decision(&chat_id, |chat| {
                let current = pending(chat, &output_id)?;
                if current != row { return Err(STALE.into()); }
                load(&app, chat, &current)?;
                Ok(decision_event(&current, decision))
            })
        })
    }).await.map_err(|_| "Output confirmation was interrupted.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn chat() -> Chat {
        let root = if cfg!(windows) { r"C:\work" } else { "/work" };
        let path = Path::new(root).join("note.md");
        let details = json!({"path":path,"after_sha256":hex::encode(Sha256::digest(b"hello")),
            "readback_verified":true,"outcome":"committed_verified","bytes_written":5});
        serde_json::from_value(json!({
            "id":"chat","title":"Notes","archived":false,"created_at":1,"updated_at":2,
            "project_roots":[root],"recorded_turn_ids":["turn"],
            "execution":[
                {"timestamp":1,"turn_id":"turn","kind":"tool","tool":"write_file","gateway":"local",
                 "model":"","summary":"","outcome":"committed_verified","details":details.to_string(),"actor":"agent"},
                {"timestamp":2,"turn_id":"turn","kind":"workflow","tool":"final_answer","gateway":"local",
                 "model":"","summary":"","outcome":"complete","details":"","actor":"agent"}
            ]
        })).unwrap()
    }

    #[test]
    fn mixed_list_only_discloses_verified_rows_and_recovers_after_refresh() {
        let mut rows = candidates(&chat());
        let mut missing = candidates(&chat()).remove(0);
        missing.id = "unavailable-id".into();
        missing.path = "unavailable-path".into();
        rows.push(missing);
        let mixed = verified_list(rows, |row| {
            if row.id == "unavailable-id" { Err("private reason".into()) } else { Ok(5) }
        }).unwrap();
        assert_eq!(mixed.len(), 1);
        assert!(mixed[0].partial);
        assert_eq!(mixed[0].bytes, 5);
        let text = serde_json::to_string(&mixed).unwrap();
        assert!(!text.contains("unavailable-") && !text.contains("private reason"));
        let refreshed = verified_list(candidates(&chat()), |_| Ok(5)).unwrap();
        assert!(!refreshed[0].partial);
        let denied = verified_list(candidates(&chat()), |_| Err("private reason".into())).unwrap_err();
        assert!(!denied.contains("private reason"));
        assert!(verified_list(vec![], |_| unreachable!()).unwrap().is_empty());
    }

    #[test]
    fn only_completed_local_verified_outputs_are_candidates() {
        let original = chat();
        let row = candidates(&original).remove(0);
        assert_eq!(row.preview, Preview::Markdown);
        assert_eq!(row.can_reveal, cfg!(windows));
        for mutate in [
            (|c: &mut Chat| c.recorded_turn_ids.clear()) as fn(&mut Chat),
            |c| c.archived = true,
            |c| c.no_project = true,
            |c| c.project_roots.clear(),
            |c| c.project_roots[0].push('x'),
            |c| c.execution[1].turn_id = Some("elsewhere".into()),
            |c| c.execution[1].outcome = "failed".into(),
            |c| c.execution[0].tool = "read_file".into(),
            |c| c.execution[0].outcome = "committed_unverified".into(),
            |c| c.execution[0].details = "{}".into(),
            |c| c.execution[0].details = c.execution[0].details.replace("true", "false"),
        ] {
            let mut other = original.clone();
            mutate(&mut other);
            assert!(candidates(&other).is_empty());
        }
        let mut other = original.clone();
        other.id = "another".into();
        assert_ne!(row.id, candidates(&other)[0].id);
        assert!(verified(&row, b"changed").is_err());
        assert!(verified(&row, b"hello").is_ok());
    }

    #[test]
    fn workbook_readback_uses_exact_version_and_never_returns_binary_as_text() {
        let mut c=chat();
        let root=c.project_roots[0].clone();
        let (book,sheets)=spreadsheet::Workbook::from_request(json!({
            "title":"Inventory", "sheets":[{"name":"Count","rows":[["Label","Old","New"],["=literal","",0],[false,true]]}]
        })).unwrap();
        let bytes=book.to_xlsx().unwrap();
        let event=&mut c.execution[0];
        event.tool=spreadsheet::CREATE.into();
        event.details=json!({"outcome":event.outcome,"readback_verified":true,
            "path":Path::new(&root).join("stock.xlsx"),"after_sha256":hex::encode(Sha256::digest(&bytes)),
            "workbook":{"title":book.title,"sheets":sheets}}).to_string();
        c.workflow_runs.push(serde_json::from_value(json!({"turn_id":"turn","requested_at":1,
            "template":"research_v1","word_report":true,"workspace_root":root})).unwrap());
        let id=candidates(&c)[0].id.clone();
        let row=selected(&c,&id).unwrap();
        let wire=serde_json::to_value(&row).unwrap();
        assert_eq!(wire["preview"],"text");
        assert!(wire.get("workbook").is_none() && wire.get("document").is_none());
        let result=String::from_utf8(preview_bytes(&row,bytes.clone()).unwrap()).unwrap();
        assert!(result.contains("B2 —   C2 0") && result.contains("A3 FALSE   B3 TRUE"));
        assert!(result.contains("A2 \"=literal\""));
        let mut changed=bytes;
        changed[0]^=1;
        assert!(preview_bytes(&row,changed).is_err());
        c.no_project=true;
        assert!(selected(&c,&id).is_err());
    }

    #[test]
    fn table_preview_preserves_numeric_identity_and_rejects_other_versions() {
        let mut c=chat();
        let root=c.project_roots[0].clone();
        let (book,sheets)=spreadsheet::Workbook::from_request(json!({
            "title":"Field study", "sheets":[{"name":"Costs","rows":[["Service","Estimate","Booked"],
                ["Printing",49.95,false],["Shipping",20,true],["Materials",0,""],["=<img src=x>","12.34",""]]}]
        })).unwrap();
        let (bytes,count)=book.checked_xlsx().unwrap();
        let event=&mut c.execution[0];
        event.tool=spreadsheet::CREATE.into();
        event.details=json!({"outcome":event.outcome,"readback_verified":true,
            "path":Path::new(&root).join("study.xlsx"),"after_sha256":hex::encode(Sha256::digest(&bytes)),
            "workbook":{"title":book.title,"sheets":sheets,"checked_cells":count,"check":"serialized_positions_types_values"}}).to_string();
        c.workflow_runs.push(serde_json::from_value(json!({"turn_id":"turn","requested_at":1,
            "template":"research_v1","word_report":true,"workspace_root":root})).unwrap());
        let row=selected(&c,&candidates(&c)[0].id).unwrap();
        let reply=preview_table(&row,&bytes).unwrap();
        let view:Value=serde_json::from_slice(&reply).unwrap();

        assert_eq!(view["sheets"],json!(book.sheets));
        assert_eq!(view["outputId"],row.id);
        assert_eq!(view["sha256"],row.sha256);
        assert!(!view.to_string().contains("study.xlsx"));
        let mut other=bytes;
        other[0]^=1;
        assert!(preview_table(&row,&other).is_err());
    }
    #[test]
    fn word_readback_requires_its_own_workflow_and_current_file() {
        let mut c=chat();
        let root=c.project_roots[0].clone();
        let sources=std::collections::BTreeMap::from([("src".into(),crate::workbench_plan::Source {
            title:"Reference".into(), url:"https://example.org/source".into(),sha256:"reference-digest".into()
        })]);
        let report=word_report::Report::from_markdown("# My report\nResult [src].",&sources).unwrap();
        let bytes=report.to_docx().unwrap();
        let event=&mut c.execution[0];
        event.tool=word_report::CREATE.into();
        event.details=json!({"outcome":event.outcome,"readback_verified":true,
            "path":Path::new(&root).join("research.docx"),"after_sha256":hex::encode(Sha256::digest(&bytes)),
            "report":report}).to_string();
        assert!(candidates(&c).is_empty());
        c.workflow_runs.push(serde_json::from_value(json!({"turn_id":"turn","requested_at":1,
            "template":"research_v1","word_report":true,"workspace_root":root})).unwrap());
        let row=candidates(&c).remove(0);
        assert_eq!(row.preview,Preview::Text);
        assert!(!serde_json::to_string(&row).unwrap().contains("Result"));
        let content=String::from_utf8(preview_bytes(&row,bytes.clone()).unwrap()).unwrap();
        assert!(content.contains("Result [1].") && content.contains("[1] Reference https://example.org/source"));
        assert!(preview_bytes(&row,bytes[1..].to_vec()).is_err());
        c.project_roots.clear();
        assert!(selected(&c,&row.id).is_err());
    }

    #[test]
    fn restored_office_and_pdf_receipts_are_bound_to_the_research_run() {
        for (tool, ext, field) in [
            (word_report::CREATE, "docx", "report"),
            (spreadsheet::CREATE, "xlsx", "workbook"),
            (pdf_report::CREATE, "pdf", "pdf"),
        ] {
            let mut c = chat();
            let root = c.project_roots[0].clone();
            let event = &mut c.execution[0];
            event.tool = tool.into();
            event.outcome = "target_verified".into();
            let mut details = json!({"outcome":event.outcome, "readback_verified":true,
                "path":Path::new(&root).join(format!("report.{ext}")), "after_sha256":"a".repeat(64)});
            details[field] = json!({"title":"Test"});
            event.details = details.to_string();
            assert!(candidates(&c).is_empty());
            c.workflow_runs.push(serde_json::from_value(json!({"turn_id":"turn","requested_at":1,
                "template":"research_v1","word_report":true,"workspace_root":root})).unwrap());
            assert_eq!(candidates(&c)[0].preview, Preview::None);
            c.workflow_runs[0].request.workspace_root.push('x');
            assert!(candidates(&c).is_empty());
        }
    }

    #[test]
    fn html_is_returned_as_text_and_never_as_a_document() {
        let mut c = chat();
        c.execution[0].details = c.execution[0].details.replace("note.md", "page.HTML");
        let row = candidates(&c).remove(0);
        assert_eq!(row.preview, Preview::Html);
        let wire = serde_json::to_value(&row).unwrap();
        assert_eq!(wire["preview"], "html");
        assert_eq!(wire["decision"], "pending");
        assert_eq!(wire["turn_id"], "turn");
        assert!(serde_json::from_str::<Action>(r#""delete""#).is_err());
    }

    #[test]
    fn only_current_version_and_exact_approval_match() {
        let mut c = chat();
        let old = candidates(&c).remove(0);
        let mut write = c.execution[0].clone();
        write.details = write.details.replace(&old.sha256, &"a".repeat(64));
        c.execution.insert(1, write);
        let mut legacy = decision_event(&old, Action::Accept);
        legacy.tool = "workflow_acceptance".into();
        c.execution.push(legacy);
        let rows = candidates(&c);
        assert_eq!(rows.len(), 1);
        assert_ne!(rows[0].id, old.id);
        assert_eq!(rows[0].decision, Decision::Pending);
        let decision = decision_event(&rows[0], Action::Discard);
        assert_eq!(decision.actor, "unknown");
        c.execution.push(decision);
        assert_eq!(candidates(&c)[0].decision, Decision::Discarded);
        assert!(pending(&c, &rows[0].id).is_err());
        c.execution.remove(1);
        assert_eq!(candidates(&c)[0].decision, Decision::Accepted);
    }

    #[test]
    fn no_decision_on_cancel_or_failed_revalidation() {
        let row = candidates(&chat()).remove(0);
        let attempts = Cell::new(0);
        let commit = || {
            attempts.set(attempts.get() + 1);
            verified(&row, b"changed")
        };
        assert!(!confirm_decision(&row, Action::Discard, |_, _| false, commit).unwrap());
        assert_eq!(attempts.get(), 0);
        assert!(confirm_decision(&row, Action::Accept, |_, _| true, commit).is_err());
        assert_eq!(attempts.get(), 1);
    }

    fn image_chat() -> Chat {
        let mut c = chat();
        c.project_roots.clear();
        c.no_project = true;
        c.execution.truncate(1);
        let receipt = &mut c.execution[0];
        receipt.tool = chat_images::RECEIPT.into();
        receipt.gateway = chat_images::ROUTE.into();
        receipt.outcome = "verified".into();
        receipt.details = json!({"source":"generated","image":{"path":"Generated image.png",
            "sha256":"b".repeat(64),"width":10,"height":10,"bytes":100}}).to_string();
        c
    }

    #[test]
    fn private_image_decision_survives_pinning_a_project() {
        for (action, expected) in [(Action::Discard, Decision::Discarded), (Action::Accept, Decision::Accepted)] {
            let mut c = image_chat();
            let row = candidates(&c).remove(0);
            c.execution.push(decision_event(&row, action));
            assert!(pending(&c, &row.id).is_err());
            c.no_project = false;
            c.project_roots = chat().project_roots;
            let pinned = candidates(&c).remove(0);
            assert_eq!(pinned.id, row.id);
            assert_eq!(pinned.decision, expected);
            assert!(pending(&c, &pinned.id).is_err());
        }
    }

    #[test]
    fn assistant_text_and_interrupted_images_are_not_outputs() {
        let mut c = image_chat();
        c.execution[0].kind = "assistant".into();
        assert!(candidates(&c).is_empty());
        c.execution[0].kind = "tool".into();
        let mut stop = c.execution[0].clone();
        stop.tool = "turn_ended".into();
        stop.outcome = "cancelled".into();
        c.execution.push(stop);
        assert!(candidates(&c).is_empty());
    }

    #[test]
    fn generated_png_is_private_and_imported_png_is_an_input() {
        let mut c = image_chat();
        let row = candidates(&c).remove(0);
        assert_eq!(row.preview, Preview::Image);
        assert!(!row.can_reveal);
        c.execution[0].details = c.execution[0].details.replace("generated", "project");
        assert!(candidates(&c).is_empty());
    }
}
