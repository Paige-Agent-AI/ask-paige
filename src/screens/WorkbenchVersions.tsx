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
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const versionPicker = useRef<HTMLSelectElement>(null);

  const input = useRef<HTMLInputElement>(null);
  const readRequest = useRef(0);
  const id = useId();
  const displayedId = selectedDocument ?? selectedId;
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
  const alternatives = documents.filter((version) => version.id !== displayedId);
  const comparison = alternatives.find((version) => version.id === comparisonId) ?? alternatives[alternatives.length - 1];

  useEffect(() => () => { readRequest.current += 1; }, []);

  async function openVersions(files: readonly File[]) {
    if (!files.length) return;
    const request = ++readRequest.current;
    setReading(true);
    setError("");
    try {
      const history = await readDraftVersions(files, versions);
      if (readRequest.current !== request) return;
      const added = history.length - versions.length;
      if (added) {
        setVersions(history);
        if (conversationKey) versionsCache?.set(conversationKey, history);
        const id = history[history.length - 1].id;
        setSelectedId(id);
        onSelectDocument?.(id);
      }
      setMessage(added ? `${history.length} ${history.length === 1 ? "version" : "versions"} open` : "These versions are already open.");
    } catch (failure) {
      if (readRequest.current === request) {
        setError(failure instanceof Error ? failure.message : "The selected drafts could not be opened.");
      }
    } finally {
      if (readRequest.current === request) setReading(false);
    }
  }

  function clearVersions() {
    setVersions([]);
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
      <p className="draft-review-status" role="status">{reading ? "Opening drafts…" : saveStatus || message}</p>
      {error && <p className="draft-review-error" role="alert">{error}</p>}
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
          <select ref={versionPicker} id={id + "-version"} value={displayedId} onChange={(event) => {
            setSelectedId(event.currentTarget.value);
            onSelectDocument?.(event.currentTarget.value);
          }}>
            {versionOptions()}
          </select>
        </div>
        <div className="draft-review-actions">
          {"turnId" in selected ? chatId && <>
            <Button type="button" variant="primary" size="sm" disabled={!onRevise} aria-describedby={revisionBlock ? id+"-revision" : undefined}
              onClick={() => onRevise?.(selected.turnId)}>Revise with PAIGE</Button>
            <DocumentCopy key={selected.id} chatId={chatId} turnId={selected.turnId} text={selected.body} disabled={!!disabled} />
          </> : <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={() => downloadVersion(selected)}>
            Download selected version
          </Button>}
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
        <input ref={input} type="file" multiple accept=".md,.markdown,.txt,.html,.htm" hidden
          aria-label="Draft version files" onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void openVersions(files);
          }} />
        <Button type="button" variant={documents.length ? "ghost" : "primary"} size="sm" disabled={reading}
          onClick={() => input.current?.click()}>{replies?.size ? "Import drafts" : versions.length ? "Add versions" : "Open versions"}</Button>
        {versions.length > 0 && <Button type="button" variant="ghost" size="sm" disabled={reading}
          onClick={clearVersions}>Clear imported files</Button>}
      </div>
        <p className="draft-review-help">Imported Markdown, text and HTML previews close on reload or sign-out.</p>
      </div>
    </section>
  );
}
