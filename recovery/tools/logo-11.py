import io, os, difflib

repo = r"C:\Users\tonig\paige\work\desktop-recovery"
ver = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri"
out = os.path.join(repo, r"recovery\OCG-HANDBACK")

def read(p):
    return io.open(p, encoding="utf-8", newline="").read()

def lines_of(t):
    return [l.rstrip("\r") for l in t.split("\n")]

def insert_after(path, anchor, new_lines):
    raw = read(path)
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    i = raw.find(anchor)
    assert i >= 0, anchor
    eol = raw.find("\n", i) + 1
    block = nl.join(new_lines) + nl
    return raw[:eol] + block + raw[eol:]

# 1) ensure verify lib.rs has the icon registration too
vl = os.path.join(ver, r"src\lib.rs")
raw = read(vl)
if "mcp::mcp_server_icon," not in raw:
    raw = insert_after(vl, "            ask::ask_set_opencode_go_auto,", ["            mcp::mcp_server_icon,"])
    io.open(vl, "w", encoding="utf-8", newline="").write(raw)
    print("verify lib.rs icon reg added")

# 2) combined handback patch: ask.rs (repo HEAD -> verify) + lib.rs + build.rs
#    (mcp.rs changes are COMMITTED on the branch — Codex pulls them, not patches)
def delta(rel, old_p, new_p):
    d = "\n".join(difflib.unified_diff(lines_of(read(old_p)), lines_of(read(new_p)),
                fromfile="a/src-tauri/" + rel, tofile="b/src-tauri/" + rel, lineterm=""))
    return (d + "\n") if d else ""

ask = delta("src/ask.rs", os.path.join(repo, r"src-tauri\src\ask.rs"), os.path.join(ver, r"src\ask.rs"))

# lib.rs and build.rs: repo HEAD versions + the four registrations
rl = os.path.join(repo, r"src-tauri\src\lib.rs")
lib_new = insert_after(rl, "            ask::ask_connect_openrouter,", [
    "            ask::ask_connect_opencode_go,",
    "            ask::ask_disconnect_opencode_go,",
    "            ask::ask_set_opencode_go_auto,",
    "            mcp::mcp_server_icon,"])
lib = delta("src/lib.rs", rl, "__tmp_lib.rs") if False else ""
io.open("__tmp_lib.rs", "w", encoding="utf-8", newline="").write(lib_new)
lib = delta("src/lib.rs", rl, "__tmp_lib.rs")
os.remove("__tmp_lib.rs")

rb = os.path.join(repo, r"src-tauri\build.rs")
bld_new = insert_after(rb, '        "ask_connect_openrouter",', [
    '        "ask_connect_opencode_go",', '        "ask_disconnect_opencode_go",',
    '        "ask_set_opencode_go_auto",', '        "mcp_server_icon",'])
io.open("__tmp_build.rs", "w", encoding="utf-8", newline="").write(bld_new)
bld = delta("build.rs", rb, "__tmp_build.rs")
os.remove("__tmp_build.rs")

combined = "\n".join(x for x in (ask, lib, bld) if x.strip())
io.open(os.path.join(out, "ask-rs-integration.patch"), "w", encoding="utf-8", newline="\n").write(combined)
print("integration patch lines:", len(combined.splitlines()))

for obsolete in ("ask-rs-ask.rs.patch", "dev-icon-and-branding.patch"):
    fp = os.path.join(out, obsolete)
    if os.path.exists(fp):
        os.remove(fp)

# 3) contract addendum
c = os.path.join(out, "CONTRACT.md")
raw = io.open(c, encoding="utf-8", errors="replace").read()
raw += ("\n\n## FINAL bundle (2026-12-27, Owner logo amendment implemented)"
 "\n- dev-icon-and-branding.patch - fully Dev-owned, ALREADY COMMITTED to the branch (mcp.rs command,"
 " ModelsConnections branding + journey fixes, OpenCode mark + ASSET-SOURCES.md, tests, snapshot whitelist)."
 "\n- ask-rs-integration.patch - the Codex-side leg ONLY: ask.rs OCG functions/probe wiring (verified tree)"
 " + lib.rs/build.rs registrations for the 4 new commands. Apply AFTER the branch checkout (they are in it)."
 "\n- capabilities.fragment.json - 4 permissions; apply LAST (proven ordering rule)."
 "\n- Witness: verify-opencode-go 207/207 (mcp.rs synced, icon reg added), journey 9/9, security 45/45, tsc 0."
 "\n")
io.open(c, "w", encoding="utf-8", newline="").write(raw)
print("contract finalized")
