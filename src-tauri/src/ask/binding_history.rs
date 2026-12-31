use crate::chats::Chat;
use std::collections::HashSet;

pub(super) const CONNECTED: &str = "I connected the selected folder. Your next message will use it. I haven’t run further actions.";
pub(super) const CHECK_ACCESS: &str =
    "I changed the folder but couldn’t confirm its access. Review access before continuing.";

// First attachment and selecting the same project have no interval boundary.
// The host ends that turn directly, without a model answer. Omit the pair only
// for matching native receipts. Neither outcome supplies access to the caller.
pub(super) fn attachment_reply(
    events: &[&crate::chats::ExecutionEvent],
    root: &str,
    text: &str,
    gateway: &str,
    model: &str,
) -> Option<()> {
    let [.., start, end] = events else {
        return None;
    };
    if root.is_empty()
        || gateway.is_empty()
        || model.is_empty()
        || start.kind != "tool_start"
        || start.outcome != "started"
        || end.kind != "tool"
        || end.outcome != "ok"
        || end.summary != text
        || [start, end].iter().any(|e| {
            e.tool != "attach_project"
                || e.actor != "agent"
                || e.gateway != gateway
                || e.model != model
        })
    {
        return None;
    }
    let request: serde_json::Value = serde_json::from_str(&start.details).ok()?;
    let result: serde_json::Value = serde_json::from_str(&end.details).ok()?;
    let id = request["call_id"]
        .as_str()
        .filter(|s| !s.trim().is_empty())?;
    let expected = if result["access_verified"].as_bool()? {
        CONNECTED
    } else {
        CHECK_ACCESS
    };
    (result["call_id"].as_str()? == id && result["path"].as_str()? == root && text == expected)
        .then_some(())
}

// The saved transcript spans projects. Only its current contiguous segment
// can become model context, even on a return to a previously selected root.
// Keep absolute message offsets for bound_at and all original receipt checks.
pub(super) fn current(chat: &Chat, mut start: usize) -> Option<(Chat, usize)> {
    let (before, after) = chat.messages.split_at_checked(start)?;
    let prior: HashSet<_> = before.iter().filter_map(|m| m.turn_id.as_deref()).collect();

    // The native attach tool may switch folders between a user message and
    // its reply. That reply completes the old turn, never the next request.
    if let Some(reply) = after.first().filter(|m| m.role == "assistant") {
        let user = before.last()?;
        if user.role != "user" || user.turn_id.is_none() || user.turn_id != reply.turn_id {
            return None;
        }
        start += 1;
    }
    let mut active = HashSet::new();
    for message in &chat.messages[start..] {
        let id = message.turn_id.as_deref()?;
        if id.is_empty() || prior.contains(id) || (message.role == "user" && !active.insert(id)) {
            return None;
        }
    }
    // Do not turn unexplained evidence into a clean history by filtering it
    // away. Only receipts attributable to earlier messages may be discarded.
    let known = |id: &str| prior.contains(id) || active.contains(id);
    if chat
        .execution
        .iter()
        .any(|e| !e.turn_id.as_deref().is_some_and(known))
        || chat.recorded_turn_ids.iter().any(|id| !known(id))
        || chat.workflow_runs.iter().any(|run| !known(&run.turn_id))
    {
        return None;
    }
    let mut current = chat.clone();
    current.messages.drain(..start);
    current
        .execution
        .retain(|e| e.turn_id.as_deref().is_some_and(|id| active.contains(id)));
    current
        .recorded_turn_ids
        .retain(|id| active.contains(id.as_str()));
    current
        .workflow_runs
        .retain(|run| active.contains(run.turn_id.as_str()));
    Some((current, start))
}
