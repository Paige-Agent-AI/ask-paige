//! Project only the dialogue from verified, read-only Go turns in the current folder.

use super::{binding_history, go_connection_tag, local_greeting_pair, repeated_answer};
use crate::chats::{Chat, ExecutionEvent};
use crate::gateway::{GatewayId, ModelCandidate};
use serde_json::{Value, json};
use std::collections::HashMap;

pub(super) fn project(
    chat: &Chat,
    model: &ModelCandidate,
    root: &str,
    envelope: &str,
) -> Option<Vec<Value>> {
    if model.gateway != GatewayId::OpencodeGo.key()
        || !model.tools
        || model.id.is_empty()
        || envelope.is_empty()
        || root.is_empty()
        || chat.archived
        || chat.no_project
        || chat.resume.is_some()
        || chat.team.is_some()
        || !matches!(chat.project_roots.as_slice(), [actual] if actual == root)
    {
        return None;
    }

    // A return to a previously used folder starts a new interval. All earlier
    // project and project-free activity stays visible locally.
    let start = chat
        .switched_project_boundary()
        .or_else(|| (0..chat.messages.len()).find(|&index| chat.bound_at(index)))?;
    let (current, start) = binding_history::current(chat, start)?;
    if !current.workflow_runs.is_empty() {
        return None;
    }
    let mut events = HashMap::<&str, Vec<_>>::new();
    for event in &current.execution {
        events.entry(event.turn_id.as_deref()?).or_default().push(event);
    }

    let mut history = Vec::new();
    let mut messages = current.messages.as_slice();
    let mut index = start;
    while let Some(user) = messages.first() {
        let turn = user.turn_id.as_deref().filter(|turn| !turn.is_empty())?;
        if !chat.bound_at(index)
            || user.role != "user"
            || user.model.is_some()
            || user.gateway.is_some()
            || user.model_label.is_some()
            || !user.tool_events.is_empty()
            || current.recorded_turn_ids.iter().filter(|id| id.as_str() == turn).count() != 1
        {
            return None;
        }
        let log = events.remove(turn)?;
        if messages.get(1).is_none_or(|next| next.turn_id.as_deref() != Some(turn))
            && stopped_before_tools(&log, model, turn, envelope)
        {
            messages = &messages[1..];
            index += 1;
            continue;
        }
        let reply = messages.get(1)?;
        if reply.role != "assistant"
            || reply.turn_id.as_deref() != Some(turn)
            || !reply.tool_events.is_empty()
        {
            return None;
        }
        if !local_greeting_pair(user, reply, &log) {
            if reply.gateway.as_deref() != Some(model.gateway.as_str())
                || reply.model.as_deref() != Some(model.id.as_str())
                || !selected_on_connection(&log, model, turn, envelope)
                || !crate::continuation::read_exchange(&log, model, &[], root)
            {
                return None;
            }
            history.push(json!({"role": "user", "content": user.text}));
            history.push(json!({"role": "assistant", "content": repeated_answer(&reply.text).unwrap_or(&reply.text)}));
        }
        messages = &messages[2..];
        index += 2;
    }
    events.is_empty().then_some(history)
}

fn selected_on_connection(
    events: &[&ExecutionEvent],
    model: &ModelCandidate,
    turn: &str,
    envelope: &str,
) -> bool {
    let Some(first) = events.first() else { return false };
    first.kind == "model_turn"
        && first.tool == "select_model"
        && first.outcome == "selected"
        && first.actor == "agent"
        && events.iter().filter(|e| e.tool == "select_model").count() == 1
        && events.iter().all(|e| {
            e.turn_id.as_deref() == Some(turn) && e.gateway == model.gateway && e.model == model.id
        })
        && serde_json::from_str::<Value>(&first.details).is_ok_and(|details| {
            details["manual_pin_honored"] == true
                && details["go_connection"] == go_connection_tag(envelope, turn)
        })
}

fn stopped_before_tools(
    events: &[&ExecutionEvent],
    model: &ModelCandidate,
    turn: &str,
    envelope: &str,
) -> bool {
    let [_, middle @ .., last] = events else { return false };
    selected_on_connection(events, model, turn, envelope)
        && last.kind == "model_turn"
        && last.tool == "turn_ended"
        && last.outcome == "cancelled"
        && last.actor == "agent"
        && middle.iter().all(|e| {
            e.kind == "model_turn"
                && e.actor == "agent"
                && e.tool == "model_round"
                && matches!(e.outcome.as_str(), "error" | "cancelled")
                && serde_json::from_str::<Value>(&e.details).is_ok_and(|details| {
                    details.get("returned_tool_calls").is_none_or(|count| count.is_null() || count.as_u64() == Some(0))
                })
        })
}
