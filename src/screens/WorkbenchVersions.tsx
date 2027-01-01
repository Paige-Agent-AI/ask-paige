import { useReviewDraft, restoreReview, type ReviewCopy } from "../ask/useReviewDraft";
import { DraftRevision } from "../ask/DraftRevision";
import { addLocalRevision } from "../ask/localRevision";
import { hostAdapter } from "../adapter";
import { useLayoutEffect, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import { Button } from "../components/Button";
import { readDraftVersions, staticWebsitePreview, type DraftVersion } from "../ask/draftVersions";
import { downloadBlob } from "../browserDownload";
import { AnswerParagraph } from "../ask/AnswerParagraph";
import { DocumentCopy } from "../ask/DocumentCopy";
import "./WorkbenchVersions.css";

const markdownComponents = {
  a: ({ children }: { children?: ReactNode }) => <>{children}</>,
  img: ({ alt }: { alt?: string }) => alt ? <span>{alt}</span> : null,
};

function DraftPreview({ version }: { version: Pick<DraftVersion,"name"|"format"|"body"> }) {
  const website = useMemo(() => version.format === "website" ? staticWebsitePreview(version.body) : undefined, [version]);
  if (website !== undefined) {
    return <iframe className="draft-website-preview" srcDoc={website} sandbox="" referrerPolicy="no-referrer"
      title={`Website preview of ${version.name}`} />;
  }
  return (
    <div className="draft-document-preview" role="region" aria-label={`Document preview of ${version.name}`} tabIndex={0}>
      {version.format === "markdown"
        ? <Markdown skipHtml components={{ ...markdownComponents,
          p: ({node,children}) => <AnswerParagraph source={version.body.slice(node?.position?.start.offset ?? 0,node?.position?.end.offset ?? 0)}>{children}</AnswerParagraph>
        }}>{version.body}</Markdown>
        : <pre>{version.body}</pre>}
    </div>
  );
}

export function WorkbenchVersions({ versionsCache, conversationKey, selectedDocument, onSelectDocument, replies, chatId, disabled, onRevise, revisionBlock, focusRequest, onFocused }: {
  revisionBlock?: string;
  focusRequest?: {id:string};
  onFocused?: () => void;
  replies?: ReadonlyMap<string, {turnId: string; text: string}>;
  chatId?: string;
  disabled?: boolean;
  onRevise?: (turn: string) => void;
  versionsCache?: Map<string, DraftVersion[]>;
  conversationKey?: string;
  selectedDocument?: string;
  onSelectDocument?: (id?: string) => void;
} = {}) {
  const [versions, setVersions] = useState<DraftVersion[]>(() => conversationKey ? versionsCache?.get(conversationKey) ?? [] : []);
  const [selectedId, setSelectedId] = useState("");
  const [comparisonId, setComparisonId] = useState("");
  const [comparing, setComparing] = useState(false);
  const [reviewAction, setReviewAction] = useState<"open" | "remove" | "version" | null>(null);
  const reading = reviewAction !== null;
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const versionPicker = useRef<HTMLSelectElement>(null);

  const input = useRef<HTMLInputElement>(null);
  const readRequest = useRef(0);
  const id = useId();
  const recoverable = !!chatId && chatId === conversationKey && hostAdapter.isNative;
  const recovery = useReviewDraft(recoverable ? chatId : undefined);
  const [restored,setRestored] = useState<ReviewCopy>();
  const [removal,setRemoval] = useState<string>();
  const confirmClear = !!removal && removal===recovery.snapshot?.revision;
  const [privateReview,setPrivateReview] = useState(false);
  const liveReplies = useRef(replies);
  useLayoutEffect(()=>{liveReplies.current=replies;},[replies]);
  useLayoutEffect(()=>{
    if (privateReview && recovery.failed && !recovery.snapshot) {
      setVersions([]);setSelectedId("");setEditing(null);setPrivateReview(false);
      setComparisonId("");setComparing(false);setRestored(undefined);
    }
  },[privateReview,recovery.failed,recovery.snapshot]);
  const [editingId, setEditing] = useState<string | null>(null);
  const editing = editingId !== null;
  useLayoutEffect(()=>{if (!editing) setRestored(undefined);},[editing]);
  const retained = recovery.snapshot?.retained!=null;
  const displayedId = editingId ?? selectedDocument ?? selectedId;
  const documents = useMemo(() => [...versions, ...Array.from(replies?.values() ?? [], (reply, i) => ({
    id: "reply:" + reply.turnId, turnId: reply.turnId, body: reply.text, format: "markdown" as const,
    name: "Reply " + (i + 1) + " · " + reply.text.trim().split("\n")[0].replace(/^#+\s*/, "").replace(/\*\*/g, "").slice(0, 65)
  }))], [versions, replies]);
  const selected = documents.find((version) => version.id === displayedId);
  useEffect(() => {
    const picker = versionPicker.current;
    if (!picker || !focusRequest || focusRequest.id !== selected?.id || picker.closest("[hidden]")) return;
    picker.focus({preventScroll:true});
    (picker.closest(".draft-review-picker") ?? picker).scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
    onFocused?.();
  }, [focusRequest, selected?.id, onFocused]);
  useLayoutEffect(()=>{
    if (editingId && !selected) {setEditing(null);setRestored(undefined);}
  }, [editingId,selected]);
  const alternatives = documents.filter((version) => version.id !== displayedId);
  const comparison = alternatives.find((version) => version.id === comparisonId) ?? (privateReview && comparisonId ? undefined : alternatives[alternatives.length - 1]);

  useEffect(() => () => { readRequest.current += 1; }, []);

  const scopeRef = useRef(0);
  const newRevision = useRef<string | null>(null);
  useLayoutEffect(() => {
    scopeRef.current++;
    readRequest.current++;
    setReviewAction(null);
    if (newRevision.current === selected?.id) {
      newRevision.current = null;
      if (!versionPicker.current?.closest("[hidden]")) versionPicker.current?.focus();
    }
    return () => { scopeRef.current++; readRequest.current++; };
  }, [conversationKey, selected?.id, selected?.body, disabled]);

  async function resumeReview() {
    if (!recoverable || !conversationKey || editing || reading || saving || disabled) return;
    const request=++readRequest.current, scope=scopeRef.current;
    const current=()=>request===readRequest.current && scope===scopeRef.current;
    if (versions.some(v=>v.format==="website")) {
      setError("Clear the website preview to reopen this draft. Your saved copy is safe.");
      return;
    }
    setReviewAction("open");
    setError("");
    setMessage("");
    try {
      setRemoval(undefined);
      const snapshot=await recovery.run("read");
      if (!current() || !snapshot?.draft) return;
      const copy=snapshot.draft;
      const next=await restoreReview(copy,versions,replies);
      if (!current()) return;
      if(copy.sourceId.startsWith("reply:") && liveReplies.current?.get(copy.sourceId.slice(6))?.text!==copy.original)
        throw new Error("Original reply changed");
      setPrivateReview(true);
      setVersions(next.history);
      setComparisonId(copy.sourceId);
      setComparing(copy.completed);
      setSelectedId(next.id);
      if (!copy.completed) {setRestored(copy); setEditing(copy.sourceId);}
      onSelectDocument?.(next.id);
      if (copy.completed) setMessage("Saved version reopened.");
    } catch {
      if(current()) setError("Couldn’t restore this draft. Reopen its original conversation and check the review files.");
    } finally {if(current()) setReviewAction(null);}
  }

  async function addVersion(source: {id: string; body: string; format: string}, body:string, keep:boolean) {
    if (source !== selected || !hostAdapter.isNative || !conversationKey || reading || saving || disabled) return false;
    const request=++readRequest.current, scope=scopeRef.current;
    const current=()=>request===readRequest.current && scope===scopeRef.current;
    setReviewAction("version");
    setError("");
    setSaveStatus("");
    try {
      const next=await addLocalRevision(source,body,versions);
      if (!current()) return false;
      const added=next[next.length-1];
      if (keep) {
        const saved=await recovery.run("save",{sourceId:source.id,original:source.body,body,completed:true});
        if (!current() && !saved) return false;
        if (saved && !current()) {
          // The write was acknowledged while the view was changing.
          // Resume via a fresh protected read, never submit another save.
          setMessage("Version saved. Reopen the saved version to compare.");
          setEditing(null);setRestored(undefined);
          return true;
        }
        if (!saved) {setError("The version couldn’t be saved. Your edit is still open.");return false;}
      }
      if (keep) setPrivateReview(true);
      else if (privateReview) {
        // Preserve later local work, never cache protected originals.
        const prior=versionsCache?.get(conversationKey) ?? [];
        versionsCache?.set(conversationKey,[...prior,added]);
      }
      else versionsCache?.set(conversationKey,next);
      setVersions(next);
      newRevision.current=added.id;
      setComparisonId(source.id);
      setComparing(true);
      setEditing(null);
      setSelectedId(added.id);
      onSelectDocument?.(added.id);
      setMessage(keep ? "Version saved on this device." : "Copy added to this review. Download it to keep it after reload.");
      return true;
    } catch (error) {
      if (current()) setError(error instanceof Error ? error.message : "The copy could not be added.");
      return false;
    } finally { if (current()) setReviewAction(null); }
  }

  async function openVersions(files: readonly File[]) {
    if (reading || editing || saving || !files.length) return;
    const scope = scopeRef.current;
    const request = ++readRequest.current;
    setReviewAction("open");
    setError("");
    try {
      const history = await readDraftVersions(files, versions);
      if (scopeRef.current !== scope || readRequest.current !== request) return;
      const added = history.length - versions.length;
      if (added) {
        setVersions(history);
        if (conversationKey) {
          const prior=versionsCache?.get(conversationKey) ?? [];
          versionsCache?.set(conversationKey, privateReview ? [...prior,...history.slice(versions.length)] : history);
        }
        const id = history[history.length - 1].id;
        setSelectedId(id);
        onSelectDocument?.(id);
      }
      setMessage(added ? `${history.length} ${history.length === 1 ? "version" : "versions"} open` : "These versions are already open.");
    } catch (failure) {
      if (scopeRef.current === scope && readRequest.current === request) {
        setError(failure instanceof Error ? failure.message : "The selected drafts could not be opened.");
      }
    } finally {
      if (scopeRef.current === scope && readRequest.current === request) setReviewAction(null);
    }
  }

  function clearVersions() {
    if (editing || reading || saving) return;
    readRequest.current++;
    setVersions([]);
    setPrivateReview(false);
    if (conversationKey) versionsCache?.delete(conversationKey);
    onSelectDocument?.();
    setSelectedId("");
    setComparisonId("");
    setComparing(false);
    setMessage("");
    setError("");
  }

  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  useLayoutEffect(() => {
    if (editing) {
      setMessage("");
      setSaveStatus("");
      setError("");
      setRemoval(undefined);
    }
  }, [editing]);
  const downloadGeneration = useRef(0);
  useLayoutEffect(() => {
    setSaving(false);
    setSaveStatus("");
    return () => { downloadGeneration.current++; };
  }, [chatId, conversationKey, displayedId]);
  async function downloadVersion(version: DraftVersion) {
    if (saving || version.id !== displayedId) return;
    const generation = ++downloadGeneration.current;
    const current = () => generation === downloadGeneration.current;
    setSaving(true);
    setSaveStatus("Downloading…");
    setError("");
    try {
      const receipt = await downloadBlob(version.original, version.name, current);
      if (current()) setSaveStatus(receipt);
    } catch {
      if (current()) setSaveStatus("Couldn’t download the selected version. Try again.");
    } finally {
      if (current()) setSaving(false);
    }
  }

  function versionOptions(excluded?: string) {
    return documents.map((version, index) => version.id !== excluded && (
      <option value={version.id} key={version.id}>{"turnId" in version ? version.name : "File " + (index + 1) + " · " + version.name}</option>
    ));
  }

  return (
    <section className="draft-review" aria-label="Draft versions">
      <p className="draft-review-status" role="status">{reviewAction === "remove" ? "Removing recovery copy…" : reviewAction === "open" ? "Opening drafts…" : saveStatus || message}</p>
      {recoverable && recovery.failed && !recovery.pending && (!editing || !recovery.snapshot?.draft) && <p role="alert" className="draft-review-error">
        Draft recovery unavailable. Check the conversation and its access.{" "}
        {!editing && <Button type="button" size="sm" onClick={()=>void recovery.run("status")}>Check again</Button>}
      </p>}
      {retained && !editing && <div className="draft-review-actions">
        <Button type="button" size="sm" disabled={reading || saving || disabled || recovery.pending}
          onClick={resumeReview}>{recovery.snapshot?.retained?"Reopen saved version":"Resume draft"}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={reading || saving || disabled || recovery.pending}
          onClick={async()=>{
            if (!confirmClear) {setRemoval(recovery.snapshot?.revision);return;}
            const scope=scopeRef.current;
            setReviewAction("remove");
            const gone=await recovery.run("forget",undefined,removal);
            if(scope!==scopeRef.current) return;
            setReviewAction(null);
            if (gone) {
              setMessage("Recovery copy removed.");setRemoval(undefined);
              if(privateReview) {
                const kept=versionsCache?.get(conversationKey ?? "") ?? [];
                const picked=kept[kept.length-1]?.id;
                setVersions(kept);
                setPrivateReview(false);setComparing(false);setSelectedId(picked ?? "");onSelectDocument?.(picked);
              }
            }
          }}>{confirmClear?"Confirm removal":"Remove recovery copy"}</Button>
        {confirmClear && <Button type="button" size="sm" disabled={recovery.pending} onClick={()=>setRemoval(undefined)}>Cancel</Button>}
      </div>}
      {error && <p className="draft-review-error" role="alert">{error}</p>}
      {editing && selectedDocument && selectedDocument !== editingId &&
        <p role="status">Add or discard your edits before opening another version.</p>}
      {selectedDocument && !selected && <p role="status">{selectedDocument.startsWith("reply:") ? "This reply isn’t available in this chat." : "Reopen the original file to restore this preview."}</p>}
      {documents.length > 0 && !selected && <div className="draft-review-picker">
        <label htmlFor={id + "-version"}>Preview version</label>
        <select id={id + "-version"} value="" onChange={(event) => {
          setSelectedId(event.currentTarget.value);
          onSelectDocument?.(event.currentTarget.value);
        }}>
          <option value="" disabled>Choose a version</option>
          {versionOptions()}
        </select>
      </div>}
      {selected && <>
        <div className="draft-review-picker">
          <label htmlFor={id + "-version"}>{"turnId" in selected ? "Saved in this chat" : "Preview version"}</label>
          <select ref={versionPicker} disabled={editing || reading || saving} id={id + "-version"} value={displayedId} onChange={(event) => {
            setSelectedId(event.currentTarget.value);
            onSelectDocument?.(event.currentTarget.value);
          }}>
            {versionOptions()}
          </select>
        </div>
        <div className="draft-review-actions">
          {"turnId" in selected ? chatId && <>
            <Button type="button" variant="primary" size="sm" disabled={!onRevise || editing || reading || saving} aria-describedby={revisionBlock ? id+"-revision" : undefined}
              onClick={() => onRevise?.(selected.turnId)}>Revise with PAIGE</Button>
            <DocumentCopy key={selected.id} chatId={chatId} turnId={selected.turnId} text={selected.body} disabled={!!disabled || editing} />
          </> : <Button type="button" variant="secondary" size="sm" disabled={editing || saving || reading} onClick={() => downloadVersion(selected)}>
            Download selected version
          </Button>}
          {hostAdapter.isNative && conversationKey && !versions.some(version=>version.format==="website") &&
            <DraftRevision key={selected.id} source={selected} recovery={recoverable ? recovery : undefined} restored={restored} disabled={!!disabled || reading || saving} onCreate={addVersion} onEditing={setEditing} />}
          {comparison && <Button type="button" variant="ghost" size="sm" aria-pressed={comparing}
            onClick={() => setComparing((open) => !open)}>Compare versions</Button>}
        </div>
        {"turnId" in selected && revisionBlock &&
          <p className="draft-review-help" id={id+"-revision"}>{revisionBlock}</p>}
        {comparing && comparison && <div className="draft-review-picker">
          <label htmlFor={id + "-comparison"}>Compare with</label>
          <select id={id + "-comparison"} value={comparison.id}
            onChange={(event) => setComparisonId(event.currentTarget.value)}>
              {versionOptions(displayedId)}
          </select>
        </div>}
        {selected.format === "website" && <p className="draft-review-help">Scripts and external assets are inactive in the preview. Downloads keep the original HTML.</p>}
        <div className="draft-review-previews">
          <figure>
            {comparing && comparison && <figcaption>{"turnId" in selected ? selected.name.split(" · ")[0] : selected.name}</figcaption>}
            <DraftPreview key={selected.id} version={selected} />
          </figure>
          {comparing && comparison && <figure>
            <figcaption>{"turnId" in comparison ? comparison.name.split(" · ")[0] : comparison.name}</figcaption>
            <DraftPreview key={comparison.id} version={comparison} />
          </figure>}
        </div>
      </>}
      <div className="draft-review-import">
      <div className="draft-review-actions">
        <input ref={input} disabled={editing || reading || saving} type="file" multiple accept=".md,.markdown,.txt,.html,.htm" hidden
          aria-label="Draft version files" onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void openVersions(files);
          }} />
        <Button type="button" variant={documents.length ? "ghost" : "primary"} size="sm" disabled={editing || reading || saving}
          onClick={() => input.current?.click()}>{replies?.size ? "Import drafts" : versions.length ? "Add versions" : "Open versions"}</Button>
        {versions.length > 0 && <Button type="button" variant="ghost" size="sm" disabled={editing || reading || saving}
          onClick={clearVersions}>Clear local versions</Button>}
      </div>
        <p className="draft-review-help">Only a draft you choose to keep is saved here. Download other copies before leaving.</p>
      </div>
    </section>
  );
}
