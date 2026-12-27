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

# 1) mcp.rs attribute shuffle fix
p = r"src\mcp.rs"
lines, nl = load(p)
i = find(lines, "#[tauri::command]")
while lines[i + 1].strip() == "#[tauri::command]":
    i += 1
    break
del lines[i - 1]  # remove the duplicate (keep one before gmail fn)
j = find(lines, "pub(crate) async fn mcp_linear_oauth(")
lines[j:j] = ["#[tauri::command]"]
save(p, lines, nl)
print("mcp.rs attributes repaired")

# 2) connected_tools.rs exhaustive sites
p = r"src\connected_tools.rs"
lines, nl = load(p)
for anchor in None, :
    pass
import re
targets = []
for k, l in enumerate(lines):
    if re.search(r"Self::Paige =>", l) and "Provider::Paige" not in l:
        # within tools() already handled; find OTHER match arms:
        pass
# Show the three lines to fix contextually
for ln in (135, 145, 179):
    print("CTX", ln, "|", lines[ln - 1].strip()[:90])
save(p, lines, nl)
