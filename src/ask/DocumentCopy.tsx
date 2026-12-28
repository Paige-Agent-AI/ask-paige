import { useLayoutEffect, useRef, useState } from "react";
import { invoke } from "../adapter/core";
import { downloadBlob } from "../browserDownload";
export function DocumentCopy({chatId,turnId,text,disabled,onOpen}:{
  chatId:string; turnId:string; text:string; disabled:boolean; onOpen?: (button: HTMLButtonElement) => void
}) {
  const [note,setNote] = useState("");
  const [busy,setBusy] = useState(false);
  const generation = useRef(0);
  const lock = useRef(false);
  useLayoutEffect(() => {
    setNote("");
    return () => {generation.current++};
  },[chatId,turnId,text]);
  async function download() {
    if (lock.current || disabled) return;
    const current = generation.current;
    lock.current=true;setBusy(true);setNote("Preparing a Word copy…");
    try {
      const bytes = new TextEncoder().encode(text);
      const answerSha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
        n=>n.toString(16).padStart(2,"0")).join("");
      if(generation.current!==current)return;
      const result = await invoke<ArrayBuffer>("workflow_read_word",{chatId,turnId,answerSha256});
      if(generation.current!==current)return;
      const zip = new Uint8Array(result);
      if(zip.length<4 || zip[0]!==80 || zip[1]!==75 || zip[2]!==3 || zip[3]!==4) throw Error();
      const heading = text.trimStart().split("\n",1)[0];
      const label = /^(?:#{1,6} |\*\*)/.test(heading)
        ? heading.replace(/[^\p{L}\p{N} _-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 58).trim()
        : "";
      const filename = "Ask-PAIGE-" + (label ? label + "-" : "") + answerSha256.slice(0,10) + ".docx";
      const saved = await downloadBlob(new Blob([result],{type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"}),
        filename, () => generation.current === current, JSON.stringify([chatId,turnId,answerSha256]));
      if (generation.current === current) setNote(saved);
    } catch {
      if(generation.current===current)setNote("Couldn’t prepare this copy. Reopen the conversation and try again.");
    } finally {
      lock.current=false;setBusy(false);
    }
  }
  return <div className="ask-answer-file">
    {onOpen && <><button className="ask-file-link" type="button" disabled={disabled} onClick={event => onOpen(event.currentTarget)}>Open document</button>{" · "}</>}
    <button className="ask-file-link" type="button" disabled={busy||disabled} onClick={download}>{busy ? "Downloading…" : "Download Word copy"}</button>
    <span className="ask-download-status" role="status">{note}</span>
  </div>;
}

