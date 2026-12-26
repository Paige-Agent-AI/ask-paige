import io
p = r"src\ask.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if lines[i].strip() == text.strip():
            return i
    raise AssertionError("not found: " + text[:70])

def splice(idx, insert_lines):
    lines[idx:idx] = insert_lines.split("\n")

# 1) imports
i = find("use crate::word_report::{self, CREATE as CREATE_WORD};")
splice(i + 1, "use crate::spreadsheet::{self, CREATE as CREATE_XLSX};\nuse crate::pdf_report::{self, CREATE as CREATE_PDF};")

# 2) prepare functions after finish_word_report body - locate fn prepare_word_report (search up)
fwr = find("fn finish_word_report(")
# insert new prepare fns BEFORE finish_word_report (after report_from_args which precedes it)
prep = '''/// Mirror of the Word preparation for Excel workbooks: validate the request
/// shape first (fail-closed bounds live in the module), produce the .xlsx
/// bytes, refuse to touch an existing path, and carry the sheet summary as
/// the owner-review preview.
fn prepare_excel_workbook(
    app: &AppHandle, args: &serde_json::Value, workflow: &WorkflowRequest,
) -> Result<PreparedWrite, String> {
    let path = crate::workbench_plan::relative_key(args["path"].as_str().ok_or("Name a new workbook filename.")?)?;
    if std::path::Path::new(&path).extension().is_none_or(|extension| !extension.eq_ignore_ascii_case("xlsx")) {
        return Err("The workbook filename must end in .xlsx.".into());
    }
    let (book, summaries) = spreadsheet::Workbook::from_request(args.clone())?;
    let content = book.to_xlsx()?;
    let (target, before_sha) = crate::broker::workflow_file_checksum(
        app.state::<Mutex<BrokerState>>(), &workflow.workspace_root, &path, true,
    )?;
    if !before_sha.is_empty() {
        return Err("A file already exists at that path. Choose a new workbook filename.".into());
    }
    let edit = continuation::FileEdit { path: target, sha256: hex::encode(sha2::Sha256::digest(&content)) };
    Ok(PreparedWrite {
        relative_path: path, edit, content, before_sha, targeted: false, already_current: false,
        preview: Some(serde_json::json!({ "workbook": { "title": book.title, "sheets": summaries } })),
    })
}

/// Mirror of the Word preparation for fixed-layout PDF documents.
fn prepare_pdf_document(
    app: &AppHandle, args: &serde_json::Value, workflow: &WorkflowRequest,
) -> Result<PreparedWrite, String> {
    let path = crate::workbench_plan::relative_key(args["path"].as_str().ok_or("Name a new PDF filename.")?)?;
    if std::path::Path::new(&path).extension().is_none_or(|extension| !extension.eq_ignore_ascii_case("pdf")) {
        return Err("The document filename must end in .pdf.".into());
    }
    let markdown = args["content"].as_str().ok_or("Provide the complete document text.")?;
    let (bytes, summary) = pdf_report::build(markdown)?;
    let (target, before_sha) = crate::broker::workflow_file_checksum(
        app.state::<Mutex<BrokerState>>(), &workflow.workspace_root, &path, true,
    )?;
    if !before_sha.is_empty() {
        return Err("A file already exists at that path. Choose a new PDF filename.".into());
    }
    let edit = continuation::FileEdit { path: target, sha256: hex::encode(sha2::Sha256::digest(&bytes)) };
    Ok(PreparedWrite {
        relative_path: path, edit, content: bytes, before_sha, targeted: false, already_current: false,
        preview: Some(serde_json::json!({ "pdf": summary })),
    })
}

/// Per-tool completion text (Word/Excel/PDF share the review pipeline).
fn finish_artifact(
    app: &AppHandle, chat_id: Option<&str>, turn_id: &str, model: &ModelCandidate, tool: &str,
) -> Result<serde_json::Value, String> {
    let name = match tool {
        CREATE_XLSX => "Excel workbook",
        CREATE_PDF => "PDF document",
        _ => "Word report",
    };
    let text = format!("I created the {name} and verified the saved file. Open Outputs in Workbench to review, reveal or accept it.");
    publish_receipt(app, chat_id, AskReceipt {
        timestamp: now_ms(), turn_id: turn_id.into(), kind: "workflow".into(),
        tool: "final_answer".into(), gateway: model.gateway.clone(), model: model.id.clone(),
        outcome: "complete".into(), summary: text.clone(), details: String::new(), actor: default_actor(),
    }, Some(ChatMessage {
        role: "assistant".into(), text: text.clone(), tool_events: vec![], model_label: None,
        model: None, gateway: None, turn_id: Some(turn_id.into()),
    }))?;
    Ok(serde_json::json!({"turn_id":turn_id,"status":"complete","text":text}))
}

'''
splice(fwr, prep)

# 3) dispatch arm + artifact extraction (now shifted)
i = find('"write_file" | CREATE_WORD => {')
lines[i] = '        "write_file" | CREATE_WORD | CREATE_XLSX | CREATE_PDF => {'
r = find('let report = write.preview.as_ref().and_then(|preview| preview.get("report")).cloned();')
lines[r] = '''            // Artifact preview carries exactly one keyed payload: report,
            // workbook or pdf summary.
            let artifact = write.preview.as_ref().and_then(|preview| {
                ["report", "workbook", "pdf"].iter()
                    .find_map(|key| preview.get(*key).map(|value| (*key, value.clone())))
            });'''
# find the attach site: result["report"] = report;
k = r
while 'result["report"] = report' not in lines[k]:
    k += 1
a0 = k - 1  # the && let Some line above
lines[a0:k + 2] = '''            if receipt.readback_verified { if let Some((key, value)) = artifact { result[key] = value; } }'''.split("\n")

# 4) flight recovery branch
i = find('} else if flight.tool == CREATE_WORD && flight.approved && flight.apply_started {')
end = i + 1
while lines[end].strip() != "})()":
    end += 1
lines[i] = '''        } else if matches!(flight.tool.as_str(), CREATE_WORD | CREATE_XLSX | CREATE_PDF)
            && flight.approved && flight.apply_started {'''
block = '''            (|| {
                let (path, edit) = flight.relative_path.as_ref().zip(flight.edit.as_ref())?;
                let workflow = workflow.filter(|flow| flow.word_report())?;
                let (target, hash) = crate::broker::workflow_file_checksum(
                    app.state::<Mutex<BrokerState>>(), &workflow.workspace_root, path, false,
                ).ok()?;
                if target != edit.path || hash != edit.sha256 { return None; }
                let call = saved.messages.iter().rev().filter_map(|message| message["tool_calls"].as_array())
                    .flatten().find(|call| call["id"].as_str() == Some(&flight.id))?;
                let args = serde_json::from_str(call["function"]["arguments"].as_str()?).ok()?;
                let preview: serde_json::Value = match flight.tool.as_str() {
                    CREATE_XLSX => {
                        let (book, summaries) = spreadsheet::Workbook::from_request(args).ok()?;
                        if hex::encode(sha2::Sha256::digest(book.to_xlsx().ok()?)) != hash { return None; }
                        serde_json::json!({ "workbook": { "title": book.title, "sheets": summaries } })
                    }
                    CREATE_PDF => {
                        let (bytes, summary) = pdf_report::build(args["content"].as_str()?).ok()?;
                        if hex::encode(sha2::Sha256::digest(&bytes)) != hash { return None; }
                        serde_json::json!({ "pdf": summary })
                    }
                    _ => {
                        let (_, report) = report_from_args(&args, saved.workbench_plan.as_ref()?).ok()?;
                        if hex::encode(sha2::Sha256::digest(report.to_docx().ok()?)) != hash { return None; }
                        serde_json::json!({ "report": report })
                    }
                };
                saved.verified_edits.insert(edit.key());
                let mut verified = serde_json::json!({ "path": target, "after_sha256": hash,
                    "readback_verified": true, "outcome": "target_verified" });
                if let (Some(base), Some(extra)) = (verified.as_object_mut(), preview.as_object()) {
                    base.extend(extra.clone());
                }
                Some(verified)'''.split("\n")
lines[i + 1:end] = block
# keep the '})()' closer line intact

# 5) interrupted list
i = find('} else if matches!(flight.tool.as_str(), "write_file" | CREATE_WORD) || continuation::safe_to_interrupt(&flight.tool)')
lines[i] = '        } else if matches!(flight.tool.as_str(), "write_file" | CREATE_WORD | CREATE_XLSX | CREATE_PDF)\n            || continuation::safe_to_interrupt(&flight.tool)'

# 6) tools extend for word flow
i = find("tools.extend([read_source, word_report::definition()]);")
lines[i] = "        tools.extend([read_source, word_report::definition(), spreadsheet::definition(), pdf_report::definition()]);"

# 7) needs_workspace
i = find('''&& matches!(tc.name.as_str(), "read_file" | "list_files" | "write_file" | CREATE_WORD | "run_command"''')
lines[i] = '''                && matches!(tc.name.as_str(), "read_file" | "list_files" | "write_file" | CREATE_WORD
                    | CREATE_XLSX | CREATE_PDF | "run_command"'''

# 8) writes_file
i = find('let writes_file = matches!(tc.name.as_str(), "write_file" | CREATE_WORD);')
lines[i] = '            let writes_file = matches!(tc.name.as_str(), "write_file" | CREATE_WORD | CREATE_XLSX | CREATE_PDF);'

# 9) sole-action gate
i = find("if tc.name != CREATE_WORD || outcome.tool_calls.len() != 1 {")
lines[i] = '                        if !matches!(tc.name.as_str(), CREATE_WORD | CREATE_XLSX | CREATE_PDF)\n                            || outcome.tool_calls.len() != 1 {'
j = i + 1
while "only action in its round" not in lines[j]:
    j += 1
lines[j] = '                            return Err("Open the artifact review as the only action in its round.'.replace("\n", "") + ' (Word report, Excel workbook or PDF document).".into());'

# 10) prepared_write branch
i = find("let prepared_write = if workflow_scope.is_ok() && !needs_workspace && tc.name == CREATE_WORD {")
end = i + 1
while "if workflow_scope.is_ok() && !needs_workspace && tc.name == \"write_file\" && provider.is_none() {" not in lines[end]:
    end += 1
new_branch = '''        let prepared_write = if workflow_scope.is_ok() && !needs_workspace
            && matches!(tc.name.as_str(), CREATE_WORD | CREATE_XLSX | CREATE_PDF) {
            match tc.name.as_str() {
                CREATE_WORD => word_flow.zip(checkpoint.as_ref().and_then(|saved| saved.workbench_plan.as_ref()))
                    .ok_or_else(|| "Create Word reports from a saved Research workflow.".to_string())
                    .and_then(|(workflow, sources)| prepare_word_report(app, &args, workflow, sources)),
                CREATE_XLSX => word_flow
                    .ok_or_else(|| "Create workbooks from a saved Research workflow.".to_string())
                    .and_then(|workflow| prepare_excel_workbook(app, &args, workflow)),
                CREATE_PDF => word_flow
                    .ok_or_else(|| "Create PDF documents from a saved Research workflow.".to_string())
                    .and_then(|workflow| prepare_pdf_document(app, &args, workflow)),
                _ => unreachable!(),
            }.map(Some)
        } else if workflow_scope.is_ok() && !needs_workspace && tc.name == "write_file" && provider.is_none() {'''.split("\n")
lines[i:end + 1] = new_branch

# 11) receipt summary site
i = find('Ok(_) if tc.name == CREATE_WORD && write_outcome == Some("committed_verified") =>')
end = i
while "Word report saved and checksum verified" not in lines[end]:
    end += 1
lines[i:end + 1] = '''                Ok(_) if write_outcome == Some("committed_verified")
                    && matches!(tc.name.as_str(), CREATE_WORD | CREATE_XLSX | CREATE_PDF) =>
                    match tc.name.as_str() {
                        CREATE_XLSX => "Excel workbook saved and checksum verified".into(),
                        CREATE_PDF => "PDF document saved and checksum verified".into(),
                        _ => "Word report saved and checksum verified".into(),
                    },'''.split("\n")

# 12) finish site
i = find('if tc.name == CREATE_WORD && write_outcome == Some("committed_verified") {')
lines[i] = '            if matches!(tc.name.as_str(), CREATE_WORD | CREATE_XLSX | CREATE_PDF)\n                && write_outcome == Some("committed_verified") {'
j = i + 1
while "finish_word_report(" not in lines[j]:
    j += 1
lines[j] = '                return finish_artifact(app, chat_id, turn_id, &model, &tc.name);'

io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("milestone 7c: all sites patched")
