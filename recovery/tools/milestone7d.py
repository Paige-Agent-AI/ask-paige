import io
p = r"src\ask.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

# 1) resume path: infer which artifact tool committed from saved messages
i = find("return finish_word_report(app, chat_id, turn_id, &model);")
lines[i:i + 1] = ('''            let tool = saved.messages.iter().rev()
                .filter_map(|message| message["tool_calls"].as_array()).flatten()
                .filter_map(|call| call["function"]["name"].as_str())
                .find(|name| matches!(*name, CREATE_WORD | CREATE_XLSX | CREATE_PDF))
                .unwrap_or(CREATE_WORD).to_string();
            return finish_artifact(app, chat_id, turn_id, &model, &tool);''').split("\n")

# 2) remove the now-unused finish_word_report wrapper
f = find("fn finish_word_report(")
attr = f - 1
if lines[attr].strip().startswith("#["):
    f = attr
end = f
depth = 0
while True:
    depth += lines[end].count("{") - lines[end].count("}")
    if depth == 0 and end > f:
        break
    end += 1
del lines[f:end + 1]

io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("resume routed to finish_artifact; wrapper removed")

# 3) workflows.rs: local_tool + guidance + artifact binding
w = r"src\workflows.rs"
lines, nl = load_lines = None, None
raw = io.open(w, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def findw(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("wf not found: " + text[:60])

i = findw("crate::word_report::CREATE | crate::workbench_plan::RESEARCH")
lines[i] = lines[i].replace("crate::word_report::CREATE | crate::workbench_plan::RESEARCH",
    "crate::word_report::CREATE | crate::spreadsheet::CREATE\n                | crate::pdf_report::CREATE | crate::workbench_plan::RESEARCH")
g = findw("Then call create_word_report with a new .docx path and the full report.")
if g is not None:
    # extend guidance text to all three artifact tools (recorded direction)
    for k in range(max(0, g - 3), g + 1):
        if "create_word_report with a new .docx path" in lines[k]:
            lines[k] = lines[k].replace(
                "Then call create_word_report with a new .docx path and the full report.",
                "Then call the artifact tool the task needs, as the only action in its round: create_word_report (.docx), create_excel_workbook (.xlsx with typed cells - numbers for money and quantities) or create_pdf_document (.pdf fixed layout). Default to create_word_report when the request does not name a format.")
            break
io.open(w, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("workflows.rs scope+guidance extended")
