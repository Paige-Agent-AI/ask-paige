import io, subprocess, os

ver = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri"
repo = r"C:\Users\tonig\paige\work\desktop-recovery\src-tauri"
out = r"C:\Users\tonig\paige\custody\OCG-HANDBACK"

pairs = [(r"src\ask.rs", "ask-rs-ask.rs.patch"), (r"src\lib.rs", "lib.rs.patch"),
         ("build.rs", "build.rs.patch")]
for rel, name in pairs:
    a, b = os.path.join(repo, rel), os.path.join(ver, rel)
    r = subprocess.run(["git", "diff", "--no-index", "--ignore-cr-at-eol", "--", a, b],
                       capture_output=True, text=True)
    patch = r.stdout.replace(a.replace("\\", "/"), "a/src-tauri/" + rel.replace("\\", "/")) \
                   .replace(b.replace("\\", "/"), "b/src-tauri/" + rel.replace("\\", "/"))
    io.open(os.path.join(out, name), "w", encoding="utf-8", newline="\n").write(patch)
    n = len([l for l in patch.splitlines() if l.startswith("+") or l.startswith("-")])
    print(name, n, "changed lines")

# capabilities fragment (separate, applied AFTER the three patches)
frag = '''[
  "allow-ask-connect-opencode-go",
  "allow-ask-disconnect-opencode-go",
  "allow-ask-set-opencode-go-auto"
]
'''
io.open(os.path.join(out, "capabilities.fragment.json"), "w", encoding="utf-8", newline="\n").write(frag)
print("capabilities fragment written")
