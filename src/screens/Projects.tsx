import { useEffect, useState } from "react";
import { hostAdapter } from "../adapter";
import { invoke } from "../adapter/core";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { Feedback } from "../components/Feedback";
import { FolderIcon } from "../components/Icons";
import { useBroker } from "../hooks/useBroker";
import type { BrokerStatus } from "../types/broker";
import { folderName, LAB_ROOT, rememberFolder, savedFolders } from "../projectFolders";
import { useWorkspaceHistory } from "../workspaceNavigation";
import "./Projects.css";

export function Projects() {
  return hostAdapter.isNative ? <NativeProjects /> : (
    <div className="projects">
      <p role="status">Cloud project connections are unavailable in this workspace.</p>
      <p>You can open a conversation without choosing a project.</p>
    </div>
  );
}

function NativeProjects() {
  const broker = useBroker();
  const history = useWorkspaceHistory();
  const project = history?.route.screen === "projects" ? history.route.project : undefined;
  const [folders, setFolders] = useState(savedFolders);
  const available = JSON.stringify([...new Set([LAB_ROOT, ...folders, ...(broker.status?.remembered_roots ?? [])])]);
  const [keys, setKeys] = useState<Record<string, string>>({});
  useEffect(() => {
    let current = true;
    const entries: string[] = JSON.parse(available);
    void Promise.all(entries.map(async (folder) => {
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(folder.toLowerCase()));
      const id = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return [folder, id] as const;
    })).then((resolved) => { if (current) setKeys(Object.fromEntries(resolved)); }).catch(() => {});
    return () => { current = false; };
  }, [available]);
  const [adding, setAdding] = useState(false);
  const [path, setPath] = useState("");
  const [opening, setOpening] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const busy = opening || browsing;
  const [error, setError] = useState<{ message: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const browse = async () => {
    if (busy) return;
    setBrowsing(true);
    setError(null);
    try {
      const selected = await invoke<string | null>("project_pick_folder");
      if (selected !== null) setPath(selected);
    } catch (cause) {
      setError({ message: String(cause) });
    } finally {
      setBrowsing(false);
    }
  };

  const open = async (folder: string, saveInList: boolean, rememberAccess = false) => {
    if (busy) return;
    setOpening(true);
    setError(null);
    setNotice(null);
    try {
      const status = await invoke<BrokerStatus>("project_open_folder", { root: folder, rememberAccess });
      if (!status.granted || !status.root) throw Error("PAIGE couldn't authorize that folder.");
      const root = status.root;
      if (saveInList) {
        setFolders(rememberFolder(root));
        setPath("");
        setAdding(false);
      }
      await broker.refreshStatus();
      setNotice(`${folderName(root)} is ready to select in a chat.`);
    } catch (cause) {
      setError({ message: String(cause) });
    } finally {
      setOpening(false);
    }
  };

  return (
    <div className="projects">
      <div className="projects-toolbar">
        {project ? <Button type="button" variant="secondary" onClick={() => history?.navigate({ screen: "projects" })}>All projects</Button> :
        <Button variant="primary" disabled={busy} aria-expanded={adding} aria-controls="add-project"
          onClick={() => { setAdding((value) => !value); setError(null); setNotice(null); }}>
          Add local project
        </Button>}
      </div>
      {adding && <Card className="project-form">
        <form id="add-project" onSubmit={(event) => {
          event.preventDefault();
          const folder = path.trim().replace(/^"(.*)"$/, "$1");
          if (folder) void open(folder, true);
        }}>
          <label htmlFor="project-folder">Project folder</label>
          <div className="project-folder-field">
            <input id="project-folder" spellCheck={false} value={path} onChange={(event) => setPath(event.target.value)}
              placeholder="Choose or enter a folder path" disabled={busy} />
            <Button type="button" autoFocus disabled={busy} onClick={() => void browse()}>Browse…</Button>
          </div>
          <div className="project-form-actions">
            <Button type="submit" disabled={!path.trim() || busy}>{opening ? "Waiting for approval…" : "Add project"}</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { setAdding(false); setPath(""); }}>Cancel</Button>
          </div>
        </form>
      </Card>}
      <div role="status"><Feedback error={error ?? broker.lastError} notice={notice ?? broker.lastNotice} /></div>
      {project && !Object.values(keys).includes(project) && <p role="status">This project is unavailable in this workspace.</p>}

      <div className="projects-grid">
        {(JSON.parse(available) as string[]).filter((folder) => !project || keys[folder] === project).map((folder) => {
          const active = broker.status?.root?.toLowerCase() === folder.toLowerCase() && broker.status?.read;
          const remembered = broker.status?.remembered_roots.includes(folder) ?? false;
          return (
            <Card key={folder} className="project-card">
              <div className="project-card-header">
                <FolderIcon aria-hidden />
                <div>
                  <h2 className="project-card-name">{folder === LAB_ROOT ? "Ask PAIGE Lab" : folderName(folder)}</h2>
                  <p className="project-card-path">{folder}</p>
                </div>
              </div>
              <div className="project-card-footer">
                <span className={`project-card-status project-card-status-${active ? "active" : "pending"}`}>
                  {remembered ? active ? "Active · Remembered access" : "Remembered access" : active ? "Active workspace" : "Saved"}
                </span>
                <div className="project-form-actions">
                  {!project && keys[folder] && <Button variant="ghost" size="sm"
                    onClick={() => history?.navigate({ screen: "projects", project: keys[folder] })}>Project details</Button>}
                  {!active && (
                    <Button variant="secondary" size="sm" disabled={broker.busy || busy} onClick={() => void open(folder, false)}>
                      Use project
                    </Button>
                  )}
                  {active && !remembered && (
                    <Button variant="secondary" size="sm" disabled={broker.busy || busy} onClick={() => void open(folder, false, true)}>
                      Remember access
                    </Button>
                  )}
                  {(active || remembered) && (
                    <Button variant="secondary" size="sm" disabled={broker.busy || busy}
                      onClick={() => { setNotice(null); setError(null); void broker.revoke(active ? broker.status?.root ?? folder : folder); }}>
                      Revoke access
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
