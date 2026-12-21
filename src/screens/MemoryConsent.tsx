import { useEffect, useRef, useState } from "react";
import { Button } from "../components/Button";
import { memoryRequest } from "./memoryRequest";

type Workspace = { selected: boolean; project: string | null; projects: { id: string; name: string }[] };
type Consent = { project: string | null; consentVersion: string | null; allowSave: boolean; allowReply: boolean };

export function MemoryConsent({ account, onSaved }: { account: string; onSaved: () => void }) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [project, setProject] = useState("");
  const [choice, setChoice] = useState<Consent | null>(null);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const load = async () => {
      active.current?.abort();
      setWorkspace(null);
      setChoice(null);
      setPending(false);
      setNotice("");
      if (document.hidden) return;
      const controller = new AbortController();
      active.current = controller;
      try {
        const response = await memoryRequest(account, { action: "read-workspace" }, controller.signal);
        if (response.headers.get("X-Ask-Workspace-Account") !== account) throw new Error();
        if (response.status === 403) {
          if (!controller.signal.aborted) setNotice("Memory choices are unavailable for this workspace.");
          return;
        }
        if (!response.ok) throw new Error();
        const data: Workspace = await response.json();
        if (controller.signal.aborted) return;
        if (typeof data?.selected !== "boolean" || !Array.isArray(data.projects) ||
          data.projects.some(item => typeof item?.id !== "string" || typeof item.name !== "string") ||
          (data.project !== null && typeof data.project !== "string")) throw new Error();
        const selected = data.project === null || data.projects.some(item => item.id === data.project);
        setWorkspace(data);
        setProject(selected ? data.project ?? "" : "");
      } catch {
        if (!controller.signal.aborted) setNotice("Memory choices are temporarily unavailable.");
      }
    };
    void load();
    document.addEventListener("visibilitychange", load);
    return () => {
      document.removeEventListener("visibilitychange", load);
      active.current?.abort();
    };
  }, [account, reload]);

  useEffect(() => {
    if (!workspace || document.hidden) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    void readChoice(account, project, controller.signal).then(next => {
      if (!controller.signal.aborted) setChoice(next);
    }).catch(() => {
      if (!controller.signal.aborted) setNotice("These Memory choices couldn’t be loaded. Select the workspace again.");
    });
    return () => controller.abort();
  }, [account, project, workspace]);

  async function save() {
    if (!choice || pending || !active.current || active.current.signal.aborted) return;
    const signal = active.current.signal;
    setPending(true);
    setNotice("");
    try {
      const response = await memoryRequest(account, { action: "change-consent",
        project: choice.project, expectedVersion: choice.consentVersion, allowSave: choice.allowSave,
        allowReply: choice.allowReply, selectWorkspace: true }, signal);
      if (!response.ok || response.headers.get("X-Ask-Workspace-Account") !== account) throw new Error();
      const confirmed: Consent = await response.json();
      if (signal.aborted) return;
      setChoice(confirmed);
      setWorkspace(previous => previous && { ...previous, selected: true, project: confirmed.project });
      setNotice("Memory choices saved for new chats.");
      onSaved();
    } catch {
      if (signal.aborted) return;
      setChoice(null);
      try {
        const current = await readChoice(account, project, signal);
        if (!signal.aborted) {
          setChoice(current);
          setNotice("Review your current choices. The last save couldn’t be confirmed.");
        }
      } catch {
        if (!signal.aborted) setNotice("Your choices couldn’t be verified. Reopen Memory settings to check again.");
      }
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  if (!workspace) return notice ? <div className="settings-scope-actions">
    <p className="settings-scope-detail" role="status">{notice}</p>
    <Button variant="ghost" size="sm" type="button" onClick={() => setReload(count => count + 1)}>Check again</Button>
  </div> : null;
  const currentName = workspace.project === null ? "Personal" : workspace.projects.find(item => item.id === workspace.project)?.name;
  const currentSummary = workspace.selected
    ? currentName ? `New chats use ${currentName}.` : "The selected workspace is no longer available."
    : "Choose where new chats may use Memory.";
  return <form className="memory-consent" onSubmit={event => { event.preventDefault(); void save(); }}>
    <label className="memory-consent-field" htmlFor="memory-workspace">Workspace for new chats</label>
    <select aria-describedby="memory-workspace-current" id="memory-workspace" value={project} disabled={pending} onChange={event => {
      setChoice(null); setNotice(""); setProject(event.target.value);
    }}>
      <option value="">Personal</option>
      {workspace.projects.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
    </select>
    <p className="settings-scope-detail" id="memory-workspace-current">{currentSummary}</p>
    <label className="memory-consent-check">
      <span>Allow saving memories</span>
      <input type="checkbox" checked={choice?.allowSave ?? false} disabled={!choice || pending}
        onChange={event => {
          const allowSave = event.target.checked;
          setChoice(current => current ? { ...current, allowSave, allowReply: allowSave && current.allowReply } : current);
        }} />
    </label>
    <label className="memory-consent-check">
      <span>Use saved memories in replies</span>
      <input type="checkbox" checked={choice?.allowReply ?? false} disabled={!choice?.allowSave || pending}
        onChange={event => {
          const allowReply = event.target.checked;
          setChoice(current => current ? { ...current, allowReply } : current);
        }} />
    </label>
    <div className="settings-scope-actions">
      <Button variant="secondary" size="sm" type="submit" disabled={!choice || pending}>{pending ? "Saving…" : "Save choices"}</Button>
      {!choice && notice && <Button variant="ghost" size="sm" type="button" onClick={() => {
        setNotice("");
        setWorkspace({ ...workspace });
      }}>Check again</Button>}
    </div>
    <p role="status">{notice}</p>
  </form>;
}

async function readChoice(account: string, project: string, signal: AbortSignal): Promise<Consent> {
  const selected = project || null;
  const response = await memoryRequest(account, { action: "read-consent", project: selected }, signal);
  if (!response.ok || response.headers.get("X-Ask-Workspace-Account") !== account) throw new Error();
  const data: Consent = await response.json();
  if (data.project !== selected || typeof data.allowSave !== "boolean" || typeof data.allowReply !== "boolean" ||
      (data.consentVersion !== null && typeof data.consentVersion !== "string")) throw new Error();
  return data;
}
