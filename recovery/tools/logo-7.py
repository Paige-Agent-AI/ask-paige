import io, subprocess, os

repo = r"C:\Users\tonig\paige\work\desktop-recovery"
ver = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri"
out = os.path.join(repo, r"recovery\OCG-HANDBACK")

# combined = ALL currently uncommitted files (icon backend + registrations + frontend)
r = subprocess.run(["git", "diff", "--ignore-cr-at-eol"], capture_output=True, text=True, cwd=repo)
io.open(os.path.join(out, "dev-icon-and-branding.patch"), "w", encoding="utf-8", newline="\n").write(r.stdout)
print("icon/branding patch lines:", len(r.stdout.splitlines()))
if os.path.exists(os.path.join(out, "dev-rust-all-uncommitted.patch")):
    os.remove(os.path.join(out, "dev-rust-all-uncommitted.patch"))

# ask patch: regenerate fresh from verify (still pure OCG-in-ask.rs delta)
d = subprocess.run(["git", "diff", "--no-index", "--ignore-cr-at-eol", "--",
                    os.path.join(repo, r"src-tauri\src\ask.rs"), os.path.join(ver, r"src\ask.rs")],
                   capture_output=True, text=True, cwd=repo)
patch = d.stdout.replace(os.path.join(repo, r"src-tauri\src\ask.rs").replace("\\", "/"), "a/src-tauri/src/ask.rs") \
              .replace(os.path.join(ver, r"src\ask.rs").replace("\\", "/"), "b/src-tauri/src/ask.rs")
sections = [s for s in patch.split("diff --git ") if s.strip()]
ask_only = next(("diff --git " + s for s in sections if "src/ask.rs b/src-tauri/src/ask.rs" in s.splitlines()[0]), None)
assert ask_only, sections and sections[0].splitlines()[0] or "empty diff"
io.open(os.path.join(out, "ask-rs-ask.rs.patch"), "w", encoding="utf-8", newline="\n").write(ask_only)
print("ask patch lines:", len(ask_only.splitlines()))

# capabilities fragment gains the icon permission
frag_path = os.path.join(out, "capabilities.fragment.json")
frag = io.open(frag_path, encoding="utf-8").read()
if "allow-mcp-server-icon" not in frag:
    frag = frag.replace('  "allow-ask-set-opencode-go-auto"',
                        '  "allow-ask-set-opencode-go-auto",\n  "allow-mcp-server-icon"')
    io.open(frag_path, "w", encoding="utf-8", newline="\n").write(frag)
    print("fragment updated")
