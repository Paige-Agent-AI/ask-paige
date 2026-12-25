import io
p = r"src\workflows.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

# Split the pure renderer from the store lookup.
i = find("pub(crate) fn word_revision_context(chat_id: &str, turn_id: &str) -> String {")
j = find("let Ok(Some(report)) = ChatsStore::previous_word_report(chat_id, turn_id) else { return String::new(); };")
lines[j] = "    let Ok(Some(report)) = ChatsStore::previous_word_report(chat_id, turn_id) else { return String::new(); };\n    render_revision_context(&report)"
# cut everything after that line until the function's closing (find 'if md.trim().is_empty()')
k = find("if md.trim().is_empty() { return String::new(); }")
# find the line closing word_revision_context (ends with '}' at depth 0 of fn) - the format! block then '}' lines
m = k
depth = 0
while True:
    m += 1
    depth += lines[m].count("{") - lines[m].count("}")
    if depth <= 0 and lines[m].strip() == "}":
        break
body = lines[j + 1:m]           # md/legend assembly + final format
# rebuild: pure fn containing body, context fn wrapper above
header = lines[i:j + 1]
closer = [m]
new_lines = []
new_lines.append("pub(crate) fn word_revision_context(chat_id: &str, turn_id: &str) -> String {")
new_lines.append("    let Ok(Some(report)) = ChatsStore::previous_word_report(chat_id, turn_id) else { return String::new(); };")
new_lines.append("    render_revision_context(&report)")
new_lines.append("}")
new_lines.append("")
new_lines.append("/// Pure renderer (testable): previous-version markdown + legend from a receipt report.")
new_lines.append("pub(crate) fn render_revision_context(report: &serde_json::Value) -> String {")
new_lines.extend(body)
new_lines.append("}")
lines[i:m + 1] = new_lines

# test
t = find("mod tests {")
test = '''    #[test]
    fn revision_context_rebuilds_previous_version_and_legend() {
        let report = serde_json::json!({
            "title": "Q4 Review",
            "blocks": [
                {"style": "heading", "text": "Findings"},
                {"style": "bullet", "text": "Spend under plan [1]."},
                {"style": "paragraph", "text": "Continuity work proceeds."}
            ],
            "sources": [{"title": "Cost ledger", "url": "https://intra/ledger", "sha256": "ab"}]
        });
        let text = render_revision_context(&report);
        assert!(text.contains("REVISING a previous Word report"));
        assert!(text.contains("# Q4 Review"));
        assert!(text.contains("## Findings"));
        assert!(text.contains("- Spend under plan [1]."));
        assert!(text.contains("[1] Cost ledger https://intra/ledger"));
        assert!(text.contains("never copy the"));
        assert_eq!(render_revision_context(&serde_json::json!({})), String::new());
    }'''
lines[t + 1:t + 1] = test.split("\n")
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("pure renderer extracted + test added")
