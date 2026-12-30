import { readDraftVersions, type DraftVersion } from "./draftVersions.ts";

// Add only a distinct UTF-8 document to the same in-memory version review.
// Source names are not used in download paths. readDraftVersions enforces
// type, digest, history limits and exact re-import identity.
export async function addLocalRevision(
  selected: {id:string; body:string; format:string},
  body:string, versions:readonly DraftVersion[],
) {
  const ext=selected.format==="markdown"?"md":selected.format==="text"?"txt":null;
  if (!ext || !body.trim() || body.includes("\0") || new TextDecoder().decode(new TextEncoder().encode(body))!==body)
    throw new Error("Use nonempty text or Markdown for a local revision.");
  if (body.replace(/\r\n?/g,"\n")===selected.body.replace(/\r\n?/g,"\n"))
    throw new Error("Change the draft before adding a version.");
  if (!selected.id.startsWith("reply:") && !versions.some(v=>
      v.id===selected.id && v.body===selected.body && v.format===selected.format))
    throw new Error("Reopen the original version before editing.");
  const name="Draft revision "+(versions.length+1)+"."+ext;
  const next=await readDraftVersions([new File([body],name)],versions);
  if (next.length!==versions.length+1) throw new Error("That exact version is already open.");
  return next;
}
