import { scopeEntities } from "../ask/scopeEntities";
import { invoke } from "../adapter/core";
import { folderName } from "../projectFolders";
import { FolderIcon } from "./Icons";
import { Button } from "./Button";
import "./FolderAccess.css";

export const missingFolderAccess = "This folder needs access. Choose the folder in your chat to review permissions.";
export type FolderRequest = {
  root: string; chat: string | null; previous: string | null; review: boolean;
  workspace: string; name: string; write: boolean; remember: boolean; error?: string;
};

type Mode = "observe" | "selected" | "full" | null;

export async function requestFolderAccess(request: FolderRequest, mode: Mode) {
  const entity = scopeEntities.find(item => item.id === request.workspace);
  await invoke("scope_add_root", { root: request.root, read: true, write: request.write && mode !== "observe",
    entityId: entity?.id, entityName: entity?.name ?? request.name.trim(), sessionOnly: !request.remember });
  window.dispatchEvent(new CustomEvent("paige-scope-changed"));
}

export function FolderAccess({accessRequest, setAccessRequest, chatPending, scopeMode, inChat, blocked, onReview, onBack}: {
  accessRequest: FolderRequest; setAccessRequest: (request: FolderRequest) => void;
  chatPending: boolean; scopeMode: Mode; inChat: boolean; blocked: boolean;
  onReview: () => void; onBack: () => void;
}) {
  return <div className="ask-connect-folder">
    <div className="ask-folder-target">
      <FolderIcon width={18} height={18} aria-hidden />
      <div><strong>{folderName(accessRequest.root)}</strong>
        <small dir="ltr">{accessRequest.root}</small></div>
    </div>
    <label>Workspace
      <select value={accessRequest.workspace} disabled={chatPending} onChange={e => setAccessRequest({ ...accessRequest, workspace: e.target.value })}>
        {scopeEntities.map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
        <option value="custom">Other workspace</option>
      </select>
    </label>
    {accessRequest.workspace === "custom" && <label>Workspace name
      <input value={accessRequest.name} maxLength={40} disabled={chatPending} onChange={e => setAccessRequest({ ...accessRequest, name: e.target.value })}/>
    </label>}
    {scopeMode === "observe" ? <small>Observe mode allows reading only.</small> :
      <label><input type="checkbox" checked={accessRequest.write} disabled={chatPending}
        onChange={e => setAccessRequest({ ...accessRequest, write: e.target.checked })}/>Allow PAIGE to edit files</label>}
    <label><input type="checkbox" checked={accessRequest.remember} disabled={chatPending}
      onChange={e => setAccessRequest({ ...accessRequest, remember: e.target.checked })}/>Keep folder access after restart</label>
    <small role="status">{accessRequest.write && scopeMode !== "observe" ? "Read and write" : "Read only"} across chats {accessRequest.remember ? "until you remove access" : "until PAIGE closes"}.
      You’ll confirm folder access first, then {inChat ? "its use in this chat" : "opening the project"}. Cancelling the second step leaves folder access in place.</small>
    {accessRequest.error && <small role="alert">{accessRequest.error}</small>}
    <div className="ask-project-picker-actions">
      <Button variant="primary" size="sm" disabled={chatPending || blocked ||
        (accessRequest.workspace === "custom" && !accessRequest.name.trim())}
        onClick={onReview}>Review access</Button>
      <Button size="sm" variant="ghost" disabled={chatPending} onClick={onBack}>{inChat ? "Back to folders" : "Cancel"}</Button>
    </div>
  </div>;
}
