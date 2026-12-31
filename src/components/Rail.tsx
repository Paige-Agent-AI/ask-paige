import { stopAccessPrompt } from "../ask/scopeEntities";
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { invoke } from "../adapter/core";
import { hostAdapter } from "../adapter";
import { PaigeCommandMark } from "./brand/PaigeCommandMark";
import { ConversationIcon, CpuIcon, FolderIcon, LinkIcon, SettingsIcon, SignOutIcon } from "./Icons";
import type { Screen } from "./Layout";
import "./Rail.css";

type ScopeMode = "observe" | "selected" | "full";

const navItems: { id: Screen; label: string; icon: () => ReactNode }[] = [
  { id: "ask", label: "Ask PAIGE — conversations and work", icon: () => <PaigeCommandMark className="rail-command-glyph" plated={false} label={null} /> },
  { id: "projects", label: "Projects — workspaces and folders", icon: () => <FolderIcon /> },
  { id: "models", label: "Models & Connections", icon: () => <CpuIcon /> },
];

const modeDot: Record<ScopeMode, { className: string; title: string }> = {
  full: { className: "rail-dot rail-dot-full", title: "Computer Access: Full" },
  selected: { className: "rail-dot rail-dot-selected", title: "Computer Access: Selected resources" },
  observe: { className: "rail-dot rail-dot-observe", title: "Computer Access: Observe (read-only)" },
};

/**
 * Region A — the persistent navigation rail. One home for navigation, the
 * brand mark, and the global trust status with an always-reachable emergency
 * stop (the existing native scope revoke; no new authority surface).
 */
export function Rail({ active, onNavigate, canOpenConversation, onNewConversation,
  ownerAccount, ownerSigningOut, ownerStatus, onOwnerSignOut }: {
  active: Screen;
  onNavigate: (s: Screen) => void;
  canOpenConversation: boolean;
  onNewConversation: () => void;
  ownerAccount: string | null;
  ownerSigningOut: boolean;
  ownerStatus: string;
  onOwnerSignOut: () => void;
}) {
  const [mode, setMode] = useState<ScopeMode | null>(null);
  const accountMenu = useId();
  const nativeComputerAccess = hostAdapter.isNative;

  const refreshStatus = useCallback(() => {
    void invoke<{ mode: ScopeMode }>("scope_status")
      .then((status) => setMode(status.mode))
      .catch(() => setMode(null));
  }, []);

  useEffect(() => {
    if (!nativeComputerAccess) return;
    refreshStatus();
    const handler = () => refreshStatus();
    window.addEventListener("paige-navigate", handler);
    window.addEventListener("paige-scope-changed", handler);
    return () => {
      window.removeEventListener("paige-navigate", handler);
      window.removeEventListener("paige-scope-changed", handler);
    };
  }, [nativeComputerAccess, refreshStatus]);

  const emergencyStop = () => {
    if (window.confirm(stopAccessPrompt)) {
      void invoke("scope_revoke_all")
        .catch(error => window.alert("PAIGE could not confirm the stop. Check Computer Access and running Work.\n\n" + String(error)))
        .finally(() => window.dispatchEvent(new CustomEvent("paige-scope-changed")));
    }
  };

  const dot = mode ? modeDot[mode] : { className: "rail-dot", title: "Computer Access status unavailable" };

  return (
    <nav className="rail" aria-label="Ask PAIGE">
      {nativeComputerAccess && <div className="rail-brand">
        <PaigeCommandMark className="rail-command-mark" label="Ask PAIGE" />
      </div>}
      <div className="rail-items">
        {!nativeComputerAccess && <button type="button" className="rail-item rail-new-conversation" aria-label="New conversation"
          title="New conversation" disabled={!canOpenConversation} onClick={onNewConversation}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>}
        {navItems.map((item) => {
          const Icon = !nativeComputerAccess && item.id === "ask" ? ConversationIcon
            : !nativeComputerAccess && item.id === "models" ? LinkIcon : item.icon;
          const isActive = active === item.id;
          const label = !nativeComputerAccess && item.id === "projects" ? "Projects & Workspace" : item.label;
          return (
            <button
              key={item.id}
              type="button"
              className={`rail-item ${isActive ? "active" : ""}`}
              onClick={() => onNavigate(item.id)}
              title={label}
              aria-label={label}
              aria-current={isActive ? "page" : undefined}
            >
              <Icon />
            </button>
          );
        })}
      </div>
      <div className="rail-end">
        {nativeComputerAccess && <>
          <span className={dot.className} title={dot.title} aria-label={dot.title} role="img" />
          <button
            type="button"
            className="rail-stop"
            onClick={emergencyStop}
            title="Emergency stop — end temporary access and pause writes and terminals"
            aria-label="Emergency stop — revoke active access"
          >
            <span className="rail-stop-mark" aria-hidden="true" />
          </button>
        </>}
        <button
          type="button"
          className={`rail-item rail-account-toggle${active === "settings" ? " active" : ""}`}
          popoverTarget={accountMenu}
          aria-label="Account options"
          title="Account options"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="8" r="3.1" />
            <path d="M5.5 19v-.6a6.5 6.5 0 0 1 13 0v.6" />
          </svg>
        </button>
        <div id={accountMenu} className="rail-account-panel" popover="auto" role="group" aria-label="Account options">
          {ownerAccount && <div className="rail-account-identity">
            <span className="rail-account-label">Account number</span>
            <code data-owner-account-number>{ownerAccount}</code>
          </div>}
          <button type="button" className="rail-account-action" popoverTarget={accountMenu}
            popoverTargetAction="hide" onClick={() => onNavigate("settings")}
            aria-current={active === "settings" ? "page" : undefined} autoFocus>
            <SettingsIcon aria-hidden="true" /> Settings
          </button>
          {ownerAccount && <button type="button" className="rail-account-action rail-account-signout"
            disabled={ownerSigningOut} onClick={() => onOwnerSignOut()}>
            <SignOutIcon aria-hidden="true" /> {ownerSigningOut ? "Signing out…" : "Sign out"}
          </button>}
          {ownerStatus && <p className="rail-account-status" role="status">{ownerStatus}</p>}
        </div>
      </div>
    </nav>
  );
}
