//! Synthetic saved receipts only. No chat store, broker, model or filesystem.
use super::*;
use crate::chats::Chat;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const CONTENT: &str = "item,qty\nCafé,2\n";
const REVISED: &str = "item,qty\nCafé,3\n";
const FIRST_PAGE: &str = "item,qty\nCafé";

fn file(turn: &str, content: &str) -> Input {
    Input::File {
        turn: turn.into(),
        path: "notes.csv".into(),
        sha256: hex::encode(Sha256::digest(content.as_bytes())),
    }
}

fn event(turn: &str, time: u64, kind: &str, tool: &str, outcome: &str, details: Value) -> Value {
    json!({"timestamp":time,"turn_id":turn,"kind":kind,"tool":tool,"outcome":outcome,
        "actor":"agent","gateway":"test-harness","model":"fixture",
        "summary":if tool=="final_answer" {"I checked notes.csv."} else {""},
        "details":details.to_string()})
}

fn selection(turn: &str, time: u64) -> Value {
    event(turn, time, "model_turn", "select_model", "selected",
        json!({"manual_pin_honored":true,"rationale":"Pinned fixture"}))
}

fn round(turn: &str, time: u64, read: bool) -> Value {
    event(turn, time, "model_turn", "model_round", if read {"tools_returned"} else {"answered"},
        json!({"reported_model":"fixture","provider":null,"http_status":200,
            "request_bytes":512,"elapsed_ms":1,"request_id":format!("{turn}-{time}"),
            "finish_reason":if read {"tool_calls"} else {"stop"},
            "returned_tool_calls":if read {1} else {0}}))
}

fn fixture(split: bool, revised: bool) -> (Chat, String, Input) {
    let root = if cfg!(windows) { r"C:\work" } else { "/work" }.to_string();
    let mut messages = Vec::new();
    let mut execution = Vec::new();
    let mut recorded = Vec::new();
    let mut time = 1;
    for (turn, text) in [("first", CONTENT), ("second", REVISED)] {
        if turn == "second" && !revised { break; }
        recorded.push(turn);
        messages.push(json!({"turn_id":turn,"role":"user","text":"Read notes.csv."}));
        messages.push(json!({"turn_id":turn,"role":"assistant","text":"I checked notes.csv.",
            "gateway":"test-harness","model":"fixture","model_label":"fixture (test-harness)"}));
        execution.push(selection(turn, time));
        let hash = hex::encode(Sha256::digest(text.as_bytes()));
        // The continuation starts after a multi-byte character, in bytes, not characters.
        let mut offset = 0;
        let mut ends = Vec::new();
        if split { ends.push(FIRST_PAGE.len()); }
        ends.push(text.len());
        for end in ends {
            let complete = end == text.len();
            let mut page = json!({"path":"notes.csv","sha256":hash,"size":text.len(),
                "offset_bytes":offset,"delivered_bytes":end-offset,"total_bytes":text.len(),
                "start_line":1+text[..offset].matches('\n').count(),"content":&text[offset..end],
                "complete":complete,"next_offset_bytes":null});
            if !complete {
                page["next_offset_bytes"] = json!(end);
                page["notice"] = json!(format!(
                    "TRUNCATED: bytes {offset}..{end} of {} delivered. The file is NOT fully read - call \
                     read_file again for this path with offset_bytes={end} and expected_sha256=\"{hash}\" \
                     (this also proves the file did not change between reads). Do not summarize or \
                     propose against this file until complete=true is received.", text.len()));
            }
            execution.push(round(turn, time+1, true));
            execution.push(event(turn, time+2, "tool_start", "read_file", "started",
                json!({"call_id":format!("{turn}-{offset}")})));
            execution.push(event(turn, time+3, "tool", "read_file", "ok", page));
            time += 3;
            offset = end;
        }
        execution.push(round(turn, time+1, false));
        execution.push(event(turn, time+2, "model_turn", "final_answer", "complete",
            json!({"rounds":if split {3} else {2},"usage":null})));
        time += 3;
    }
    messages.push(json!({"turn_id":"now","role":"user","text":"Create a workbook from notes.csv."}));
    execution.push(selection("now", time+1));
    let chat = serde_json::from_value(json!({
        "id":"chat","title":"Notes","archived":false,"created_at":1,"updated_at":time+1,
        "project_roots":[root],"project_bound_from":0,"no_project":false,
        "messages":messages,"recorded_turn_ids":recorded,"execution":execution,
        "workflow_runs":[{"turn_id":"now","requested_at":time,"workspace_root":root,
            "template":"research_v1","word_report":true}]
    })).unwrap();
    (chat, root, file("first", CONTENT))
}

pub(super) fn example() -> (Chat, String, Input) {
    fixture(false, false)
}

fn eligible(chat: &Chat, root: &str, input: &Input) -> bool {
    let target = Target::new("chat", "now", root, "test-harness", "fixture");
    select(chat, &target, std::slice::from_ref(input)).is_ok()
}

fn change_detail(chat: &mut Chat, index: usize, key: &str, replacement: Value) {
    let details = &mut chat.execution[index].details;
    let mut value: Value = serde_json::from_str(details).unwrap();
    value[key] = replacement;
    *details = value.to_string();
}

#[test]
fn selects_only_the_complete_requested_version() {
    for split in [false, true] {
        let (chat, root, input) = fixture(split, false);
        assert!(eligible(&chat, &root, &input));
        assert!(!eligible(&chat, &root, &file("first", REVISED)));
        assert!(!eligible(&chat, &root, &file("now", CONTENT)));
        assert!(!eligible(&chat, &root, &file("missing", CONTENT)));
        assert!(!eligible(&chat, &format!("{root}-other"), &input));
    }
}

#[test]
fn rejects_corrupt_content_and_discontinuous_windows() {
    let (chat, root, input) = fixture(true, false);
    for (index, key, value) in [
        (3, "content", json!("name,qty\nCafé")),
        (3, "offset_bytes", json!(1)),
        (3, "next_offset_bytes", json!(FIRST_PAGE.chars().count())),
        (6, "offset_bytes", json!(FIRST_PAGE.chars().count())),
        (6, "sha256", json!(hex::encode(Sha256::digest(REVISED.as_bytes())))),
        (6, "path", json!("other.csv")),
        (6, "complete", json!(false)),
    ] {
        let mut altered = chat.clone();
        change_detail(&mut altered, index, key, value);
        assert!(!eligible(&altered, &root, &input), "event {index}, {key}");
    }
}

#[test]
fn rejects_broken_turn_route_and_receipt_order() {
    let (chat, root, input) = example();
    for (index, key, value) in [
        (3usize, "actor", "human"), (3, "model", "other"), (3, "turn_id", "now"),
        (3, "outcome", "error"), (5, "outcome", "failed"), (6, "model", "other"),
    ] {
        let mut doc = serde_json::to_value(&chat).unwrap();
        doc["execution"][index][key] = json!(value);
        let altered: Chat = serde_json::from_value(doc).unwrap();
        assert!(!eligible(&altered, &root, &input), "event {index}, {key}");
    }
    for index in [1, 4] {
        let mut altered = chat.clone();
        change_detail(&mut altered, index, "reported_model", json!("substitute"));
        assert!(!eligible(&altered, &root, &input), "model round {index}");
    }
    let mut altered = chat.clone();
    altered.execution.swap(2, 3);
    assert!(!eligible(&altered, &root, &input));
    let mut altered = chat.clone();
    altered.messages.swap(1, 2);
    assert!(!eligible(&altered, &root, &input));
}

#[test]
fn rejects_unbound_or_inactive_history() {
    let (chat, root, input) = example();
    for (key, value) in [
        ("archived", json!(true)), ("project_bound_from", json!(1)),
        ("project_bound_from", Value::Null), ("no_project", json!(true)),
        ("project_roots", json!([format!("{root}-other")])), ("recorded_turn_ids", json!([])),
    ] {
        let mut doc = serde_json::to_value(&chat).unwrap();
        doc[key] = value;
        let altered: Chat = serde_json::from_value(doc).unwrap();
        assert!(!eligible(&altered, &root, &input), "{key}");
    }
    let mut altered = chat.clone();
    altered.workflow_runs[0].request.workspace_root.push_str("-other");
    assert!(!eligible(&altered, &root, &input));
}

#[test]
fn newer_read_shadows_older_version_of_the_same_path() {
    let (chat, root, first) = fixture(false, true);
    assert!(!eligible(&chat, &root, &first));
    assert!(eligible(&chat, &root, &file("second", REVISED)));
}
