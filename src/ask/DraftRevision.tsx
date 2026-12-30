import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../components/Button";
import type { ReviewHandle, ReviewCopy } from "./useReviewDraft";
import "./DraftRevision.css";

type Source = { id: string; body: string; format: string };
type Props = {
  source: Source;
  recovery?: ReviewHandle;
  restored?: ReviewCopy;
  disabled: boolean;
  onEditing: (sourceId: string | null) => void;
  onCreate: (source: Source, body: string, keep: boolean) => Promise<boolean>;
};

// Mounted only for a single native Workbench selection. The parent owns the
// source and immutable versions. Only an explicit choice retains the original and copy on this device.
export function DraftRevision({source, disabled, onEditing, onCreate, recovery, restored}: Props) {
  const [body, setBody] = useState<string | null>(null);
  const [keep,setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const returning = useRef(false);
  const generation = useRef(0);
  const id = useId();
  useLayoutEffect(() => {
    generation.current++;
    setKeep(false);
    setBody(null);
    setBusy(false);
    return () => { generation.current++; };
  }, [source.id,source.body]);
  useLayoutEffect(()=>{
    if (restored && !restored.completed && restored.sourceId===source.id && restored.original===source.body) {
      setKeep(true);
      setBody(restored.body);
    }
  },[restored,source.id,source.body]);
  const editing = body !== null;
  useLayoutEffect(() => {
    onEditing(editing ? source.id : null);
    return () => onEditing(null);
  }, [editing, onEditing, source.id]);
  useLayoutEffect(() => {
    if (editing) input.current?.focus();
    else if (returning.current) { document.getElementById(id)?.focus(); returning.current=false; }
  }, [editing,id]);
  if (source.format !== "text" && source.format !== "markdown") return null;
  if (body===null) return <Button id={id} size="sm" type="button" disabled={disabled}
    onClick={()=>setBody(source.body)}>Edit a copy</Button>;
  const changed = body !== source.body && body !== source.body.replace(/\r\n?/g,"\n");
  const checkpoint=(value:string)=>recovery?.run("save",{sourceId:source.id,original:source.body,body:value,completed:false});
  const current=recovery?.snapshot?.draft;
  const occupied = recovery?.snapshot?.retained != null;
  const hasBom = "original" in source && source.original instanceof Blob &&
    source.original.size !== new TextEncoder().encode(source.body).length;
  const canAdd = !disabled && !busy && changed && !!body.trim();
  return <div className="paige-draft-edit" role="group" aria-labelledby={id}>
    <label id={id} htmlFor={id+"-body"}>Edit a copy</label>
    <textarea id={id+"-body"} ref={input} value={body} readOnly={busy || disabled}
      onChange={e=>{
        const value=e.currentTarget.value;
        setBody(value);
        if(keep) void checkpoint(value);
      }} aria-describedby={id+"-help"} />
    <p className="draft-review-help" id={id+"-help"}>{keep ? "Draft recovery is on for this conversation. The original stays unchanged." :
      hasBom ? "This file has a byte order mark. Download a UTF-8 copy without it to enable recovery." :
      recovery?.snapshot && !occupied ? "Save the original and your edits on this device to resume later." :
      "Temporary copy. Add a version and download it before leaving."}</p>
    {keep && <span className="draft-review-status" role="status">{recovery?.pending ? "Saving…" :
      recovery?.failed || current?.completed || current?.body!==body ? "Latest edits haven’t been saved. Keep this copy open." : "All edits saved"}</span>}
    <div className="draft-review-actions">
      {recovery?.failed &&
        <Button type="button" size="sm" disabled={busy || recovery.pending} onClick={()=>{recovery.release();setKeep(false);}}>Continue as temporary copy</Button>}
      {!hasBom && recovery?.snapshot && ((!keep && !occupied) || (keep && recovery.failed)) &&
        <Button type="button" size="sm" disabled={busy||disabled||recovery.pending} onClick={async()=>{
          const token=generation.current;
          setBusy(true);
          try {
            const saved=await checkpoint(body);
            if(saved && token===generation.current) setKeep(true);
          } finally { if (token===generation.current) setBusy(false); }
        }}>{keep?"Retry save":"Keep draft"}</Button>}
      <Button type="button" size="sm" variant="primary" disabled={!canAdd} onClick={async ()=>{
        if (!canAdd) return;
        const token=generation.current;
        setBusy(true);
        try {
          const added=await onCreate(source,body,keep);
          if (token===generation.current && added) {recovery?.release();setKeep(false);setBody(null);}
        } finally { if (token===generation.current) setBusy(false); }
      }}>{busy?"Adding…":"Add version"}</Button>
      <Button type="button" variant="ghost" size="sm" disabled={busy || (keep && (recovery?.pending || recovery?.failed || current?.completed))} onClick={async()=>{
        if (keep) {
          const token=generation.current;
          setBusy(true);
          const cleared=await recovery?.run("forget",undefined,recovery.snapshot?.revision);
          if(token!==generation.current) return;
          setBusy(false);
          if (!cleared) return;
          setKeep(false);
        }
        recovery?.release();
        returning.current=true;
        setBody(null);
      }}>{keep?"Discard saved draft":"Discard edits"}</Button>
    </div>
  </div>;
}
