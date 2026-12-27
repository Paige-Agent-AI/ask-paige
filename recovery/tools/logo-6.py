import io, subprocess, os, shutil

repo = r"C:\Users\tonig\paige\work\desktop-recovery"
ver = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri"
out = os.path.join(repo, r"recovery\OCG-HANDBACK")

# verify tree must carry the SAME icon backend so its patches stay applicable
# against repo HEAD + OCG: copy the four changed files into verify first.
for rel in (r"src\mcp.rs",):
    shutil.copy(os.path.join(repo, r"src-tauri", rel), os.path.join(ver, rel))
print("mcp.rs synced to verify")

# regenerate per-file patches repo(HEAD+worktree) -> fully-integrated target:
# simplest coherent scheme: ONE combined patch = git diff of ALL Dev-owned Rust
# files currently uncommitted (mcp/lib/build/capabilities/gateway/secrets)
r = subprocess.run(["git", "diff", "--ignore-cr-at-eol", "--",
                    "src-tauri/src/mcp.rs", "src-tauri/src/lib.rs", "src-tauri/build.rs",
                    "src-tauri/capabilities/default.json", "src-tauri/src/gateway.rs",
                    "src-tauri/src/secrets.rs"], capture_output=True, text=True, cwd=repo)
io.open(os.path.join(out, "dev-rust-all-uncommitted.patch"), "w", encoding="utf-8", newline="\n").write(r.stdout)
print("combined dev patch lines:", len(r.stdout.splitlines()))

# ask.rs patch from verify: REMOVE lib/build hunks (they belong to the combined patch)
d = subprocess.run(["git", "diff", "--no-index", "--ignore-cr-at-eol", "--",
                    os.path.join(repo, r"src-tauri\src\ask.rs"), os.path.join(ver, r"src\ask.rs")],
                   capture_output=True, text=True, cwd=repo)
patch = d.stdout.replace(os.path.join(repo, r"src-tauri\src\ask.rs").replace("\\", "/"), "a/src-tauri/src/ask.rs") \
              .replace(os.path.join(ver, r"src\ask.rs").replace("\\", "/"), "b/src-tauri/src/ask.rs")
# keep ONLY the ask.rs file section (first diff header through next 'diff --git' or EOF)
sections = patch.split("diff --git ")
ask_only = next(( "diff --git " + s for s in sections if "src/ask.rs b/src-tauri/src/ask.rs" in s.splitlines()[0]), None)
assert ask_only, "ask section not found"
io.open(os.path.join(out, "ask-rs-ask.rs.patch"), "w", encoding="utf-8", newline="\n").write(ask_only)
print("ask patch lines (ask.rs only):", len(ask_only.splitlines()))

# obsolete standalone fragments (superseded by combined patch)
for f in ("lib.rs.patch", "build.rs.patch", "dev-rust-gateway-secrets.patch", "mcp-icon-backend.patch"):
    fp = os.path.join(out, f)
    if os.path.exists(fp):
        os.remove(fp)
        print("removed superseded", f)
