"""Exercise native decisions with fake Git, broker, picker and confirmation in an isolated scratch tree."""
from pathlib import Path
import os
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SCRATCH = ROOT / "check70.local/ux90/approval"
PIN = "cc21d71fdad2e6b3ed30713789052a197139da8d"
FILE = "src-tauri/src/project.rs"
if SCRATCH.resolve() != SCRATCH:
    raise RuntimeError("Unexpected scratch redirect")
SCRATCH.mkdir(parents=True,exist_ok=True)
env = dict(os.environ, TEMP=str(SCRATCH), TMP=str(SCRATCH), TMPDIR=str(SCRATCH),
           CARGO_NET_OFFLINE="true",RUSTUP_AUTO_INSTALL="0",RUSTUP_NO_UPDATE_CHECK="1")
def piece(source,start,stop):
    pos=source.index(start)
    return source[pos:source.index(stop,pos)]

def extracted(source):
    # Keep the actual Windows result logic, replacing only the modal API.
    start="fn check_dialog_path(" if "fn check_dialog_path(" in source else "fn confirm_project_access("
    dialog=piece(source,start, "pub(crate) fn register_open_folder(")
    result=dialog[dialog.index("    if button != ALLOW"):].strip()
    setup=dialog[:dialog.index("    use windows::")]
    body=piece(source,"        let _turn = crate::chats::ChatsStore::lock_turn()?;\n        let canonical = selected_project_path(&root)?;",
               '    }).await.map_err(|_| "Opening the project was interrupted.')
    # Exercise the command's actual row mapping without Tauri or Serde.
    # Native unit coverage separately asserts the flattened JSON and disk shape.
    listing = ""
    if "pub struct ProjectListEntry" in source:
        listing = (piece(source, "pub struct ProjectListEntry", "#[tauri::command]")
                   .replace("#[serde(flatten)]", "") +
                   piece(source, "pub fn project_list(", "#[tauri::command]")
                   .replace("tauri::State", "State"))
    return "\n".join([
        listing,
        # Before the correction the model called the UI core without a stop flag.
        "" if "fn provision_worktree_for_turn(" in source else """
        fn provision_worktree_for_turn(app:&AppHandle,owner:usize,root:&str,branch:&str,_:&AtomicBool)->Result<String,String>{
            provision_worktree_sync(app,owner,root,branch)
        }""",
        piece(source,"fn display_path(", "// -----"),
        piece(source,"fn validate_workflow_git_root(", "pub(crate) fn linked_worktree_identity("),
        piece(source,"fn sanitize_worktree_branch(", "/// Governed transition"),
        piece(source,"static WORKTREE_PROVISION:", "pub fn git_worktree_list("),
        piece(source,"fn register_project(", "#[tauri::command]"),
        piece(source,"pub(crate) fn register_open_folder(", "// Resolve and hold"),
        setup + """
    const ALLOW:i32=100;
    let (button,checked)=dialog_response(path)?;
    """ + result,
        """fn open_folder(app:AppHandle,root:String,remember_access:Option<bool>)->Result<broker::BrokerStatus,String>{
        let owner=0usize;
        """ + body + "}",
    ])

def run(stage,source,expected):
    folder=Path(tempfile.mkdtemp(prefix=stage+"-",dir=SCRATCH))
    (folder/"native.rs").write_text(extracted(source),encoding="utf-8")
    (folder/"suite.rs").write_bytes(Path(__file__).with_name("approval.rs").read_bytes())
    command=["rustc","--edition=2024","--test","suite.rs","-o","suite.exe"]
    if "pub struct ProjectListEntry" in source:
        command.extend(["--cfg","registry_projection"])
    elif stage != "before":
        raise RuntimeError("Missing project_list response projection")
    subprocess.run(command,cwd=folder,env=env,check=True)
    result=subprocess.run([str(folder/"suite.exe"),"--test-threads=1"],cwd=folder,env=env,
                          stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    log=SCRATCH/(stage+".log")
    if log.resolve()!=log:
        raise RuntimeError("Unexpected output redirect")
    log.write_bytes(result.stdout)
    print(stage,result.stdout.decode("utf-8",errors="replace").strip().splitlines()[-1],flush=True)
    if expected != (result.returncode==0):
        raise RuntimeError(f"Unexpected result. See {log}")
    return result.stdout

base=subprocess.check_output(["git","show",PIN+":"+FILE],cwd=ROOT,env=env).decode("utf-8")
negative=run("before",base,False)
if b"session_allow_keeps_worktree ... FAILED" not in negative:
    raise RuntimeError("Did not reproduce original approval bug")
if "--before-only" in sys.argv:
    sys.exit(0)
current=(ROOT/FILE).read_text(encoding="utf-8")
run("after",current,True)
marker="crate::broker::park_created_worktree(broker.inner(), &source, checked, target, hold, remember)?;"
section=piece(current,"pub(crate) fn provision_worktree_sync(", "pub fn git_worktree_list(")
if section.count(marker)!=1:
    raise RuntimeError("Recheck mutation point")
broken=current.replace(marker,marker.replace("hold, remember","hold, true"))
if b"session_allow_keeps_worktree ... FAILED" not in run("broken",broken,False):
    raise RuntimeError("Session-to-remember promotion went undetected")
activation=current.replace(marker,
    "crate::broker::activate_chat_binding(broker.inner(), checked, target, hold, Some(remember), false, || Ok(()))?;")
if b"model_creation_never_activates_destination ... FAILED" not in run("activation",activation,False):
    raise RuntimeError("Unconfirmed activation went undetected")
stale=current.replace("if cancel.load(std::sync::atomic::Ordering::Acquire)", "if false")
if b"cancellation_before_add_prevents_creation_and_access ... FAILED" not in run("cancel",stale,False):
    raise RuntimeError("Ignoring cancellation went undetected")
run("restored",current,True)
