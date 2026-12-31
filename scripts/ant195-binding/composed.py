"""Exercise the actual composed history functions offline. No customer profile or model."""
from pathlib import Path
import tempfile, subprocess, os
base=Path(__file__).resolve().parents[2]
work=base/'check70.local/ux90'
work.mkdir(exist_ok=True,parents=True)
if work.resolve()!=work: raise RuntimeError('redirected scratch')
fixtures=base/'scripts/ant195-worktree'
src=base/'src-tauri/src'
patch=Path(__file__).with_name("after-workspace-197.patch")
with tempfile.TemporaryDirectory(dir=work) as d:
    w=Path(d)
    ask=w/'src-tauri/src/ask.rs'
    ask.parent.mkdir(parents=True)
    ask.write_text((src/'ask.rs').read_text(encoding='utf8'),encoding='utf8',newline='\n')
    subprocess.run(['git','apply','--no-index',str(patch)],cwd=w,check=True,env=dict(os.environ,GIT_CEILING_DIRECTORIES=str(work)))
    source=ask.read_text(encoding='utf8')
    section=source[source.index('const OPERATOR_ENDED_TASK:'):source.index('fn stored_text_history(')]
    if section.count('closed_foreign_text_prefix(')!=2: raise RuntimeError('Missing model recovery')
    (w/'native.rs').write_text(section.replace('mod binding_history;', ''),encoding='utf8')
    (w/'binding_history.rs').write_text('use crate::serde_json;\n'+(src/'ask/binding_history.rs').read_text(encoding='utf8'),encoding='utf8')
    fixture=(fixtures/'history.rs').read_text(encoding='utf8').replace('struct Event {','struct Event {\n    timestamp:u64,').replace('enum GatewayId {','enum GatewayId {\n    Sovereign,').replace('        "go"', '        match self { Self::Sovereign=>"sovereign", Self::OpencodeGo=>"opencode-go" }')
    fixture+="""
type ChatMessage=Message;
fn failure_reply(summary:&str)->String { format!("Fixture failure: {summary}") }
#[test]
fn cancelled_after_switch_retains_current_verified_followup_only() {
    let mut c=chats::Chat::default();
    c.project_roots.push("B".into());
    pair(&mut c, "previous");
    c.boundary=Some(c.messages.len());
    c.messages.push(Message{role:"user".into(),text:"not for replay".into(),turn_id:Some("cancelled".into()),..Default::default()});
    c.recorded_turn_ids.push("cancelled".into());
    for (t,tool,outcome) in [(1,"select_model","selected"),(2,"turn_ended","cancelled")] {
        c.execution.push(Event{turn_id:Some("cancelled".into()),timestamp:t,gateway:"opencode-go".into(),model:"other".into(),
            kind:"model_turn".into(),actor:"agent".into(),tool:tool.into(),outcome:outcome.into(),..Default::default()});
    }
    pair(&mut c, "active");
    let h=scoped_history(&c,&model(),Some("B")).expect("verified cancellation with no effect");
    assert_eq!(h.len(),2);
    assert!(!format!("{h:?}").contains("not for replay"));
    c.execution.iter_mut().find(|e| e.tool=="turn_ended").unwrap().tool="write_file".into();
    assert!(scoped_history(&c,&model(),Some("B")).is_none());
}
"""
    (w/'suite.rs').write_text(fixture,encoding='utf8')
    subprocess.run(['rustc','--edition=2024','--test','suite.rs','-o','suite.exe'],cwd=w,check=True,env=dict(os.environ,TEMP=d,TMP=d,RUSTUP_AUTO_INSTALL="0"))
    subprocess.run([str(w/'suite.exe')],cwd=w,check=True)
