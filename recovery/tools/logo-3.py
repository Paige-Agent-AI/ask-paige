import io

def load(p):
    raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:70])

# 1) fix the servers lookup in mcp.rs
p = r"src-tauri\src\mcp.rs"
lines, nl = load(p)
i = find(lines, "let guard = state.lock().ok()?;")
assert "servers.iter()" in lines[i + 1], lines[i + 1]
lines[i + 1] = ("            guard.connections.values().find_map(|c| match &c.config.transport {"
                + " McpTransport::Remote { url, .. } if c.id_marker == id { Some(url.clone()) }"
                + " _ => None })?")
# simpler correct form:
lines[i + 1] = ("            let conn = guard.connections.get(&id)?;"
                + " match &conn.config.transport { McpTransport::Remote { url, .. } => url.clone(), _ => return None }")
save(p, lines, nl)
print("mcp.rs lookup fixed")

# 2) lib.rs handler
l = r"src-tauri\src\lib.rs"
lines, nl = load(l)
if "mcp_server_icon," not in "\n".join(lines):
    g = find(lines, "mcp::mcp_receipts,")
    lines[g + 1:g + 1] = ["            mcp::mcp_server_icon,"]
save(l, lines, nl)
print("lib.rs handler")

# 3) build.rs manifest
b = r"src-tauri\build.rs"
lines, nl = load(b)
if '"mcp_server_icon"' not in "\n".join(lines):
    g = find(lines, '"mcp_receipts",')
    lines[g + 1:g + 1] = ['        "mcp_server_icon",']
save(b, lines, nl)
print("build.rs manifest")

# 4) capabilities + security snapshot
cap = r"src-tauri\capabilities\default.json"
raw = io.open(cap, encoding="utf-8", newline="").read()
if "allow-mcp-server-icon" not in raw:
    for anchor in ('"allow-mcp-receipts",', '"allow-mcp-connect",'):
        i = raw.find(anchor)
        if i >= 0:
            break
    eol = raw.find("\n", i) + 1
    ws = raw[raw.rfind("\n", 0, i) + 1:i]
    ws = ws[:len(ws) - len(ws.lstrip())]
    raw = raw[:eol] + ws + '"allow-mcp-server-icon",' + "\n" + raw[eol:]
    io.open(cap, "w", encoding="utf-8", newline="").write(raw)
    print("capabilities entry")

s = r"scripts\test-security-config.mjs"
raw = io.open(s, encoding="utf-8", errors="replace", newline="").read()
if "allow-mcp-server-icon" not in raw:
    i = raw.find('"allow-mcp-receipts",')
    if i < 0: i = raw.find('"allow-mcp-connect",')
    eol = raw.find("\n", i) + 1
    raw = raw[:eol] + '  "allow-mcp-server-icon",' + ("\r\n" if "\r\n" in raw[:4000] else "\n") + raw[eol:]
    io.open(s, "w", encoding="utf-8", newline="").write(raw)
    print("security snapshot entry")
