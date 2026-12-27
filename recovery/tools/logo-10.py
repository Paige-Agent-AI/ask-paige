import io, subprocess, os, re

repo = r"C:\Users\tonig\paige\work\desktop-recovery"
ver = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri"
out = os.path.join(repo, r"recovery\OCG-HANDBACK")

# 1) revert premature lib/build/capabilities wiring (keep snapshot whitelist + mcp.rs)
subprocess.run(["git", "checkout", "--", r"src-tauri\src\lib.rs", r"src-tauri\build.rs",
                r"src-tauri\capabilities\default.json"], cwd=repo, capture_output=True)
print("registrations reverted to HEAD (belong to handback series)")

# 2) build the HANDBACK-B registration+ask patch with python difflib (git --no-index path noise avoided):
#    one patch containing: ask.rs delta (verify), lib.rs delta (HEAD + 4 registrations),
#    build.rs delta (HEAD + 4 manifest entries); capabilities via the fragment file.
import difflib

def delta(rel):
    old = io.open(os.path.join(repo, "src-tauri", rel.replace("/", os.sep)), encoding="utf-8", newline="").read()
    new = io.open(os.path.join(ver, rel.replace("/", os.sep)), encoding="utf-8", newline="").read()
    a = [l.rstrip("\r") for l in old.split("\n")]
    b = [l.rstrip("\r") for l in new.split("\n")]
    return "\n".join(difflib.unified_diff(a, b, fromfile="a/src-tauri/" + rel, tofile="b/src-tauri/" + rel, lineterm="")) + "\n"

# ask.rs from verify (has full OCG ask-side)
ask = delta("src/ask.rs")

# lib/build/capabilities: HEAD + 4 new registrations (icon + OCG x3)
def add_after(path, anchor, inserts):
    raw = io.open(path, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    for a_line, lines in inserts:
        i = raw.find(a_line)
        assert i >= 0, a_line
        eol = raw.find("\n", i) + 1
        block = nl.join(lines) + nl
        raw = raw[:eol] + block + raw[eol:]
    io.open(path + ".new", "w", encoding="utf-8", newline="").write(raw)

lp = os.path.join(repo, r"src-tauri\src\lib.rs")
add_after(lp, "            ask::ask_connect_openrouter,",
          [(None, ["            ask::ask_connect_opencode_go,", "            ask::ask_disconnect_opencode_go,",
                   "            ask::ask_set_opencode_go_auto,", "            mcp::mcp_server_icon,"])][0])
newlib = io.open(lp + ".new", encoding="utf-8", newline="").read()
olddict = io.open(lp, encoding="utf-8", newline="").read()
libd = "\n".join(difflib.unified_diff([l.rstrip("\r") for l in olddict.split("\n")],
               [l.rstrip("\r") for l in newlib.split("\n")],
               fromfile="a/src-tauri/src/lib.rs", tofile="b/src-tauri/src/lib.rs", lineterm="")) + "\n"

bp = os.path.join(repo, r"src-tauri\build.rs")
add_after(bp, '        "ask_connect_openrouter",',
          [(None, ['        "ask_connect_opencode_go",', '        "ask_disconnect_opencode_go",',
                   '        "ask_set_opencode_go_auto",', '        "mcp_server_icon",'])][0])
newb = io.open(bp + ".new", encoding="utf-8", newline="").read()
oldb = io.open(bp, encoding="utf-8", newline="").read()
buildd = "\n".join(difflib.unified_diff([l.rstrip("\r") for l in oldb.split("\n")],
                [l.rstrip("\r") for l in newb.split("\n")],
                fromfile="a/src-tauri/build.rs", tofile="b/src-tauri/build.rs", lineterm="")) + "\n"

for f in (lp + ".new", bp + ".new"):
    os.remove(f)

combined = ask + libd + buildd
io.open(os.path.join(out, "ask-rs-ask.rs.patch"), "w", encoding="utf-8", newline="\n").write(combined)
print("handback patch (ask+lib+build) lines:", len(combined.splitlines()))

# capabilities fragment refreshed (full set)
frag = ('[\n  "allow-ask-connect-opencode-go",\n  "allow-ask-disconnect-opencode-go",\n'
        '  "allow-ask-set-opencode-go-auto",\n  "allow-mcp-server-icon"\n]\n')
io.open(os.path.join(out, "capabilities.fragment.json"), "w", encoding="utf-8", newline="\n").write(frag)
print("fragment complete")
