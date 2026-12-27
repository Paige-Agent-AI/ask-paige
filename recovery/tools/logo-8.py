import io, subprocess, os

repo = r"C:\Users\tonig\paige\work\desktop-recovery"
ver = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri"
out = os.path.join(repo, r"recovery\OCG-HANDBACK")

d = subprocess.run(["git", "diff", "--no-index", "--ignore-cr-at-eol", "--",
                    os.path.join(repo, r"src-tauri\src\ask.rs"), os.path.join(ver, r"src\ask.rs")],
                   capture_output=True, text=True, cwd=repo)
patch = d.stdout
sections = [s for s in patch.split("diff --git ") if s.strip()]
ask_only = next(("diff --git " + s for s in sections if "src-tauri/src/ask.rs" in s.splitlines()[0]), None)
assert ask_only, [s.splitlines()[0] for s in sections]
io.open(os.path.join(out, "ask-rs-ask.rs.patch"), "w", encoding="utf-8", newline="\n").write(ask_only)
print("ask patch lines:", len(ask_only.splitlines()))

frag_path = os.path.join(out, "capabilities.fragment.json")
frag = io.open(frag_path, encoding="utf-8").read()
if "allow-mcp-server-icon" not in frag:
    frag = frag.replace('  "allow-ask-set-opencode-go-auto"',
                        '  "allow-ask-set-opencode-go-auto",' + "\n" + '  "allow-mcp-server-icon"')
    io.open(frag_path, "w", encoding="utf-8", newline="\n").write(frag)
    print("fragment updated")

for f in ("lib.rs.patch", "build.rs.patch", "dev-rust-gateway-secrets.patch"):
    fp = os.path.join(out, f)
    if os.path.exists(fp):
        os.remove(fp)
        print("removed superseded", f)
