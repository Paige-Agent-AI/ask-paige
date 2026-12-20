import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import { Button } from "../components/Button";
import { readDraftVersions, staticWebsitePreview, type DraftVersion } from "../ask/draftVersions";
import { downloadBlob } from "../browserDownload";
import "./WorkbenchVersions.css";

const markdownComponents = {
  a: ({ children }: { children?: ReactNode }) => <>{children}</>,
  img: ({ alt }: { alt?: string }) => alt ? <span>{alt}</span> : null,
};

function DraftPreview({ version }: { version: DraftVersion }) {
  const website = useMemo(() => version.format === "website" ? staticWebsitePreview(version.body) : undefined, [version]);
  if (website !== undefined) {
    return <iframe className="draft-website-preview" srcDoc={website} sandbox="" referrerPolicy="no-referrer"
      title={`Website preview of ${version.name}`} />;
  }
  return (
    <div className="draft-document-preview" role="region" aria-label={`Document preview of ${version.name}`} tabIndex={0}>
      {version.format === "markdown"
        ? <Markdown skipHtml components={markdownComponents}>{version.body}</Markdown>
        : <pre>{version.body}</pre>}
    </div>
  );
}

export function WorkbenchVersions({ versionsCache, conversationKey, selectedDocument, onSelectDocument }: {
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
  const input = useRef<HTMLInputElement>(null);
  const readRequest = useRef(0);
  const id = useId();
  const displayedId = selectedDocument ?? selectedId;
  const selected = versions.find((version) => version.id === displayedId);
  const alternatives = versions.filter((version) => version.id !== displayedId);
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

  function downloadVersion(version: DraftVersion) {
    setError("");
    try {
      downloadBlob(version.original, version.name);
    } catch {
      setError("Couldn’t download the selected version. Try again.");
    }
  }

  function versionOptions(excluded?: string) {
    return versions.map((version, index) => version.id !== excluded && (
      <option value={version.id} key={version.id}>Version {index + 1} · {version.name}</option>
    ));
  }

  return (
    <section className="draft-review" aria-label="Draft versions">
      <p className="draft-review-help">Open Markdown, text, or standalone HTML drafts for this conversation. Draft previews stay in this tab until you reload or sign out.</p>
      <div className="draft-review-actions">
        <input ref={input} type="file" multiple accept=".md,.markdown,.txt,.html,.htm" hidden
          aria-label="Draft version files" onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void openVersions(files);
          }} />
        <Button type="button" variant={versions.length ? "secondary" : "primary"} size="sm" disabled={reading}
          onClick={() => input.current?.click()}>{versions.length ? "Add versions" : "Open versions"}</Button>
        {versions.length > 0 && <Button type="button" variant="ghost" size="sm" disabled={reading}
          onClick={clearVersions}>Clear versions</Button>}
      </div>
      <p className="draft-review-status" role="status">{reading ? "Opening drafts…" : message}</p>
      {error && <p className="draft-review-error" role="alert">{error}</p>}
      {selectedDocument && !selected && <p role="status">Reopen the original file to restore this preview.</p>}
      {versions.length > 0 && !selected && <div className="draft-review-picker">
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
          <label htmlFor={id + "-version"}>Preview version</label>
          <select id={id + "-version"} value={displayedId} onChange={(event) => {
            setSelectedId(event.currentTarget.value);
            onSelectDocument?.(event.currentTarget.value);
          }}>
            {versionOptions()}
          </select>
        </div>
        <div className="draft-review-actions">
          <Button type="button" variant="secondary" size="sm" onClick={() => downloadVersion(selected)}>
            Download selected version
          </Button>
          {comparison && <Button type="button" variant="secondary" size="sm" aria-pressed={comparing}
            onClick={() => setComparing((open) => !open)}>Compare versions</Button>}
        </div>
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
            <figcaption>{selected.name}</figcaption>
            <DraftPreview version={selected} />
          </figure>
          {comparing && comparison && <figure>
            <figcaption>{comparison.name}</figcaption>
            <DraftPreview version={comparison} />
          </figure>}
        </div>
      </>}
    </section>
  );
}
