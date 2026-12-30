import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../components/Button";
import "./DraftRevision.css";

type Source = { id: string; body: string; format: string };
type Props = {
  source: Source;
  disabled: boolean;
  onEditing: (sourceId: string | null) => void;
  onCreate: (source: Source, body: string) => Promise<boolean>;
};

// Mounted only for a single native Workbench selection. The parent owns the
// source and immutable versions. A local edit never sends or writes anything.
export function DraftRevision({source, disabled, onEditing, onCreate}: Props) {
  const [body, setBody] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const returning = useRef(false);
  const generation = useRef(0);
  const id = useId();
  useLayoutEffect(() => {
    generation.current++;
    setBody(null);
    setBusy(false);
    return () => { generation.current++; };
  }, [source.id,source.body]);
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
  const canAdd = !disabled && !busy && changed && !!body.trim();
  return <div className="paige-draft-edit" role="group" aria-labelledby={id}>
    <label id={id} htmlFor={id+"-body"}>Edit a copy</label>
    <textarea id={id+"-body"} ref={input} value={body} readOnly={busy}
      onChange={e=>setBody(e.currentTarget.value)} aria-describedby={id+"-help"} />
    <p className="draft-review-help" id={id+"-help"}>The original stays unchanged. Add this version before leaving, then download it to keep it after reload.</p>
    <div className="draft-review-actions">
      <Button type="button" size="sm" variant="primary" disabled={!canAdd} onClick={async ()=>{
        if (!canAdd) return;
        const token=generation.current;
        setBusy(true);
        try {
          const added=await onCreate(source,body);
          if (token===generation.current && added) setBody(null);
        } finally { if (token===generation.current) setBusy(false); }
      }}>{busy?"Adding…":"Add version"}</Button>
      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={()=>{
        returning.current=true;
        setBody(null);
      }}>Discard edits</Button>
    </div>
  </div>;
}
