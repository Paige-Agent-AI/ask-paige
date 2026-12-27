import io, subprocess, os

ver = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri"
repo = r"C:\Users\tonig\paige\work\desktop-recovery\src-tauri"
out = r"C:\Users\tonig\paige\custody\OCG-HANDBACK"
os.makedirs(out, exist_ok=True)

for rel in (r"src\ask.rs", r"src\lib.rs", "build.rs"):
    a = os.path.join(repo, rel)
    b = os.path.join(ver, rel)
    name = os.path.basename(rel)
    r = subprocess.run(
        ["git", "diff", "--no-index", "--ignore-cr-at-eol", "--", a, b],
        capture_output=True, text=True)
    patch = r.stdout.replace(a.replace("\\", "/"), "ask-paige/src-tauri/" + rel.replace("\\", "/"))
    patch = patch.replace(b.replace("\\", "/"), "PATCHED")
    with io.open(os.path.join(out, "ask-rs-" + name + ".patch" if name == "ask.rs" else name + ".patch"),
                 "w", encoding="utf-8", newline="\n") as f:
        f.write(patch)
    print(rel, "-> patch", len(patch.splitlines()), "lines")
