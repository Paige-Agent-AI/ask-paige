import io, subprocess, os

repo = r"C:\Users\tonig\paige\work\desktop-recovery"
ver = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri"
out = os.path.join(repo, r"recovery\OCG-HANDBACK")

# 1) restore OCG registrations in repo lib.rs + build.rs (lost in the earlier wipe;
#    mcp_server_icon was re-added by logo-3 and remains)
l = os.path.join(repo, r"src-tauri\src\lib.rs")
raw = io.open(l, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
if "ask_connect_opencode_go," not in raw:
    anchor = "            ask::ask_connect_openrouter,"
    assert raw.count(anchor) == 1, "lib anchor"
    add = "".join("            ask::ask_%s_opencode_go%s,\n" % (a, b) for a, b in
                  (("connect", ""), ("disconnect", ""), ("set", "_auto")))
    i = raw.find(anchor)
    raw = raw[:i] + add.replace("\n", nl) + raw[i:]
    io.open(l, "w", encoding="utf-8", newline="").write(raw)
    print("lib.rs OCG registrations restored")

b = os.path.join(repo, r"src-tauri\build.rs")
raw = io.open(b, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
if '"ask_connect_opencode_go"' not in raw:
    anchor = '        "ask_connect_openrouter",'
    assert raw.count(anchor) == 1, "build anchor"
    add = nl.join(['        "ask_connect_opencode_go",', '        "ask_disconnect_opencode_go",',
                   '        "ask_set_opencode_go_auto",']) + nl
    i = raw.find(anchor)
    raw = raw[:i] + add + raw[i:]
    io.open(b, "w", encoding="utf-8", newline="").write(raw)
    print("build.rs OCG manifest restored")

# 2) capabilities for OCG commands
cap = os.path.join(repo, r"src-tauri\capabilities\default.json")
raw = io.open(cap, encoding="utf-8", newline="").read()
if "allow-ask-connect-opencode-go" not in raw:
    anchor = '"allow-mcp-server-icon",'
    i = raw.find(anchor)
    assert i > 0
    eol = raw.find("\n", i) + 1
    ws = raw[raw.rfind("\n", 0, i) + 1:i]
    ws = ws[:len(ws) - len(ws.lstrip())]
    add = "".join(ws + '"allow-ask-%s-opencode-go",' % k + "\n"
                  for k in ("connect", "disconnect")) + ws + '"allow-ask-set-opencode-go-auto",' + "\n"
    raw = raw[:eol] + add + raw[eol:]
    io.open(cap, "w", encoding="utf-8", newline="").write(raw)
    print("capabilities OCG entries")

s = os.path.join(repo, r"scripts\test-security-config.mjs")
raw = io.open(s, encoding="utf-8", errors="replace", newline="").read()
if "allow-ask-connect-opencode-go" not in raw:
    i = raw.find('"allow-mcp-server-icon",')
    eol = raw.find("\n", i) + 1
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    add = nl.join([
        "  // OpenCode Go + connector brand marks (Owner assignment 2026-12-26/27).",
        '  "allow-ask-connect-opencode-go",',
        '  "allow-ask-disconnect-opencode-go",',
        '  "allow-ask-set-opencode-go-auto",',
    ]) + nl
    raw = raw[:eol] + add + raw[eol:]
    io.open(s, "w", encoding="utf-8", newline="").write(raw)
    print("security snapshot OCG entries")

# 3) regenerate combined uncommitted patch
r = subprocess.run(["git", "diff", "--ignore-cr-at-eol"], capture_output=True, text=True, cwd=repo)
io.open(os.path.join(out, "dev-icon-and-branding.patch"), "w", encoding="utf-8", newline="\n").write(r.stdout)
print("combined patch lines:", len(r.stdout.splitlines()))
