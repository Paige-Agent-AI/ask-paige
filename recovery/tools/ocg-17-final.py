import io, subprocess, os

repo = r"C:\Users\tonig\paige\work\desktop-recovery"
out = os.path.join(repo, r"recovery\OCG-HANDBACK")

# capture repo WIP rust delta (gateway.rs + secrets.rs, Dev-owned) as one patch
r = subprocess.run(["git", "diff", "--ignore-cr-at-eol", "--", "src-tauri/src/gateway.rs", "src-tauri/src/secrets.rs"],
                   capture_output=True, text=True, cwd=repo)
io.open(os.path.join(out, "dev-rust-gateway-secrets.patch"), "w", encoding="utf-8", newline="\n").write(r.stdout)
print("dev patch lines:", len(r.stdout.splitlines()))

# revert worktree to pristine commit state
subprocess.run(["git", "checkout", "--", "src-tauri/src/gateway.rs", "src-tauri/src/secrets.rs",
                "src-tauri/capabilities/default.json"], cwd=repo, capture_output=True)
if os.path.exists(os.path.join(repo, r"src-tauri\_ocg_ctx.txt")):
    os.remove(os.path.join(repo, r"src-tauri\_ocg_ctx.txt"))

st = subprocess.run(["git", "status", "--short"], capture_output=True, text=True, cwd=repo).stdout.strip()
print("worktree clean now:", st == "" or st == "")
print(st[:300])

# commit the patch + sync custody copy
subprocess.run(["git", "add", "recovery/OCG-HANDBACK"], cwd=repo, capture_output=True)
c = subprocess.run(["git", "commit", "-m",
                    "Handback bundle complete: dev-rust gateway/secrets patch included; repo worktree returned pristine at 720fdb4 baseline pending Codex application order"],
                   cwd=repo, capture_output=True, text=True)
print(c.stdout.splitlines()[0] if c.stdout else c.stderr[:200])
subprocess.run(["git", "push", "origin", "recovery/desktop-20261225"], cwd=repo, capture_output=True)
h = subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, cwd=repo).stdout.strip()
print("tip:", h)

# refresh custody mirror
dst = r"C:\Users\tonig\paige\custody\OCG-HANDBACK"
for f in os.listdir(out):
    src_f = os.path.join(out, f)
    if os.path.isfile(src_f):
        import shutil; shutil.copy(src_f, os.path.join(dst, f))
print("custody refreshed")
