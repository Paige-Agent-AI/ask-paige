import type { ExecutionEvent } from "../types/chats";

// Only the artifact's own decision may affect its review controls. An approval
// for a file must never be treated as approval of the overall engineering task.
export function outputReview(events: ExecutionEvent[], turn: string, artifact: {path: string; sha: string} | null) {
  if (!artifact) return null;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.kind !== "approval" || event.turn_id !== turn) continue;
    if (event.tool === "workflow_acceptance" ? event.outcome !== "accepted" :
        event.tool !== "workflow_output_decision" || !["accepted","discarded"].includes(event.outcome)) continue;
    try {
      const receipt = JSON.parse(event.details);
      if (receipt?.path === artifact.path && receipt.sha256 === artifact.sha) return event.outcome;
    } catch { /* An incomplete receipt provides no evidence of approval. */ }
  }
  return null;
}
