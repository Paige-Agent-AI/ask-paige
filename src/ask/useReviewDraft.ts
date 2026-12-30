import { useEffect, useMemo, useState } from "react";
import { hostAdapter } from "../adapter";
import { readDraftVersions, type DraftVersion } from "./draftVersions";

export type ReviewCopy = {
  sourceId: string;
  original: string;
  body: string;
  completed: boolean;
};
export type Snapshot = {revision:string; retained:boolean|null; draft:ReviewCopy|null};
type Action = { action:"read"|"status" } | { action:"save"; revision:string; draft:ReviewCopy }
  | { action:"forget"; revision:string };

// Only in-flight promises cross mounts. No cached drafts or account tokens.
const tails = new Map<string,Promise<void>>();

// Navigation waits for acknowledged edits. Store only the write barrier,
// never the plaintext, and release it when the writer leaves.
const barriers = new Map<string, {wait:Promise<boolean>; flush:()=>void; owner:object; done:boolean}>();
export function reviewWriteOpen(chat?:string|null) {
  const gate=chat && barriers.get(chat);
  if (!gate) return false;
  gate.flush();
  return true;
}
export async function finishReviewWrites(chat?:string|null) {
  while (chat) {
    const gate=barriers.get(chat);
    if (!gate) return true;
    gate.flush();
    const ok=await gate.wait;
    if(!ok && barriers.get(chat)===gate) return false;
  }
  return true;
}

export function useReviewDraft(chatId?:string) {
  const [display, setDisplay] = useState<{key:object; snapshot?:Snapshot; pending:boolean; failed:boolean}>();
  const queue = useMemo(()=>{
    let current:Snapshot|undefined;
    let scheduled=0;
    let live=false;
    let batch: {draft:ReviewCopy; wait:Promise<void>; flush:()=>void; promise?:Promise<Snapshot|undefined>}|undefined;
    const key = {};
    const publish=(failed:boolean)=>{
      if(live) setDisplay({key, snapshot:current, pending:scheduled>0, failed});
    };
    const run=(action:"read"|"save"|"forget"|"status", draft?:ReviewCopy, expected?:string)=>{
      if(!chatId || !hostAdapter.isNative) return Promise.resolve(undefined);
      // Bound type-ahead to one queued snapshot, in addition to a running write.
      const typing = action==="save" && draft && !draft.completed && !!current?.draft && !current.draft.completed;
      if (typing && batch?.promise) {
        batch.draft=draft!;
        return batch.promise;
      }
      if (!typing) batch?.flush();
      if (typing) {
        let flush!:()=>void;
        const wait=new Promise<void>(resolve=>{
          const timer=setTimeout(resolve,240);
          flush=()=>{clearTimeout(timer);resolve();};
        });
        batch={draft:draft!, wait, flush};
      }
      const scheduledBatch=typing?batch:undefined;
      scheduled++;
      publish(false);
      const perform=async()=>{
        let ok=false;
        try {
          if(scheduledBatch) {
            await scheduledBatch.wait;
            draft=scheduledBatch.draft;
            if (batch===scheduledBatch) batch=undefined;
          }
          if (expected && current?.revision!==expected) return;
          if(action!=="read" && action!=="status" && !current) return;
          const request:Action=action==="read"||action==="status"? {action} : action==="forget" ?
            {action, revision:current!.revision} : {action, revision:current!.revision,draft:draft!};
          const result=await hostAdapter.invoke<Snapshot>("chat_review_draft",{chatId, request});
          if (!result || !/^[a-f0-9]{64}$/.test(result.revision)) return;
          if (action==="save" && (!result.draft || result.draft.body!==draft!.body ||
              result.draft.original!==draft!.original || result.draft.sourceId!==draft!.sourceId || result.draft.completed!==draft!.completed)) return;
          if (action==="forget" && result.draft!==null) return;
          current=result;
          ok=true;
          return result;
        } catch {if (action==="read" || action==="status") current=undefined;return;}
        finally {scheduled--;publish(!ok);}
      };
      const promise=(tails.get(chatId)??Promise.resolve()).then(perform);
      if(scheduledBatch) scheduledBatch.promise=promise;
      const tail=promise.then(()=>{if(tails.get(chatId)===tail) tails.delete(chatId);});
      tails.set(chatId,tail);
      if(action==="save" || action==="forget") {
        const gate={wait:promise.then(result=>!!result),flush:()=>scheduledBatch?.flush(),owner:key,done:false};
        barriers.set(chatId,gate);
        void gate.wait.then(ok=>{
          gate.done=true;
          if ((ok || !live || action==="forget") && barriers.get(chatId)===gate) barriers.delete(chatId);
        });
      }
      return promise;
    };
    const release=()=>{
      const gate=chatId && barriers.get(chatId);
      if (gate && gate.owner===key && gate.done) barriers.delete(chatId!);
    };
    return {key, run, release, mount:()=>{
      live=true;
      void run("status");
      return ()=>{live=false; batch?.flush(); release();};
    }};
  },[chatId]);
  useEffect(queue.mount,[queue]);
  const visible=display?.key===queue.key ? display : undefined;
  return {run:queue.run, release:queue.release, snapshot:visible?.snapshot, pending:!!visible?.pending, failed:!!visible?.failed};
}
export type ReviewHandle = ReturnType<typeof useReviewDraft>;

// Rehydrate immutable documents through the same content checks used for
// imports. A selected reply must still exist in the saved conversation.
export async function restoreReview(copy:ReviewCopy, versions:readonly DraftVersion[],
  replies?:ReadonlyMap<string,{turnId:string;text:string}>) {
  if (versions.some(version=>version.format==="website"))
    throw new Error("Close the website review before reopening a saved document.");
  const reply=copy.sourceId.startsWith("reply:");
  const ext=copy.sourceId.startsWith("text:")?"txt":"md";
  if (reply && replies?.get(copy.sourceId.slice(6))?.text!==copy.original)
    throw new Error("Reopen the original reply first.");
  const inputs=reply?[]:[new File([copy.original],"Original."+ext)];
  const history=await readDraftVersions(inputs,versions);
  if (!reply && !history.some(v=>v.id===copy.sourceId && v.body===copy.original))
    throw new Error("The original could not be verified.");
  if (!copy.completed) return {history,id:copy.sourceId};
  const [revised]=await readDraftVersions([new File([copy.body],"Saved revision."+ext)],[]);
  const all=await readDraftVersions([new File([revised.original],revised.name)],history);
  return {history:all,id:revised.id};
}
