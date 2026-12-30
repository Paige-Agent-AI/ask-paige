use super::*;

const RECHECK: &str = "I couldn’t verify the saved document. Check the file and project access before continuing. I didn’t repeat the write.";

// The process can exit after persisting a successful write but before final_answer.
// Resolve the completed effect, not a proposal, assistant text or a shortened tool reply.
fn check(
    chat: &Chat,
    t: &Target,
    messages: &[Value],
    edits: &HashSet<(String, String)>,
    checksum: impl FnOnce(&str) -> Result<(String, String), String>,
) -> Result<String, String> {
    request_position(chat, t.turn).map_err(|_| RECHECK)?;
    let mut flows = chat.workflow_runs.iter().filter(|r| r.turn_id == t.turn);
    let flow = &flows.next().ok_or(RECHECK)?.request;
    if chat.id != t.chat
        || chat.archived
        || chat.team.is_some()
        || chat.project_roots[0] != t.root
        || t.root.is_empty()
        || t.model.is_empty()
        || t.gateway.is_empty()
        || flows.next().is_some()
        || !flow.word_report()
        || flow.workspace_root != t.root
        || flow.visual.is_some()
        || flow.file_scope.is_some()
        || edits.len() != 1
    {
        return Err(RECHECK.into());
    }
    let [.., assistant, reply] = messages else {
        return Err(RECHECK.into());
    };
    let [call] = assistant["tool_calls"]
        .as_array()
        .ok_or(RECHECK)?
        .as_slice()
    else {
        return Err(RECHECK.into());
    };
    let id = call["id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or(RECHECK)?;
    let tool = call["function"]["name"].as_str().ok_or(RECHECK)?;
    if assistant["role"] != "assistant"
        || reply["role"] != "tool"
        || reply["tool_call_id"] != id
        || !matches!(
            tool,
            word_report::CREATE | spreadsheet::CREATE | pdf_report::CREATE
        )
    {
        return Err(RECHECK.into());
    }

    let mut writer = None;
    let mut approval = None;
    let mut stages = ["awaiting_confirmation", "confirmed", "applying"].into_iter();
    let mut result = None;
    for e in chat
        .execution
        .iter()
        .filter(|e| e.turn_id.as_deref() == Some(t.turn))
    {
        if matches!(e.tool.as_str(), "turn_ended" | "final_answer")
            || (result.is_some()
                && matches!(e.kind.as_str(), "tool" | "tool_start" | "plan" | "approval"))
        {
            return Err(RECHECK.into());
        }
        let route = (e.gateway.as_str(), e.model.as_str());
        if matches!(e.tool.as_str(), "route_transition" | "route_fallback") && writer.is_some() {
            // This is history reconciliation only. It neither switches routes
            // nor sends a document or a prior model's context anywhere.
            let d: Value = serde_json::from_str(&e.details).map_err(|_| RECHECK)?;
            let prior = (
                d["previous_gateway"].as_str().ok_or(RECHECK)?,
                d["previous_model"].as_str().ok_or(RECHECK)?,
            );
            let recorded = if e.tool == "route_transition" {
                d["consent"] == "native-confirmed" && d["cost_basis"] == "zero-cost qualified route"
            } else {
                d["choice"] == "openrouter_free_for_saved_task" && e.gateway == "openrouter-direct"
            };
            if result.is_none()
                || writer != Some(prior)
                || e.kind != "model_turn"
                || e.actor != "human"
                || e.outcome != "selected"
                || !recorded
                || e.gateway.is_empty()
                || e.model.is_empty()
            {
                return Err(RECHECK.into());
            }
            writer = Some(route);
        } else if e.kind == "tool_start" {
            let info: Value = serde_json::from_str(&e.details).map_err(|_| RECHECK)?;
            if writer.is_some() {
                return Err(RECHECK.into());
            }
            if info["call_id"] == id {
                if e.tool != tool
                    || e.actor != "agent"
                    || e.gateway.is_empty()
                    || e.model.is_empty()
                    || e.outcome != "started"
                {
                    return Err(RECHECK.into());
                }
                writer = Some(route);
            }
        } else if writer.is_some() && e.kind == "approval" {
            let d: Value = serde_json::from_str(&e.details).map_err(|_| RECHECK)?;
            let proposal = d["proposal_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or(RECHECK)?;
            let path = d["path"].as_str().ok_or(RECHECK)?;
            let identity = (proposal.to_owned(), path.to_owned());
            let reviewing = approval.is_none() && e.outcome == "awaiting_review";
            let stage = if reviewing {
                Some("awaiting_review")
            } else {
                stages.next()
            };
            // Test confirmation is valid only for the isolated harness route.
            let harness = approval.is_none()
                && stage == Some("awaiting_confirmation")
                && e.outcome == "test_bypass"
                && e.gateway == "test-harness"
                && stages.next() == Some("confirmed");
            if (approval.is_none() && !reviewing && !harness)
                || e.tool != tool
                || writer != Some(route)
                || e.actor != "unknown"
                || d["call_id"] != id
                || (!harness && stage != Some(e.outcome.as_str()))
                || approval.as_ref().is_some_and(|a| a != &identity)
            {
                return Err(RECHECK.into());
            }
            approval = Some(identity);
        } else if e.kind == "tool"
            && matches!(e.outcome.as_str(), "target_verified" | "committed_verified")
        {
            if writer != Some(route) || e.actor != "agent" || e.tool != tool {
                return Err(RECHECK.into());
            }
            let details: Value = serde_json::from_str(&e.details).map_err(|_| RECHECK)?;
            if (e.outcome == "committed_verified" || details.get("proposal_id").is_some())
                && details["proposal_id"].as_str()
                    != Some(approval.as_ref().ok_or(RECHECK)?.0.as_str())
            {
                return Err(RECHECK.into());
            }
            // Reuse the Outputs parser only for this settled tool result. The turn
            // remains unfinished. No row is published and no decision is recorded.
            result = Some(candidate(chat, e, t.turn, true).ok_or(RECHECK)?);
        } else if writer.is_some() && matches!(e.kind.as_str(), "tool" | "plan") {
            return Err(RECHECK.into());
        }
    }
    if writer != Some((t.gateway, t.model)) {
        return Err(RECHECK.into());
    }
    let row = result.ok_or(RECHECK)?;
    if stages.next().is_some()
        || approval.ok_or(RECHECK)?.1 != row.path
        || row.decision == Decision::Discarded
        || !edits.contains(&(row.path.to_lowercase(), row.sha256.clone()))
    {
        return Err(RECHECK.into());
    }
    let rel = relative(t.root, &row.path).ok_or(RECHECK)?;
    let (path, hash) = checksum(rel).map_err(|_| RECHECK)?;
    if path != row.path || hash != row.sha256 {
        return Err(RECHECK.into());
    }
    Ok(row.tool)
}
#[cfg(test)]
mod tests {
    use super::*;

    const TURN: &str = "now";

    fn event(kind: &str, tool: &str, outcome: &str, details: Value) -> ExecutionEvent {
        serde_json::from_value(
            json!({"timestamp":77,"turn_id":TURN,"kind":kind,"tool":tool,
            "actor":"agent","gateway":"test-harness","model":"fixture","outcome":outcome,
            "summary":"","details":details.to_string()}),
        )
        .unwrap()
    }

    fn fixture(
        tool: &str,
        ext: &str,
        outcome: &str,
    ) -> (Chat, Vec<Value>, HashSet<(String, String)>, String) {
        let (mut chat, root, _) = super::super::tests::example();
        let path = Path::new(&root)
            .join(format!("Offer.{ext}"))
            .display()
            .to_string();
        let hash = "a".repeat(64);
        chat.execution.push(event(
            "tool_start",
            tool,
            "started",
            json!({"call_id":"issue"}),
        ));
        for stage in [
            "awaiting_review",
            "awaiting_confirmation",
            "confirmed",
            "applying",
        ] {
            let mut approval = event(
                "approval",
                tool,
                stage,
                json!({"call_id":"issue","proposal_id":"one","path":path}),
            );
            approval.actor = "unknown".into();
            chat.execution.push(approval);
        }
        let mut details =
            json!({"readback_verified":true,"outcome":outcome,"path":path,"after_sha256":hash});
        if outcome == "committed_verified" {
            details["proposal_id"] = json!("one");
        }
        match tool {
            word_report::CREATE => details["report"] = json!({"blocks":[],"sources":[]}),
            spreadsheet::CREATE => details["workbook"] = json!({"sheets":[]}),
            _ => details["pdf"] = json!({"pages":1,"lines":1,"headings":0}),
        }
        chat.execution.push(event("tool", tool, outcome, details));
        let messages = vec![
            json!({"role":"assistant","tool_calls":[{"id":"issue","type":"function",
                "function":{"name":tool,"arguments":"{}"}}]}),
            json!({"role":"tool","tool_call_id":"issue","content":"shortened for model"}),
        ];
        (
            chat,
            messages,
            HashSet::from([(path.to_lowercase(), hash)]),
            path,
        )
    }

    #[test]
    fn retains_original_write_across_recorded_route_change_only() {
        let (mut c, m, e, p) = fixture(pdf_report::CREATE, "pdf", "committed_verified");
        let root = c.project_roots[0].clone();
        let target = Target::new("chat", TURN, &root, "another", "qualified");
        let run = |c: &Chat| check(c, &target, &m, &e, |_| Ok((p.clone(), "a".repeat(64))));
        assert!(run(&c).is_err());
        let mut change = event(
            "model_turn",
            "route_transition",
            "selected",
            json!({"previous_gateway":"test-harness","previous_model":"fixture","consent":"native-confirmed","cost_basis":"zero-cost qualified route"}),
        );
        change.gateway = "another".into();
        change.model = "qualified".into();
        change.actor = "human".into();
        c.execution.push(change.clone());
        assert_eq!(run(&c).unwrap(), pdf_report::CREATE);
        c.execution.last_mut().unwrap().actor = "agent".into();
        assert!(run(&c).is_err());
        change.details=json!({"previous_gateway":"test-harness","previous_model":"wrong","consent":"native-confirmed","cost_basis":"zero-cost qualified route"}).to_string();
        *c.execution.last_mut().unwrap() = change;
        assert!(run(&c).is_err());
    }

    #[test]
    fn contradictory_or_unrelated_approval_never_proves_a_write() {
        for status in [
            "declined",
            "cancelled_before_apply",
            "failed",
            "test_bypass",
            "applying",
            "different-proposal",
        ] {
            let (mut c, m, e, p) = fixture(word_report::CREATE, "docx", "committed_verified");
            let i = c.execution.len() - 3;
            if status == "different-proposal" {
                c.execution[i].details =
                    json!({"proposal_id":"other","call_id":"issue","path":p}).to_string();
            } else {
                c.execution[i].outcome = status.into();
            }
            assert!(probe(&c, &m, &e, &p).is_err(), "{status}");
        }
    }

    #[test]
    fn committed_result_must_match_the_reviewed_proposal() {
        let (mut c, m, e, p) = fixture(spreadsheet::CREATE, "xlsx", "committed_verified");
        let n = c.execution.len();
        let original = c.execution[n - 1].details.clone();
        for change in [json!("other"), Value::Null] {
            let mut d: Value = serde_json::from_str(&original).unwrap();
            d["proposal_id"] = change;
            c.execution[n - 1].details = d.to_string();
            assert!(probe(&c, &m, &e, &p).is_err());
        }
        c.execution[n - 1].details = original;
        c.execution.remove(n - 5);
        assert!(probe(&c, &m, &e, &p).is_err());
    }

    fn probe(
        c: &Chat,
        m: &[Value],
        edits: &HashSet<(String, String)>,
        path: &str,
    ) -> Result<String, String> {
        let t = Target::new("chat", TURN, &c.project_roots[0], "test-harness", "fixture");
        check(c, &t, m, edits, |_| Ok((path.to_owned(), "a".repeat(64))))
    }

    #[test]
    fn recover_format_from_saved_receipt_even_after_a_side_lookup() {
        for (tool, ext) in [
            (word_report::CREATE, "docx"),
            (spreadsheet::CREATE, "xlsx"),
            (pdf_report::CREATE, "pdf"),
        ] {
            for outcome in ["committed_verified", "target_verified"] {
                let (mut c, m, e, p) = fixture(tool, ext, outcome);
                let mut other = c.execution.last().unwrap().clone();
                other.turn_id = Some("other".into());
                c.execution.push(other);
                let t = Target::new("chat", TURN, &c.project_roots[0], "test-harness", "fixture");
                let got = check(&c, &t, &m, &e, |rel| {
                    assert_eq!(rel, format!("Offer.{ext}"));
                    Ok((p, "a".repeat(64)))
                })
                .unwrap();
                assert_eq!(got, tool);
            }
        }
    }

    #[test]
    fn interruption_never_claims_changed_missing_or_unreadable_output() {
        let (c, m, e, p) = fixture(spreadsheet::CREATE, "xlsx", "committed_verified");
        let t = Target::new("chat", TURN, &c.project_roots[0], "test-harness", "fixture");
        for result in [
            Err("private denied path".to_string()),
            Ok((p.clone(), "b".repeat(64))),
            Ok((format!("{p}.bak"), "a".repeat(64))),
            Err("file missing".to_string()),
        ] {
            assert_eq!(check(&c, &t, &m, &e, |_| result).unwrap_err(), RECHECK);
        }
    }

    #[test]
    fn never_guess_the_format_or_claim_an_ambiguous_write() {
        for case in 0..16 {
            let (mut c, mut m, mut e, p) = fixture(word_report::CREATE, "docx", "target_verified");
            match case {
                0 => {
                    c.execution.pop();
                }
                1 => c.execution.push(c.execution.last().unwrap().clone()),
                2 => c.execution.last_mut().unwrap().model = "other".into(),
                3 => c.execution.last_mut().unwrap().actor = "human".into(),
                4 => c.execution.last_mut().unwrap().outcome = "failed".into(),
                5 => c.execution.last_mut().unwrap().details = "{}".into(),
                6 => m[1]["tool_call_id"] = json!("other"),
                7 => m[0]["tool_calls"][0]["function"]["name"] = json!(pdf_report::CREATE),
                8 => c.recorded_turn_ids.push(TURN.into()),
                9 => {
                    e.insert(("other".into(), "b".repeat(64)));
                }
                10 => c.workflow_runs.clear(),
                11 => c.archived = true,
                12 => c
                    .execution
                    .push(event("workflow", "final_answer", "complete", json!({}))),
                13 => c
                    .execution
                    .push(event("tool", "write_file", "error", json!({}))),
                14 => c.execution.last_mut().unwrap().gateway = "other".into(),
                _ => {
                    e.clear();
                }
            }
            assert!(probe(&c, &m, &e, &p).is_err(), "case {case}");
        }
        let (c, m, e, p) = fixture(pdf_report::CREATE, "docx", "target_verified");
        assert!(probe(&c, &m, &e, &p).is_err());
    }
}

// BEGIN DEVICE
/// Called after ordinary checkpoint reconciliation, before reporting completion.
/// Read-only. Errors preserve the existing checkpoint and must not trigger a write retry.
pub(crate) fn recheck_saved_document(
    app: &AppHandle,
    chat_id: &str,
    saved: &crate::continuation::Checkpoint,
) -> Result<String, String> {
    if saved.in_flight.is_some() || !saved.pending.is_empty() || saved.blocked.is_some() {
        return Err(RECHECK.into());
    }
    let root = saved.root.as_deref().ok_or(RECHECK)?;
    let t = Target::new(
        chat_id,
        &saved.turn_id,
        root,
        &saved.model.gateway,
        &saved.model.id,
    );
    ChatsStore::read_outputs(chat_id, |chat| {
        check(chat, &t, &saved.messages, &saved.verified_edits, |path| {
            broker::workflow_file_checksum(app.state::<Mutex<BrokerState>>(), root, path, false)
        })
    })
}
