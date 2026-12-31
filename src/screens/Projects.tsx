import { FolderAccess, type FolderRequest, missingFolderAccess, requestFolderAccess } from "../components/FolderAccess";
import { useEffect, useState } from "react";
import { hostAdapter } from "../adapter";
import { invoke } from "../adapter/core";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { Feedback } from "../components/Feedback";
import { FolderIcon } from "../components/Icons";
import { useBroker } from "../hooks/useBroker";
import type { BrokerStatus } from "../types/broker";
import { folderName, folderChoices, folderKey, rememberFolder, savedFolders } from "../projectFolders";
import { useWorkspaceHistory } from "../workspaceNavigation";
import "./Projects.css";

// A saved folder is a UI preference only. The native picker resolves Home itself.
export function isProjectHome(folder: string, home: string | null) {
  const key = (path: string) => path.replace(/\//g, "\\").replace(/^\\\\\?\\/, "").replace(/\\+$/, "").toLowerCase();
  return !!home && /^[a-z]:\\[^\\]/.test(key(home)) && key(folder) === key(home);
}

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
  const [registry, setRegistry] = useState<string[]>([]);
  const [registryWarning, setRegistryWarning] = useState(false);
  const [folders, setFolders] = useState(savedFolders);
  const [permission, setPermission] = useState<FolderRequest | null>(null);
  const [temporaryRoots, setTemporaryRoots] = useState<string[]>([]);
  const [mode, setMode] = useState<"observe" | "selected" | "full" | null>(null);
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const refresh = () => { setEpoch(v => v + 1); void broker.refreshStatus(); };
    window.addEventListener("paige-scope-changed", refresh);
    return () => window.removeEventListener("paige-scope-changed", refresh);
  }, [broker.refreshStatus]);
  useEffect(() => {
    if (permission) document.getElementById("project-access-title")?.focus();
  }, [permission?.root]);
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void invoke<{root:string; revoked:boolean}[]>("project_list")
      .then(rows => { if (current) setRegistry(rows.filter(row => !row.revoked).map(row => row.root)); })
      .catch(() => { if (current) setRegistryWarning(true); });
    void invoke<{ profile_root?: string | null; mode: typeof mode; grants?: {root:string;session_only?:boolean}[] }>("scope_status")
      .then((status) => {
        if (!current) return;
        setHome(status.profile_root ?? null);
        setMode(status.mode);
        setTemporaryRoots((status.grants ?? []).filter(g => g.session_only).map(g => folderKey(g.root)));
      })
      .catch(() => { if (current) setHome(null); });
    return () => { current = false; };
  }, [epoch]);
  const available = JSON.stringify(folderChoices(registry, folders, broker.status?.remembered_roots ?? [], [broker.status?.root]));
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

  const enteredFolder = path.trim().replace(/^"(.*)"$/, "$1");
  const savingHome = isProjectHome(enteredFolder, home);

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

  const open = async (folder: string, saveInList: boolean, rememberAccess = false, request?: FolderRequest) => {
    if (busy) return;
    setOpening(true);
    setError(null);
    setNotice(null);
    try {
      const fromHome = isProjectHome(folder, home);
      if (fromHome && saveInList && home) {
        setFolders(rememberFolder(home));
        setPath("");
        setAdding(false);
        setNotice("Home saved for browsing. No folder access was granted.");
        return;
      }
      const selected = fromHome ? await invoke<string | null>("project_pick_folder", { startInHome: true }) : folder;
      if (!selected) return;
      if (request) {
        if (permission !== request || request.root !== selected) return;
        try { await requestFolderAccess(request, mode); }
        catch (cause) { setPermission({ ...request, error: String(cause).replace(/^Error: /, "") }); return; }
        setPermission(null);
      }
      let status: BrokerStatus;
      try { status = await invoke<BrokerStatus>("project_open_folder", { root: selected, rememberAccess }); }
      catch (cause) {
        const reason = String(cause).replace(/^Error: /, "");
        if (!request && reason === missingFolderAccess) {
          setPermission({ root: selected, chat: null, previous: null, review: false,
            workspace: "personal", name: "", write: false, remember: false });
          return;
        }
        if (request) throw Error("Folder access was approved separately. You can remove it in Settings. " + reason);
        throw cause;
      }
      if (!status.granted || !status.read || !status.root) throw Error("PAIGE couldn't authorize that folder.");
      const root = status.root;
      if (saveInList || fromHome) {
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
        <Button variant="primary" disabled={busy || !!permission} aria-expanded={adding} aria-controls="add-project"
          onClick={() => { setAdding((value) => !value); setError(null); setNotice(null); }}>
          Add local project
        </Button>}
      </div>
      {permission && <Card className="project-form">
        <h2 className="project-card-name" tabIndex={-1} id="project-access-title">Connect a folder</h2>
        <FolderAccess accessRequest={permission} setAccessRequest={setPermission}
          chatPending={busy} scopeMode={mode} inChat={false} blocked={broker.busy}
          onReview={() => void open(permission.root, true, false, permission)}
          onBack={() => setPermission(null)} />
      </Card>}
      {adding && !permission && <Card className="project-form">
        <form id="add-project" onSubmit={(event) => {
          event.preventDefault();
          if (enteredFolder) void open(enteredFolder, true);
        }}>
          <label htmlFor="project-folder">Project folder</label>
          <div className="project-folder-field">
            <input id="project-folder" spellCheck={false} value={path} onChange={(event) => setPath(event.target.value)}
              placeholder="Choose or enter a folder path" disabled={busy} />
            <Button type="button" autoFocus disabled={busy} onClick={() => void browse()}>Browse…</Button>
          </div>
          {savingHome && <p className="project-card-path">Save Home as a starting folder. Choose a project inside it when you need access.</p>}
          <div className="project-form-actions">
            <Button type="submit" disabled={!enteredFolder || busy}>{opening ? "Waiting for approval…" : savingHome ? "Save Home" : "Add project"}</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { setAdding(false); setPath(""); }}>Cancel</Button>
          </div>
        </form>
      </Card>}
      {registryWarning && <p role="status">Couldn’t load registered repositories. You can still browse for a folder.</p>}
      <div role="status"><Feedback error={error ?? broker.lastError} notice={notice ?? broker.lastNotice} /></div>
      {project && !Object.values(keys).includes(project) && <p role="status">This project is unavailable in this workspace.</p>}

      <div className="projects-grid" hidden={!!permission} inert={!!permission}>
        {(JSON.parse(available) as string[]).filter((folder) => !project || keys[folder] === project).map((folder) => {
          if (isProjectHome(folder, home)) return (
            <Card key={folder} className="project-card">
              <div className="project-card-header">
                <FolderIcon aria-hidden />
                <div>
                  <h2 className="project-card-name">Home</h2>
                  <p className="project-card-path">{folder}</p>
                  <p className="project-card-path">Starting folder only. Choose a project inside to request access.</p>
                </div>
              </div>
              <div className="project-card-footer">
                <Button variant="secondary" size="sm" disabled={broker.busy || busy} onClick={() => void open(folder, false)}>
                  Browse Home…
                </Button>
              </div>
            </Card>
          );
          const active = broker.status?.root && folderKey(broker.status.root) === folderKey(folder) && broker.status.read && broker.status.granted && !broker.status.scope_unverifiable;
          const temporary = temporaryRoots.some(root => folderKey(folder) === root || folderKey(folder).startsWith(root + "\\"));
          const remembered = broker.status?.remembered_roots.find(root => folderKey(root) === folderKey(folder));
          return (
            <Card key={folder} className="project-card">
              <div className="project-card-header">
                <FolderIcon aria-hidden />
                <div>
                  <h2 className="project-card-name">{folderName(folder)}</h2>
                  <p className="project-card-path">{folder}</p>
                </div>
              </div>
              <div className="project-card-footer">
                <span className={`project-card-status project-card-status-${active ? "active" : "pending"}`}>
                  {temporary ? active ? "Active until PAIGE closes" : "Temporary folder access" : remembered ? active ? "Active · Remembered access" : "Remembered access" : active ? "Active workspace" : "Saved"}
                </span>
                <div className="project-form-actions">
                  {!project && keys[folder] && <Button variant="ghost" size="sm"
                    onClick={() => history?.navigate({ screen: "projects", project: keys[folder] })}>Project details</Button>}
                  {!active && (
                    <Button variant="secondary" size="sm" disabled={broker.busy || busy} onClick={() => void open(folder, false)}>
                      Use project
                    </Button>
                  )}
                  {active && !remembered && !temporary && (
                    <Button variant="secondary" size="sm" disabled={broker.busy || busy} onClick={() => void open(folder, false, true)}>
                      Remember access
                    </Button>
                  )}
                  {(active || remembered) && (
                    <Button variant="secondary" size="sm" disabled={broker.busy || busy}
                      onClick={() => { setNotice(null); setError(null); void broker.revoke(active ? broker.status?.root ?? folder : remembered ?? folder); }}>
                      {temporary ? "End project session" : "Revoke access"}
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
