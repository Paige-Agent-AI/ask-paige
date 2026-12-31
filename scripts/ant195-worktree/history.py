"""Run the native checked history function in isolation with fictional turns."""
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
work = repo / "check70.local/ux90/approval"
if work.resolve() != work:
    raise RuntimeError("Unexpected scratch redirect")
work.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMP=str(work), TEMP=str(work), RUSTUP_AUTO_INSTALL="0",
           RUSTUP_NO_UPDATE_CHECK="1", CARGO_NET_OFFLINE="true")
src = repo / "src-tauri/src"
base = subprocess.check_output(
    ["git", "show", "cc21d71fdad2e6b3ed30713789052a197139da8d:src-tauri/src/ask.rs"],
    cwd=repo, env=env).decode("utf-8")

def run(name, source, passing):
    folder = Path(tempfile.mkdtemp(prefix=name+"-", dir=work))
    section = source[source.index("fn scoped_history("):source.index("fn stored_text_history(")]
    (folder/"native.rs").write_text(section, encoding="utf-8")
    (folder/"suite.rs").write_bytes(Path(__file__).with_name("history.rs").read_bytes())
    helper = src / "ask/binding_history.rs"
    (folder/"binding_history.rs").write_bytes(
        b"use crate::serde_json;\n" + helper.read_bytes() if helper.is_file() else b"")
    subprocess.run(["rustc", "--edition=2024", "--test", "suite.rs", "-o", "suite.exe"],
                   check=True, cwd=folder, env=env)
    result = subprocess.run([str(folder/"suite.exe")], cwd=folder, env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    print(name, result.stdout.decode("utf-8", errors="replace"), flush=True)
    if passing != (result.returncode == 0) or (not passing and
            b"same_model_never_replays_the_previous_project ... FAILED" not in result.stdout):
        raise RuntimeError(f"Unexpected result for {name}")

run("history-before", base, False)
current = (src/"ask.rs").read_text(encoding="utf-8")
if "mod binding_history;" not in current or current.count("chat.switched_project_boundary()") != 1:
    raise RuntimeError("Review the switched-history mutation point")
run("history-after", current, True)
run("history-broken", current.replace("chat.switched_project_boundary()", "None::<usize>"), False)
run("history-restored", current, True)
