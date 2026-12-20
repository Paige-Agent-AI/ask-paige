import { useContext, type ReactNode } from "react";
import { OwnerContext } from "./ownerContext";
import { PaigeCommandMark } from "./brand/PaigeCommandMark";
import { BookIcon, CpuIcon, FolderIcon, NewChatIcon, SettingsIcon, SignOutIcon } from "./Icons";
import type { Screen } from "./Layout";
import { useWorkspaceHistory } from "../workspaceNavigation";

/**
 * The single consolidated navigation surface for the hosted workspace.
 * Brand, primary action, contextual history (children), grouped destinations
 * and the account footer live here — one layer, not three.
 */
export function WorkspaceSidebar({ active, onNavigate, canOpenConversation, onNewConversation, children }: {
  active: Screen;
  onNavigate: (s: Screen) => void;
  canOpenConversation: boolean;
  onNewConversation: () => void;
  children?: ReactNode;
}) {
  const owner = useContext(OwnerContext);
  const history = useWorkspaceHistory();
  const nav: { id: Screen; label: string; icon: ReactNode }[] = [
    { id: "projects", label: "Projects", icon: <FolderIcon aria-hidden /> },
    { id: "library", label: "Library", icon: <BookIcon aria-hidden /> },
    { id: "models", label: "Connections", icon: <CpuIcon aria-hidden /> },
    { id: "settings", label: "Settings", icon: <SettingsIcon aria-hidden /> },
  ];
  return (
    <nav className="ws-sidebar" aria-label="Ask PAIGE workspace">
      <div className="ws-brand">
        <PaigeCommandMark className="ws-brand-mark" plated={false} label={null} />
        <span className="ws-brand-name">Ask <b>PAIGE</b></span>
      </div>
      <button type="button" className="ws-new" onClick={onNewConversation} disabled={!canOpenConversation}>
        <NewChatIcon width={16} height={16} aria-hidden />
        <span>New conversation</span>
      </button>
      {children}
      <div className="ws-nav" role="group" aria-label="Workspace destinations">
        {nav.map((item) => (
          <button key={item.id} type="button" className={`ws-nav-item${active === item.id ? " active" : ""}`}
            onClick={() => onNavigate(item.id)} aria-current={active === item.id ? "page" : undefined}>
            {item.icon}<span>{item.label}</span>
          </button>
        ))}
      </div>
      <div className="ws-footer">
        {owner?.ownerAccount && (
          <div className="ws-account">
            <span className="ws-avatar" aria-hidden="true">{owner.ownerAccount.slice(3, 5)}</span>
            <button type="button" className="ws-account-meta ws-account-link"
              onClick={() => history?.navigate({ screen: "settings", section: "account" })}>
              <span className="ws-account-label">Account</span>
              <code className="ws-account-number">{owner.ownerAccount}</code>
            </button>
          </div>
        )}
        <div className="ws-footer-actions">
          {owner?.ownerAccount && (
            <button type="button" className="ws-signout" disabled={owner.ownerSigningOut} onClick={() => owner.onOwnerSignOut()}>
              <SignOutIcon width={15} height={15} aria-hidden />
              <span>{owner.ownerSigningOut ? "Signing out…" : "Sign out"}</span>
            </button>
          )}
        </div>
        {owner?.ownerStatus && <p className="ws-status" role="status">{owner.ownerStatus}</p>}
      </div>
    </nav>
  );
}
