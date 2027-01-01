use super::*;
use serde_json::{json, Value};

fn event(turn:&str, route:&str, model:&str, tool:&str, outcome:&str, details:Value)->Value {
    let kind=match tool {
        "discover_projects" | "git_status" | "git_log" if outcome=="started"=>"tool_start",
        "discover_projects" | "git_status" | "git_log"=>"tool",
        _=>"model_turn",
    };
    json!({"timestamp":1,"turn_id":turn,"kind":kind,"tool":tool,"outcome":outcome,"actor":"agent",
        "gateway":route,"model":model,"summary":if tool=="final_answer" {"Answer"} else {"Fixture"},
        "details":if details.is_null(){String::new()}else{details.to_string()}})
}

fn fixture(switched:bool, model:&str)->Value {
    let mut chat=json!({"id":"chat","title":"Example","created_at":1,"updated_at":1,"archived":false,
        "project_roots":["B"],"project_bound_from":if switched{1}else{6},
        "recorded_turn_ids":["one","two"],"messages":[
            {"role":"user","text":"First question","turn_id":"one"},
            {"role":"assistant","text":"Answer","turn_id":"one","gateway":"sovereign","model":model},
            {"role":"user","text":"Second question","turn_id":"two"},
            {"role":"assistant","text":"Answer","turn_id":"two","gateway":"sovereign","model":model}
        ]});
    let mut log=vec![];
    for id in ["one","two"] {
        let foreign=!switched && id=="two";
        let (g,m)=if foreign{("openrouter-direct","openrouter/free")}else{("sovereign",model)};
        let e=|tool,outcome,d|event(id,g,m,tool,outcome,d);
        log.push(e("select_model","selected",json!({"manual_pin_honored":foreign})));
        if switched && id=="two" {
            for calls in [vec![("discover_projects","ok","a")],vec![("git_status","ok","b"),("git_log","ok","c"),("git_status","error","d")]] {
                log.push(e("model_round","tools_returned",json!({"returned_tool_calls":calls.len(),"finish_reason":"tool_calls"})));
                for (tool,result,call) in calls {
                    log.push(e(tool,"started",json!({"call_id":call})));
                    log.push(e(tool,result,json!({"active_project":"B","authorized_projects":[{"name":"PRIVATE_RAW"}]})));
                }
            }
        }
        log.push(e("model_round","answered",json!({"returned_tool_calls":0,"finish_reason":"stop"})));
        log.push(e("final_answer","complete",json!({})));
    }
    if switched {
        chat["project_intervals"]=json!([{"start":0,"end":1,"root":"A"}]);
    } else {
        chat["messages"][3]["gateway"]=json!("openrouter-direct");
        chat["messages"][3]["model"]=json!("openrouter/free");
        chat["recorded_turn_ids"].as_array_mut().unwrap().push(json!("three"));
        chat["messages"].as_array_mut().unwrap().push(json!({"turn_id":"three","role":"user","text":"PRIVATE_GO"}));
        chat["messages"].as_array_mut().unwrap().push(json!({"turn_id":"three","role":"assistant","text":failure_reply("Fixture")}));
        for (tool,status) in [("select_model","selected"),("model_round","error"),("turn_ended","failed")] {
            log.push(event("three","opencode-go","other",tool,status,Value::Null));
        }
    }
    chat["execution"]=json!(log);
    chat
}

fn project(switched:bool, change: impl FnOnce(&mut Value))->Option<Vec<Value>> {
    let id=SOVEREIGN_CHAT[0];
    let model=roster("sovereign",&[id],true).1.remove(0);
    let mut raw=fixture(switched,id);
    change(&mut raw);
    let chat:crate::chats::Chat=serde_json::from_slice(&serde_json::to_vec(&raw).unwrap()).unwrap();
    scoped_history(&chat,&model,Some("B"))
}

#[test]
fn switched_project_after_reload() {
    assert_eq!(project(true, |_|{}),Some(vec![json!({"role":"user","content":"Second question"}),
        json!({"role":"assistant","content":"Answer"})]));
}
#[test]
fn explicit_routes_return_to_auto() {
    assert_eq!(project(false, |_|{}),Some(vec![json!({"role":"user","content":"First question"}),
        json!({"role":"assistant","content":"Answer"})]));
}
#[test]
fn discovery_cannot_cross_roots_or_forge_evidence() {
    for (pos,field,value) in [(6,"details",json!("{\"active_project\":\"A\"}")),(6,"actor",json!("unknown")),
        (6,"model",json!("other")),(5,"details",json!("{}")),(4,"outcome",json!("answered")),
        (6,"tool",json!("write_file")),(8,"details",json!("{\"call_id\":\"a\"}"))] {
        assert!(project(true,|c|c["execution"][pos][field]=value).is_none());
    }
    assert!(project(true,|c|c["project_roots"][0]=json!("A")).is_none());
}
#[test]
fn manual_answer_requires_closed_matching_envelope() {
    for (pos,field,value) in [(3,"details",json!("{}")),(4,"model",json!("another")),
        (5,"actor",json!("unknown")),(4,"outcome",json!("tools_returned")),
        (5,"outcome",json!("pending")),(4,"details",json!("{\"returned_tool_calls\":1,\"finish_reason\":\"stop\"}"))]{
        assert!(project(false,|c|c["execution"][pos][field]=value).is_none());
    }
    assert!(project(false,|c|c["recorded_turn_ids"].as_array_mut().unwrap().push(json!("two"))).is_none());
    assert!(project(false,|c|c["messages"][3]["gateway"]=json!("sovereign")).is_none());
    assert!(project(false,|c|c["messages"][5]["text"]=json!("unverified")).is_none());
}

#[test]
fn manual_route_excludes_foreign_inputs_and_answers() {
    let mut raw = fixture(false, SOVEREIGN_CHAT[0]);
    let target = roster("openrouter-direct", &["openrouter/free"], true).1.remove(0);
    let context = |data:&Value| {
        let chat:crate::chats::Chat=serde_json::from_value(data.clone()).unwrap();
        manual_route_history(&chat,&target)
    };
    assert_eq!(context(&raw), vec![json!({"role":"user","content":"Second question"}),
        json!({"role":"assistant","content":"Answer"})]);
    raw["messages"][3]["model"]=json!("different");
    assert!(context(&raw).is_empty());
    raw["messages"][3]["model"]=json!("openrouter/free");
    raw["execution"][3]["gateway"]=json!("sovereign");
    assert!(context(&raw).is_empty());
}

#[test]
fn explicit_recovery_delivers_only_the_current_question() {
    let prompt=single_message_prompt("Why do rivers bend?");
    assert_eq!(prompt.len(),2);
    assert_eq!(prompt[0]["role"],"system");
    assert_eq!(prompt[1],json!({"role":"user","content":"Why do rivers bend?"}));
    assert!(!prompt[0]["content"].as_str().unwrap().contains("PRIVATE_RAW"));
}

#[test]
fn manual_history_requires_ordered_positive_proof() {
    let raw=fixture(false,SOVEREIGN_CHAT[0]);
    let target=roster("openrouter-direct",&["openrouter/free"],true).1.remove(0);
    let check=|data:Value| {
        let chat:crate::chats::Chat=serde_json::from_value(data).unwrap();
        assert!(manual_route_history(&chat,&target).is_empty());
    };
    for i in [3,4,5] {
        let mut copy=raw.clone();
        copy["execution"].as_array_mut().unwrap().remove(i);
        check(copy);
    }
    let mut changed=raw.clone();
    changed["messages"][3]["text"]=json!("Altered");
    check(changed);
    let mut conflict=raw.clone();
    let mut other=raw["execution"][5].clone();
    other["outcome"]=json!("failed");
    conflict["execution"].as_array_mut().unwrap().push(other);
    check(conflict);
    let mut reversed=raw.clone();
    reversed["execution"].as_array_mut().unwrap().swap(3,4);
    check(reversed);
}
