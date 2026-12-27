import io, os, shutil

# 1) repo secrets.rs: Default init line for the new key field
p = r"src\secrets.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
old = "            openrouter_key_protected: None," + nl + "            omniroute_key_protected: None,"
assert raw.count(old) == 1
raw = raw.replace(old, old + nl + "            opencode_go_key_protected: None,", 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("repo secrets.rs default fixed")

# 2) verify tree: same fix
v = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri\src\secrets.rs"
raw = io.open(v, encoding="utf-8", newline="").read()
if "opencode_go_key_protected: None," not in raw:
    raw = raw.replace(old, old + nl + "            opencode_go_key_protected: None,", 1)
    io.open(v, "w", encoding="utf-8", newline="").write(raw)
    print("verify secrets.rs default fixed")

# 3) verify tree: docs/UI-DESIGN.md + src/skills.json for include_str!/load paths
root = r"C:\Users\tonig\paige\work\desktop-recovery"
dst = r"C:\Users\tonig\paige\work\verify-opencode-go"
os.makedirs(os.path.join(dst, "docs"), exist_ok=True)
shutil.copy(os.path.join(root, "docs", "UI-DESIGN.md"), os.path.join(dst, "docs", "UI-DESIGN.md"))
src_skills = os.path.join(root, "src", "skills.json")
if os.path.exists(src_skills):
    shutil.copy(src_skills, os.path.join(dst, "src", "skills.json"))
print("verify tree docs staged")

# 4) verify tree: re-copy repo ask/gateway? No - verify has its own patched ask.rs.
#    But gateway.rs/secrets.rs changed in repo after copy: re-copy gateway.rs ONLY
#    (ask.rs in verify is patched; secrets patched above in place).
shutil.copy(os.path.join(root, r"src-tauri\src\gateway.rs"), os.path.join(dst, r"src-tauri\src\gateway.rs"))
print("gateway.rs synced")
