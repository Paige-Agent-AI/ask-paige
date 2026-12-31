// Synthetic inputs to the production predicates. Directory handles, registry,
// clock, and persistence are substitutes. No Tauri, Windows APIs or project IO.
use std::sync::atomic::{AtomicBool,Ordering};
#[derive(Clone, Default)]
struct Flight { id:String,tool:String,relative_path:Option<String>,edit:Option<()>,approved:bool,apply_started:bool,effect:Option<String> }
mod workbench_plan { pub type PlanState=Vec<String>; }
#[derive(Clone,Default)]
struct Checkpoint {
    turn_id:String,root:Option<String>,pending:Vec<String>,in_flight:Option<Flight>,
    verified_edits:Vec<()>,verified_effects:Vec<()>,blocked:Option<String>,specialist:Option<()>,
    workbench_plan:Option<workbench_plan::PlanState>,waiting_for_workspace:bool,engineering_state:Option<()>,restart_test:Option<()>,
}
mod fs { pub type File=u32; }
#[derive(Clone,Eq,PartialEq)]
struct FolderIdentity(u32);
impl FolderIdentity { fn read(f:&fs::File)->Result<Self,String>{Ok(Self(*f))} }
fn hold_project_directory(root:&Path)->Result<fs::File,String>{
    Ok(if root==Path::new("A"){1}else{2})
}
mod project_access {
    use super::*;
    pub fn lock_for_publication()->Result<(),String>{Ok(())}
    thread_local!{static DATA:std::cell::RefCell<HashMap<String,FolderIdentity>>=Default::default();}
    thread_local!{pub static FAIL_SAVE:std::cell::Cell<bool> = const{std::cell::Cell::new(false)};}
    thread_local!{pub static FAIL_REMOVE:std::cell::Cell<bool> = const{std::cell::Cell::new(false)};}
    pub fn load()->Result<HashMap<String,FolderIdentity>,String>{Ok(DATA.with(|d| d.borrow().clone()))}
    pub fn update(key:&str,id:Option<FolderIdentity>)->Result<(),String>{
        if id.is_some() && FAIL_SAVE.get() { return Err("disk".into()); }
        if id.is_none() && FAIL_REMOVE.get() { return Err("cleanup failed".into()); }
        DATA.with(|d|{let mut map=d.borrow_mut(); if let Some(v)=id{map.insert(key.into(),v);}else{map.remove(key);}});Ok(())
    }
    pub fn forget_replaced(key:&str,_:&FolderIdentity)->Result<(),String>{update(key,None)}
}
mod scope {
    use super::*;
    thread_local!{pub static ACCESS:std::cell::Cell<(bool,bool)> = const{std::cell::Cell::new((true,true))};}
    pub fn effective_access(_:&Path)->(bool,bool){ ACCESS.get() }
}
#[derive(PartialEq,Eq)]
enum ProposalStatus {Pending,Approved,Applying,Cancelled}
struct Proposal { status:ProposalStatus }
type BrokerStatus=();
fn status_of(_: &BrokerState){}
struct Grant {root:PathBuf,_directory:Option<fs::File>,remembered:Option<FolderIdentity>,read:bool,write:bool}
#[derive(Default)]
struct BrokerState {
    suppressed_projects:HashSet<String>,binding_generation:u64,grant:Option<Grant>,
    session_projects:HashMap<String,Grant>,proposals:HashMap<String,Proposal>,revoked:bool,
}
fn project_key(p:&Path)->String { p.to_str().unwrap().to_string() }
fn display_path(p:&Path)->String { project_key(p) }
type State=Mutex<BrokerState>;
fn fixture()->State {
    scope::ACCESS.set((true,true));
    project_access::FAIL_SAVE.set(false);
    project_access::FAIL_REMOVE.set(false);
    project_access::update(&project_key(&new_worktree()),None).unwrap();
    project_access::update("B",None).unwrap();
    let mut s=BrokerState::default();
    activate_root(&mut s,Grant{root:"A".into(),_directory:Some(1),remembered:None,read:true,write:true}).unwrap();
    Mutex::new(s)
}
fn to_b(s:&State)->ChatBinding { prepare_chat_binding(s,Path::new("B"),&2,false).unwrap() }
fn new_worktree()->PathBuf { Path::new("A").join(".paige-worktrees").join("feature") }
#[test]
fn provision_parks_worktree_until_a_separate_confirmed_switch() {
    for remember in [false,true] {
        let s=fixture();
        let root=new_worktree();
        let key=project_key(&root);
        let source=prepare_chat_binding(&s,Path::new("A"),&1,true).unwrap();
        let checked=prepare_chat_binding(&s,&root,&2,true).unwrap();
        park_created_worktree(&s,&source,checked,root.clone(),2,remember).unwrap();
        let current=prepare_chat_binding(&s,Path::new("A"),&1,true).unwrap();
        assert!(current.active() && current.generation != source.generation);
        assert_eq!(project_access::load().unwrap().contains_key(&key),remember);
        let parked=prepare_chat_binding(&s,&root,&2,true).unwrap();
        assert!(!parked.active() && !parked.needs_access());
        assert!(park_created_worktree(&s,&current,parked,root.clone(),2,true).is_err());
        assert_eq!(project_access::load().unwrap().contains_key(&key),remember);
        let parked=prepare_chat_binding(&s,&root,&2,true).unwrap();
        activate_chat_binding(&s,parked,root.clone(),2,None,false,||Ok(())).unwrap();
        assert!(prepare_chat_binding(&s,&root,&2,true).unwrap().active());
    }
}
#[test]
fn provisioning_requires_unchanged_writable_source_and_destination() {
    for i in 0..11 {
        let s=fixture();
        let root=if i==0 {PathBuf::from("B")} else {new_worktree()};
        let source=prepare_chat_binding(&s,Path::new("A"),&1,true).unwrap();
        let checked=prepare_chat_binding(&s,&root,&2,true).unwrap();
        {
            let mut state=s.lock().unwrap();
            match i {
                1=>state.grant.as_mut().unwrap().write=false,
                2=>state.grant.as_mut().unwrap()._directory=Some(3),
                3=>state.binding_generation+=1,
                4=>{state.suppressed_projects.insert(project_key(&root));},
                5=>scope::ACCESS.set((true,false)),
                6..=8=>{let status=match i{6=>ProposalStatus::Pending,7=>ProposalStatus::Approved,_=>ProposalStatus::Applying};
                    state.proposals.insert("p".into(),Proposal{status});},
                9=>project_access::FAIL_SAVE.set(true),
                _=>{}
            }
        }
        assert!(park_created_worktree(&s,&source,checked,root,if i==10{3}else{2},true).is_err(),"case {i}");
        let state=s.lock().unwrap();
        assert!(state.session_projects.is_empty() && project_access::load().unwrap().is_empty());
        assert_eq!(state.grant.as_ref().unwrap().root,Path::new("A"));
        if (6..=8).contains(&i) { assert!(state.proposals["p"].status!=ProposalStatus::Cancelled); }
    }
}
#[test]
fn ownership_a_b_a_without_cross_project_replay(){
    let mut c=sample();add(&mut c,"prior");
    c.bind_project("A".into()).unwrap(); add(&mut c,"at-a");let epoch=c.review_epoch();
    assert_eq!(c.switched_project_boundary(),None);
    assert!(!c.turn_bound_to_active_project("prior"));
    c.bind_project("B".into()).unwrap();add(&mut c,"at-b");
    assert!(!c.turn_bound_to_active_project("at-a"));
    assert!(c.turn_bound_to_active_project("at-b"));
    assert_ne!(epoch,c.review_epoch());
    c.bind_project("A".into()).unwrap();add(&mut c,"later");
    assert_eq!(c.switched_project_boundary(),Some(6));
    assert_eq!(epoch,c.review_epoch());
    assert!(c.turn_bound_to_active_project("at-a"));
    assert!(c.turn_bound_to_active_project("later"));
    for t in ["prior","at-b","","unknown"] { assert!(!c.turn_bound_to_active_project(t)); }
    assert!(!c.bound_at(2));assert!(!c.bound_at(5));assert!(c.bound_at(6));
    c.bind_project("A".into()).unwrap();assert!(c.bound_at(6));
    assert_eq!(c.project_connections,["A","B"]);
    c.project_intervals[1].start=0;
    assert!(!c.turn_bound_to_active_project("at-a"));
    assert_eq!(c.switched_project_boundary(),Some(c.messages.len()));
}
#[test]
fn disconnected_history_starts_after_the_last_project(){
    let mut c=sample(); c.bind_project("A".into()).unwrap();add(&mut c,"project");
    c.bind_project("B".into()).unwrap();c.project_roots.clear();c.no_project=true;c.project_bound_from=None;
    add(&mut c,"free");assert_eq!(c.switched_project_boundary(),Some(2));assert!(!c.bound_at(2));
    add(&mut c,"more");assert_eq!(c.switched_project_boundary(),Some(2));
    c.bind_project("A".into()).unwrap();assert_eq!(c.switched_project_boundary(),Some(6));
    assert!(!c.turn_bound_to_active_project("free"));
    c.project_bound_from=Some(0);assert_eq!(c.switched_project_boundary(),Some(6));
}
#[test]
fn legacy_review_epoch_does_not_authorize_ambiguous_turns(){
    let mut c=sample(); c.no_project=false; c.project_roots.push("A".into()); add(&mut c,"legacy");
    assert_eq!(c.review_epoch(),None);
    c.bind_project("B".into()).unwrap();assert_eq!(c.review_epoch(),Some(2));
    c.bind_project("A".into()).unwrap();assert_eq!(c.review_epoch(),None);
    assert!(!c.turn_bound_to_active_project("legacy"));
}
#[test]
fn parked_write_access_cannot_be_restored_by_a_read_only_request(){
    let s=fixture();
    activate_chat_binding(&s,to_b(&s),"B".into(),2,Some(false),false,||Ok(())).unwrap();
    let a=prepare_chat_binding(&s,Path::new("A"),&1,true).unwrap();
    activate_chat_binding(&s,a,"A".into(),1,None,true,||Ok(())).unwrap();
    assert!(prepare_chat_binding(&s,Path::new("A"),&1,true).is_err());
}
#[test]
fn changed_root_needs_matching_old_root_and_confirmation(){
    let mut c=sample();assert_eq!(expected_project(&c,None,"A"),Ok(false));
    assert!(expected_project(&c,Some("old"),"A").is_err());
    c.bind_project("A".into()).unwrap();
    assert_eq!(expected_project(&c,None,"A"),Ok(true));
    assert_eq!(expected_project(&c,Some("A"),"B"),Ok(false));
    for old in [None,Some("B"),Some("a")] { assert!(expected_project(&c,old,"B").is_err()); }
    assert!(confirm_target("chat",Some("A"),"B",false,|m,_| {
        assert!(m.contains("From: A")&&m.contains("To: B")&&m.contains("chat"));false
    }).is_err());
    assert!(confirm_target("chat",Some("A\n"),"B",false,|_,_|panic!()).is_err());
    c.archived=true;assert!(expected_project(&c,Some("A"),"B").is_err());
    c.archived=false;c.project_roots.push("B".into());assert!(expected_project(&c,Some("A"),"B").is_err());
}
#[test]
fn stale_or_queued_turn_never_inherits_another_grant(){
    let cancel=AtomicBool::new(false);
    let req=AttachCall{turn:"T",call:"C",write:false,cancel:&cancel};
    let mut clean=Checkpoint{turn_id:"T".into(),root:Some("A".into()),pending:vec!["C".into()],
        in_flight:Some(Flight{id:"C".into(),tool:"attach_project".into(),..Default::default()}),..Default::default()};
    assert!(matching_attach(&clean,req,Some("A")));
    clean.workbench_plan=Some(Default::default());
    assert!(matching_attach(&clean,req,Some("A")));
    assert!(!matching_attach(&clean,req,Some("B")));
    for i in 0..17 {
        let mut s=clean.clone();
        match i {
            0=>s.turn_id.clear(),1=>s.pending.push("another".into()),2=>s.in_flight=None,
            3=>s.in_flight.as_mut().unwrap().approved=true,4=>s.in_flight.as_mut().unwrap().tool="write_file".into(),
            5=>s.verified_edits.push(()),6=>s.verified_effects.push(()),7=>s.workbench_plan=Some(vec!["read".into()]),
            8=>s.in_flight.as_mut().unwrap().id="other".into(),9=>s.blocked=Some("paused".into()),
            10=>s.waiting_for_workspace=true,11=>s.engineering_state=Some(()),12=>s.restart_test=Some(()),
            13=>s.in_flight.as_mut().unwrap().apply_started=true,14=>s.in_flight.as_mut().unwrap().edit=Some(()),
            15=>s.in_flight.as_mut().unwrap().relative_path=Some("file.txt".into()),_=>s.specialist=Some(())
        }
        assert!(!matching_attach(&s,req,Some("A")),"case {i}");
    }
}
#[test]
fn session_only_rights_survive_without_new_memory_or_upgrade(){
    let s=fixture();
    activate_chat_binding(&s,to_b(&s),"B".into(),2,Some(false),true,||Ok(())).unwrap();
    assert!(prepare_chat_binding(&s,Path::new("B"),&2,true).is_err());
    let a=prepare_chat_binding(&s,Path::new("A"),&1,true).unwrap();
    assert!(!a.needs_access()&&!a.active());
    activate_chat_binding(&s,a,"A".into(),1,None,false,||Ok(())).unwrap();
    assert!(!to_b(&s).needs_access());
    assert!(prepare_chat_binding(&s,Path::new("B"),&2,true).is_err());
    assert!(project_access::load().unwrap().is_empty());
}
#[test]
fn remembered_identity_reused_only_while_unchanged(){
    let s=fixture();project_access::update("B",Some(FolderIdentity(2))).unwrap();
    let checked=to_b(&s);assert!(!checked.needs_access());
    project_access::update("B",None).unwrap();
    assert!(activate_chat_binding(&s,checked,"B".into(),2,None,false,||panic!()).is_err());
    project_access::update("B",Some(FolderIdentity(7))).unwrap();
    assert!(prepare_chat_binding(&s,Path::new("B"),&2,false).is_err());
    project_access::update("B",Some(FolderIdentity(2))).unwrap();
    activate_chat_binding(&s,to_b(&s),"B".into(),2,None,false,||Ok(())).unwrap();
    assert!(to_b(&s).active());
    assert!(s.lock().unwrap().grant.as_ref().unwrap().remembered.is_some());
}
#[test]
fn final_checks_precede_storage_and_activation(){
    for i in 0..9 {
        let s=fixture();let checked=to_b(&s);
        {
            let mut state=s.lock().unwrap();
            match i {
                0=>scope::ACCESS.set((false,false)),1=>scope::ACCESS.set((true,false)),
                2=>state.binding_generation+=1,3=>{state.suppressed_projects.insert("B".into());},
                4..=6=>{let status=match i{4=>ProposalStatus::Pending,5=>ProposalStatus::Approved,_=>ProposalStatus::Applying};
                    state.proposals.insert("p".into(),Proposal{status});},_=>{}
            }
        }
        assert!(activate_chat_binding(&s,checked,"B".into(),if i==7{3}else{2},if i==8{None}else{Some(false)},false,||panic!()).is_err());
        assert_eq!(s.lock().unwrap().grant.as_ref().unwrap().root,Path::new("A"));
    }
}
#[test]
fn cancellation_after_confirmation_leaves_no_new_authority(){
    let s=fixture(); let cancel=AtomicBool::new(false);
    let call=Some(AttachCall{turn:"T",call:"C",write:true,cancel:&cancel});
    assert!(check_attach_cancelled(call).is_ok());
    let checked=to_b(&s);
    cancel.store(true,Ordering::Release);
    assert_eq!(check_attach_cancelled(call),Err("cancelled".into()));
    assert!(activate_chat_binding(&s,checked,"B".into(),2,Some(true),false,
        ||check_attach_cancelled(call)).is_err());
    assert!(project_access::load().unwrap().is_empty());
    assert_eq!(s.lock().unwrap().grant.as_ref().unwrap().root,Path::new("A"));
}
#[test]
fn detach_persists_before_parking_only_the_matching_grant(){
    let s=fixture();
    let previous=preflight_chat_binding(&s).unwrap();
    assert!(park_chat_binding::<()>(&s,"A",None,||panic!()).is_err());
    assert!(park_chat_binding::<()>(&s,"A",previous.as_ref(),||Err("disk".into())).is_err());
    assert_eq!(preflight_chat_binding(&s).unwrap(),previous);
    assert_eq!(park_chat_binding(&s,"B",previous.as_ref(),||Ok(1)),Ok(1));
    assert_eq!(preflight_chat_binding(&s).unwrap(),previous);
    assert_eq!(park_chat_binding(&s,"A",previous.as_ref(),||Ok(2)),Ok(2));
    assert_eq!(preflight_chat_binding(&s).unwrap(),None);
    assert!(s.lock().unwrap().session_projects.contains_key("A"));
}
#[test]
fn failed_save_and_cleanup_require_explicit_access_review(){
    let s=fixture();
    project_access::FAIL_REMOVE.set(true);
    let error=activate_chat_binding(&s,to_b(&s),"B".into(),2,Some(true),false,
        ||Err("chat save failed".into())).unwrap_err();
    assert!(error.contains("may still be saved") && error.contains("Review access"));
    assert!(project_access::load().unwrap().contains_key("B"));
    assert!(prepare_chat_binding(&s,Path::new("B"),&2,false).is_err());
    assert!(prepare_chat_binding(&s,Path::new("A"),&1,true).unwrap().active());
    let mut state=s.lock().unwrap();
    assert!(state.suppressed_projects.contains("B"));
    assert!(state.session_projects.is_empty());
    assert!(activate_root(&mut state,Grant{root:"B".into(),_directory:Some(2),read:true,write:true,remembered:None}).is_err());
    assert!(confirmed_folder_memory(&mut state,Path::new("B"),&2,false).is_err());
    assert!(state.suppressed_projects.contains("B"));
    project_access::FAIL_REMOVE.set(false);
    assert!(confirmed_folder_memory(&mut state,Path::new("B"),&2,false).unwrap().is_none());
    assert!(state.suppressed_projects.is_empty() && project_access::load().unwrap().is_empty());
    drop(state);
    assert!(to_b(&s).needs_access());
}
#[test]
fn failed_persistence_keeps_old_target_and_no_new_memory(){
    let s=fixture();
    assert!(activate_chat_binding(&s,to_b(&s),"B".into(),2,Some(true),false,||Err("disk".into())).is_err());
    assert!(project_access::load().unwrap().is_empty());
    assert_eq!(s.lock().unwrap().grant.as_ref().unwrap().root,Path::new("A"));
}
