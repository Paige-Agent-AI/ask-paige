// Run at the root of a private receiving checkout. Rust std only, no application or grants.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
const out=path.resolve("check70.local/ux90/binding");
fs.mkdirSync(out,{recursive:true});
const read=name=>fs.readFileSync("src-tauri/src/"+name+".rs","utf8").replaceAll("\r\n","\n");
const chats=read("chats"),broker=read("broker");
const slice=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+1);if(i<0||j<0)throw Error(a+".."+b);return s.slice(i,j)};
const chatMethods=slice(chats,"    pub(crate) fn bound_at(","    fn check_workflow_project(");
const src=`#![allow(dead_code, unused_imports)]
use std::{sync::Mutex,collections::{HashMap,HashSet},path::{Path,PathBuf}};
struct Message { role:String, turn_id:Option<String> }
struct Chat {
    project_roots:Vec<String>, project_connections:Vec<String>,
    project_bound_from:Option<usize>, project_intervals:Vec<ProjectInterval>,
    messages:Vec<Message>, no_project:bool, archived:bool,
}
struct ProjectInterval { root:String, start:usize, end:usize, legacy:bool }
const PROJECT_CHANGED:&str="changed";
impl Chat { ${chatMethods} }
fn sample()->Chat {Chat{project_roots:vec![],project_connections:vec![],project_bound_from:None,
    project_intervals:vec![], messages:vec![],no_project:true,archived:false}}
fn add(c:&mut Chat,turn:&str) {
    for role in ["user","assistant"] {c.messages.push(Message{role:role.into(),turn_id:Some(turn.into())});}
}
#[test] fn switch_preserves_chat() {
    let mut c=sample(); add(&mut c,"prior");
    c.bind_project("A".into()).unwrap();add(&mut c,"one");
    c.bind_project("B".into()).unwrap();
    assert_eq!(c.project_roots,["B"]);assert_eq!(c.project_connections,["A","B"]);
    assert!(!c.bound_at(3)); assert_eq!(c.messages.len(),4);
}
${slice(chats,"fn confirm_project_binding(","fn check_chat_binding(")}
${slice(chats,"fn confirm_target(","#[tauri::command(async)]")}
${slice(broker,"fn can_switch(","/// The active session grant")}
${slice(broker,"fn idle_chat_binding(","#[derive(Clone, Copy, Eq, PartialEq)]\nenum BindingSource")}
${slice(broker,"#[derive(Clone, Copy, Eq, PartialEq)]\nenum BindingSource","pub(crate) fn activate_project_folder(")}
${fs.readFileSync("scripts/ant195-binding/fixture.rs","utf8")}
`;
const test=path.join(out,"binding.rs"),exe=path.join(out,"binding.exe");
fs.writeFileSync(test,src);
execFileSync("rustc",["+1.100.0","--test","--edition=2024",test,"-o",exe],{cwd:out,stdio:"inherit"});
execFileSync(exe,["--test-threads=1"],{cwd:out,stdio:"inherit"});
