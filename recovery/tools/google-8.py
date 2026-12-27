import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:70])

p = r"src\mcp.rs"
lines, nl = load(p)
i = find(lines, "#[tauri::command]", find(lines, "async fn mcp_paige_oauth") )
while lines[i].strip() == "#[tauri::command]" and lines[i + 1].strip() == "#[tauri::command]":
    del lines[i + 1]
save(p, lines, nl)
print("dup attr removed")

p = r"src\connected_tools.rs"
lines, nl = load(p)
i = find(lines, 'Self::Paige => "paige",')
lines[i + 1:i + 1] = ['Self::Gmail => "gmail",', 'Self::Drive => "drive",']
i = find(lines, 'Self::Paige => "PAIGE Orchestrator",')
lines[i + 1:i + 1] = ['Self::Gmail => "Gmail",', 'Self::Drive => "Google Drive",']
i = find(lines, 'Self::Paige => ("list_subagents", Some("delegate_to_subagent")),')
lines[i + 1:i + 1] = [
    '            Self::Gmail => ("gmail.get_thread", Some("gmail.create_draft")),',
    '            Self::Drive => ("drive.search_files", None),',
]
save(p, lines, nl)
print("connected_tools arms complete")
