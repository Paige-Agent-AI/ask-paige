import type { ExecutionEvent } from "../types/chats";

// The broker pages by UTF-8 byte offset. The native acceptance path also
// verifies the assembled digest and rechecks the live file before approval.
export function researchText(reads: Record<string, unknown>[], sha: string): string | null {
  const encoder = new TextEncoder();
  let end: number | undefined;
  let size: number | undefined;
  const pages: string[] = [];
  for (const read of reads) {
    if (read.sha256 !== sha || typeof read.content !== "string") return null;
    const bytes = encoder.encode(read.content).length;
    if (["offset_bytes", "total_bytes", "delivered_bytes", "next_offset_bytes", "complete"]
      .every(key => !(key in read))) {
      return end === undefined && (read.size === undefined || read.size === bytes) ? read.content : null;
    }
    const offset = read.offset_bytes;
    const total = read.total_bytes;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 ||
        typeof total !== "number" || !Number.isSafeInteger(total) || total < 0) return null;
    size ??= total;
    if (total !== size || bytes !== read.delivered_bytes || (!bytes && total > 0) ||
        offset + bytes !== (end ?? total) || read.complete !== (end === undefined) ||
        (end === undefined ? read.next_offset_bytes != null : read.next_offset_bytes !== end)) return null;
    pages.push(read.content);
    if (!offset) return pages.reverse().join("");
    end = offset;
  }
  return null;
}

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
