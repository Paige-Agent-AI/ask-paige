import { readTable } from "../ask/workbookScenario";
import { WorkbookScenario } from "../ask/ScenarioReview";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "../adapter/core";
import { Button } from "../components/Button";
import { FolderIcon } from "../components/Icons";
import "./WorkbenchOutputs.css";

interface Output {
  id: string;
  turn_id: string;
  path: string;
  sha256: string;
  bytes: number;
  timestamp: number;
  tool: string;
  preview: "image" | "text" | "markdown" | "html" | "none";
  decision: "pending" | "accepted" | "discarded";
  can_reveal: boolean;
  partial?: boolean;
}

const labels = { pending: "Pending", accepted: "Accepted", discarded: "Discarded" };

function fileName(output: Output) {
  return output.path.split(/[\\/]/).pop() || output.path;
}

function duplicateHints(outputs: Output[]) {
  const groups = new Map<string, Output[]>();
  for (const file of outputs) {
    const name = fileName(file).toLowerCase();
    const group = groups.get(name);
    if (group) group.push(file);
    else groups.set(name, [file]);
  }
  const hints = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const folders = group.map((file) => file.can_reveal ? file.path.split(/[\\/]/).slice(-2, -1)[0] || "" : "");
    const counts = new Map<string, number>();
    for (const folder of folders) {
      const key = folder.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    // Different turns can produce same-name images within the same second.
    const used = new Set<string>();
    group.forEach((file, index) => {
      const folder = folders[index];
      const date = !folder || counts.get(folder.toLowerCase()) !== 1 ? new Date(file.timestamp).toLocaleString() : "";
      const hint = [folder, date].filter(Boolean).join(" · ");
      hints.set(file.id, used.has(hint) ? `${hint} · File ${index + 1}` : hint);
      used.add(hint);
    });
  }
  return hints;
}

// Remount for each selection. A late read must never replace a different file's preview.
function OutputPreview({ chatId, output, children }: { chatId: string; output: Output; children: ReactNode }) {
  const table=output.tool==="create_excel_workbook" && output.preview==="text";
  const [book,setBook]=useState<ReturnType<typeof readTable>>();
  const [compare,setCompare]=useState(false);
  const [content, setContent] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (output.preview === "none") return;
    let disposed = false;
    const reader = new FileReader();
    reader.onload = () => {
      if (!disposed && typeof reader.result === "string") setContent(reader.result);
    };
    reader.onerror = () => { if (!disposed) setFailed(true); };
    invoke<ArrayBuffer>("workflow_read_output", { chatId, outputId: output.id, ...(table?{table:true}:{}) })
      .then((bytes) => {
        if (disposed) return;
        if (output.preview === "image") {
          reader.readAsDataURL(new Blob([bytes], { type: "image/png" }));
        } else {
          // Markdown and HTML stay inert, including links, scripts and external images.
          const raw=new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          if(table) {
            const verified=readTable(raw,output);
            setBook(verified);
            setContent(verified.readback);
          } else setContent(raw);
        }
      })
      .catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      if (reader.readyState === FileReader.LOADING) reader.abort();
    };
  }, [chatId, output]);

  if (output.preview === "none") return <><p>Preview unavailable for this file.</p>{children}</>;
  if (failed) return <p role="alert">Couldn’t preview this file. Refresh to check it again.</p>;
  if (content === undefined) return <p role="status">Loading preview…</p>;
  if (output.preview === "image") {
    return <><img src={content} alt={`Preview of ${fileName(output)}`} onError={() => setFailed(true)} />{children}</>;
  }
  return <>
    {(output.preview === "html" || output.preview === "markdown") &&
      <p className="outputs-source">{output.preview === "html" ? "HTML" : "Markdown"} source</p>}
    {book && <Button size="sm" type="button" aria-expanded={compare}
      onClick={()=>setCompare(!compare)}>{compare?"Close comparison · discard estimates":"Compare a scenario"}</Button>}
    {book && compare ? <>
      <p>Local preview · Leaving this output clears your estimates.</p>
      <WorkbookScenario data={book}/>
    </> : content
    ? <pre tabIndex={0} role="region" aria-label={`Preview of ${fileName(output)}`}>{content}</pre>
    : <p>This file is empty.</p>}{!compare && children}</>;
}

interface Options {
  target?: { turn: string; path: string; sha: string };
  previousId?: string;
  onSelectFile: (id: string) => void;
  onReset: () => void;
  onProject?: () => void;
  needsProject?: boolean;
  onDecision?: () => void;
}

export function WorkbenchOutputs({ chatId, ...options }: Options & { chatId: string | null }) {
  return chatId
    ? <OutputList key={chatId} chatId={chatId} {...options} />
    : <p className="ask-sidepanel-empty">Choose a conversation to review its outputs.</p>;
}

function OutputList({ chatId, target, previousId, onSelectFile, onReset, onProject, needsProject, onDecision }: Options & { chatId: string }) {
  const group = useId();
  const toolbar = useRef<HTMLDivElement>(null);
  const [outputs, setOutputs] = useState<Output[]>();
  const hints = useMemo(() => duplicateHints(outputs ?? []), [outputs]);
  const [selectedId, setSelectedId] = useState(previousId ?? "");
  const [missing, setMissing] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState<"accept" | "discard" | "reveal" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const selected = outputs?.find((item) => item.id === selectedId) ?? outputs?.[0];

  useEffect(() => {
    let disposed = false;
    invoke<Output[]>("workflow_outputs", { chatId })
      .then((files) => {
        if (disposed) return;
        const match = target && files.find(item => item.turn_id === target.turn && item.path === target.path && item.sha256 === target.sha);
        const wanted = selectedId || match?.id;
        if ((target && !wanted) || (wanted && !files.some(item => item.id === wanted))) {
          setOutputs([]);
          setMissing(true);
          setError("That version is no longer available. Choose a current file to continue.");
          return;
        }
        setOutputs(files);
        const id = wanted ?? files[0]?.id ?? "";
        setSelectedId(id);
        onSelectFile(id);
      })
      .catch(() => {
        if (disposed) return;
        setOutputs([]);
        setError("PAIGE couldn’t verify the files. Check project access or refresh to try again.");
      });
    return () => { disposed = true; };
  }, [chatId, revision, target]);

  function refresh(status = "") {
    setError("");
    setMissing(false);
    setMessage(status);
    setOutputs(undefined);
    setRevision((value) => value + 1);
  }

  async function act(action: "accept" | "discard" | "reveal") {
    if (!selected || busy) return;
    setBusy(action);
    setError("");
    setMessage("");
    const args = { chatId, outputId: selected.id };
    try {
      if (action === "reveal") {
        await invoke<void>("workflow_reveal_output", args);
        return;
      }
      const confirmed = await invoke<boolean>("workflow_decide_output", { ...args, decision: action });
      if (!confirmed) {
        setMessage("Decision cancelled.");
        return;
      }
    } catch {
      // A recheck may have failed. Don't leave a stale preview or decision controls active.
      setOutputs([]);
      toolbar.current?.querySelector("button")?.focus();
      setError(action === "reveal"
        ? "Couldn’t show this file in its folder. Refresh to check access."
        : "Couldn’t confirm the decision. Refresh to check the file and its status.");
      return;
    } finally {
      setBusy(null);
    }
    refresh(action === "accept" ? "Output accepted." : "Output discarded. The file was kept.");
    toolbar.current?.querySelector("button")?.focus();
    onDecision?.();
  }

  return (
    <section className="workbench-outputs" aria-label="Verified outputs">
      <div className="outputs-toolbar" ref={toolbar}>
        <span role="status">{!outputs ? "Checking outputs…" : error ? "Files unavailable"
          : outputs.length === 1 ? "1 verified file" : `${outputs.length} verified files`}</span>
        <Button type="button" variant="ghost" size="sm" aria-disabled={!outputs || !!busy}
          onClick={() => { if (outputs && !busy) refresh(); }}>Refresh</Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {outputs?.[0]?.partial && !error &&
        <p role="status">Some files couldn’t be verified. Refresh to check again.</p>}
      {missing && <div><Button type="button" size="sm" onClick={() => {
        onReset();
        setSelectedId("");
        refresh();
      }}>See current files</Button></div>}
      <p role="status">{busy === "reveal" ? "Opening folder…" : busy ? "Confirm in Windows…" : message}</p>
      {needsProject && <p>Choose the original project in this chat and authorize access to review saved files.</p>}
      {(error || needsProject) && onProject && <div>
        <Button type="button" size="sm" onClick={onProject}>{needsProject ? "Choose project" : "Review project access"}</Button>
      </div>}
      {outputs && !outputs.length && !error && !needsProject && <p>No verified outputs for this conversation yet. Files appear here after PAIGE saves and checks them.</p>}
      {outputs && selected && <>
        <ul aria-label="Choose a file">
          {outputs.map((file) => <li key={file.id}>
            <label title={file.path}>
              <input type="radio" name={group} value={file.id} checked={file.id === selected.id} aria-description={file.path}
                disabled={!!busy} onChange={() => {
                  onSelectFile(file.id);
                  setSelectedId(file.id);
                  setError("");
                  setMessage("");
                }} />
              <bdi>{fileName(file)}{hints.has(file.id) && <small>{hints.get(file.id)}</small>}</bdi>
              <span data-decision={file.decision}>{labels[file.decision]}</span>
            </label>
          </li>)}
        </ul>
        <h3><bdi>{selected.path}</bdi></h3>
        <details key={`details-${selected.id}`}>
          <summary>{selected.bytes.toLocaleString()} {selected.bytes === 1 ? "byte" : "bytes"} · {new Date(selected.timestamp).toLocaleString()}</summary>
          <p>SHA-256 <code>{selected.sha256}</code></p>
        </details>
        <OutputPreview key={JSON.stringify([chatId,selected.id,selected.sha256])} chatId={chatId} output={selected}>
          <div className="outputs-actions">
            {selected.decision === "pending" && <>
              <Button type="button" size="sm" variant="primary" aria-disabled={!!busy}
                onClick={() => void act("accept")}>Accept</Button>
              <Button type="button" size="sm" aria-disabled={!!busy}
                onClick={() => void act("discard")}>Discard</Button>
            </>}
            {selected.can_reveal && <Button type="button" size="sm" variant="ghost" aria-disabled={!!busy}
              onClick={() => void act("reveal")}><FolderIcon width={14} height={14} aria-hidden /> Show in folder</Button>}
          </div>
          {selected.decision === "pending" && <p>Discard keeps the file on your computer.</p>}
        </OutputPreview>
      </>}
    </section>
  );
}
