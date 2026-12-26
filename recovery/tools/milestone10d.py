import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

# ---- chats.rs: previous-report lookup (receipt-sourced, same-chat) ----
c = r"src\chats.rs"
lines, nl = load(c)
i = find(lines, "pub(crate) fn visual_run(")
helper = '''    /// CJ-01 revision journey: the latest committed, verified Word report in
    /// this chat from a DIFFERENT turn, taken from its durable receipt.
    pub(crate) fn previous_word_report(id: &str, exclude_turn: &str) -> Result<Option<serde_json::Value>, String> {
        Self::access(false, |store| {
            let chat = store.find(id).ok_or("Conversation was not found.")?;
            Ok(chat.execution.iter().rev()
                .filter(|event| event.kind == "tool"
                    && event.tool == crate::word_report::CREATE
                    && matches!(event.outcome.as_str(), "committed_verified" | "target_verified")
                    && event.turn_id.as_deref().unwrap_or("") != exclude_turn)
                .find_map(|event| {
                    let details: serde_json::Value = serde_json::from_str(&event.details).ok()?;
                    let report = details.get("report")?;
                    report.get("blocks").and_then(|b| b.as_array()).map(|_| report.clone())
                }))
        })
    }
'''
lines[i:i] = helper.split("\n")
save(c, lines, nl)
print("chats.rs lookup added")

# ---- workflows.rs: context builder ----
w = r"src\workflows.rs"
lines, nl = load(w)
i = find(lines, "pub(crate) fn research_artifact(")
builder = '''/// CJ-01 REVISION context (rebuilt to the recorded f7aeacb behavior): when a
/// Word-report run happens in a chat that already holds a committed verified
/// report from another turn, inject the previous version (rebuilt from the
/// durable receipt blocks) plus its citation legend, so the revision writes a
/// COMPLETE updated document with freshly re-read sources instead of patching
/// from memory. Empty string when there is no previous version.
pub(crate) fn word_revision_context(chat_id: &str, turn_id: &str) -> String {
    let Ok(Some(report)) = ChatsStore::previous_word_report(chat_id, turn_id) else { return String::new(); };
    let mut md = String::new();
    if let Some(title) = report["title"].as_str() {
        md.push_str(&format!("# {title}\\n\\n"));
    }
    if let Some(blocks) = report["blocks"].as_array() {
        for block in blocks {
            let style = block["style"].as_str().unwrap_or("paragraph");
            let text = block["text"].as_str().unwrap_or("");
            match style {
                "heading" => md.push_str(&format!("## {text}\\n\\n")),
                "bullet" => md.push_str(&format!("- {text}\\n")),
                _ => md.push_str(&format!("{text}\\n\\n")),
            }
        }
    }
    let mut legend = String::new();
    if let Some(sources) = report["sources"].as_array() {
        for (n, source) in sources.iter().enumerate() {
            let title = source["title"].as_str().unwrap_or("source");
            let url = source["url"].as_str().unwrap_or("");
            legend.push_str(&format!("[{}] {title} {url}\\n", n + 1));
        }
    }
    if md.trim().is_empty() { return String::new(); }
    format!(
        "\\nREVISING a previous Word report from this conversation. Keep what still holds, apply the owner's newest \\nrequest, and write a COMPLETE updated report with create_word_report under a NEW .docx filename. \\nThe numeric citations [1].. in the previous version referred to the sources in the legend below; re-read \\nwith read_official_source every source you keep and cite using THIS run's source IDs - never copy the \\nold numeric citations.\\n\\nPrevious version:\\n{md}\\nPrevious citation legend:\\n{legend}"
    )
}
'''
lines[i:i] = builder.split("\n")
save(w, lines, nl)
print("workflows.rs context builder added")

# ---- ask.rs: inject into guidance ----
a = r"src\ask.rs"
lines, nl = load(a)
i = find(lines, 'let guidance = if planning { workbench_plan::GUIDANCE } else { "" };')
lines[i:i + 1] = '''    let revision = if word_flow.is_some() {
        chat_id.map(|id| crate::workflows::word_revision_context(id, turn_id)).unwrap_or_default()
    } else { String::new() };
    let guidance = if planning { workbench_plan::GUIDANCE } else { "" }.to_string() + &revision;'''.split("\n")
save(a, lines, nl)
print("ask.rs revision injection wired")
