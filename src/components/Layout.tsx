import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { hostAdapter } from "../adapter";
import { clearComposerDrafts } from "../ask/composerDraft";
import { readOwnerAccount, signOutOwner, verifyOwnerSession } from "../ownerSession";
import { Rail } from "./Rail";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import { OwnerContext } from "./ownerContext";
import { Header } from "./Header";
import { Button } from "./Button";
import { PaigeCommandMark } from "./brand/PaigeCommandMark";
import { SidebarIcon } from "./Icons";
import { useWorkspaceHistory, type Screen } from "../workspaceNavigation";
import { WorkspaceHistoryButtons } from "./WorkspaceHistoryButtons";
import { sharedSpeech } from "../voice/speech";
import "./Layout.css";

export type { Screen } from "../workspaceNavigation";

const ownerRequestSignal = () =>
  typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(12_000) : undefined;

/**
 * The permanent four-region application shell.
 * Region A: the persistent Rail (always present, every destination).
 * Region B: the contextual left sidebar — Ask PAIGE carries its own inside the
 *           work surface; later stages provide it for other destinations.
 * Region C: the main workspace (this component's children + Header).
 * Region D: the optional Work inspector — Ask PAIGE's existing workbench docks
 *           collapsed by default; later stages generalize the slot.
 */
export function Layout({
  active,
  showHeader,
  onNavigate,
  title,
  subtitle,
  onToggleTheme,
  canOpenConversation,
  onNewConversation,
  children,
}: {
  active: Screen;
  showHeader: boolean;
  onNavigate: (s: Screen) => void;
  title: string;
  subtitle?: string;
  onToggleTheme: () => void;
  canOpenConversation: boolean;
  onNewConversation: () => void;
  children: ReactNode;
}) {
  const hosted = !hostAdapter.isNative;
  const navigation = useWorkspaceHistory();
  const [ownerAccount] = useState(() => (hosted ? readOwnerAccount() : null));
  const [ownerSigningOut, setOwnerSigningOut] = useState(false);
  const [ownerStatus, setOwnerStatus] = useState("");
  const [ownerNotice, setOwnerNotice] = useState<{ heading: string; message: string } | null>(null);
  const [restoreError, setRestoreError] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const restoreCheck = useRef(0);
  const [toolsSidebar, setToolsSidebar] = useState(() => !window.matchMedia("(max-width: 720px)").matches);

  const reopen = useCallback(async () => {
    if (!ownerAccount) return;
    const check = ++restoreCheck.current;
    setRestoreError(false);
    const state = await verifyOwnerSession(fetch, ownerRequestSignal(), ownerAccount);
    if (check !== restoreCheck.current || document.hidden) return;
    if (state === "signed-in") {
      shell.current?.removeAttribute("data-account-hidden");
      shell.current?.removeAttribute("inert");
    } else if (state === "signed-out" || state === "account-changed") {
      window.location.replace(state === "signed-out" ? "/account.html" : "/app/");
    } else setRestoreError(true);
  }, [ownerAccount]);

  useEffect(() => {
    if (!ownerAccount) return;
    let activeCheck = true;
    const checkSession = async () => {
      const state = await verifyOwnerSession(fetch, ownerRequestSignal());
      if (activeCheck && state === "signed-out") {
        sharedSpeech.reset();
        clearComposerDrafts(window.sessionStorage);
        window.location.replace("/account.html");
      }
    };
    void checkSession();
    const conceal = () => {
      restoreCheck.current += 1;
      shell.current?.setAttribute("data-account-hidden", "");
      shell.current?.setAttribute("inert", "");
      sharedSpeech.reset();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) { conceal(); void reopen(); }
    };
    const onVisibility = () => {
      if (document.hidden) conceal();
      else if (shell.current?.hasAttribute("data-account-hidden")) void reopen();
    };
    window.addEventListener("pagehide", conceal);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      activeCheck = false;
      restoreCheck.current += 1;
      window.removeEventListener("pagehide", conceal);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ownerAccount, reopen]);

  const handleSignOut = useCallback(async () => {
    if (ownerSigningOut) return;
    sharedSpeech.reset();
    setOwnerSigningOut(true);
    setOwnerStatus("Signing out…");
    const outcome = await signOutOwner(fetch, ownerRequestSignal());
    if (outcome === "confirmed") {
      clearComposerDrafts(window.sessionStorage);
      window.location.replace("/account.html");
      return;
    }
    if (outcome === "unconfirmed") clearComposerDrafts(window.sessionStorage);
    setOwnerSigningOut(false);
    setOwnerStatus("");
    if (outcome === "unconfirmed") {
      setOwnerNotice({
        heading: "Signed out on this device",
        message: "PAIGE cleared this browser’s session, but couldn’t confirm the sign-out with the account service. Return to sign in, then check your account if you’re concerned.",
      });
      return;
    }
    setOwnerStatus(outcome === "failed"
      ? "We couldn’t sign you out. Try again."
      : "We couldn’t confirm your sign-out. Check your connection and try again.");
  }, [ownerSigningOut]);

  if (ownerNotice) {
    return (
      <main className="owner-session-ended">
        <section className="owner-session-ended-card" role="alert">
          <PaigeCommandMark label={null} />
          <h1>{ownerNotice.heading}</h1>
          <p>{ownerNotice.message}</p>
          <a className="owner-session-ended-action" href="/account.html">Return to sign in</a>
        </section>
      </main>
    );
  }

  const workspaceHeader = showHeader && <div className="app-tools-head">
    <div className="workspace-header-actions">
      {hosted && <button className="workspace-history-button" type="button" aria-controls={toolsSidebar ? "workspace-tools-sidebar" : undefined}
        aria-expanded={toolsSidebar} aria-label={toolsSidebar ? "Hide sidebar" : "Show sidebar"}
        title={toolsSidebar ? "Hide sidebar" : "Show sidebar"} onClick={() => setToolsSidebar(!toolsSidebar)}>
        <SidebarIcon width={18} height={18} aria-hidden />
      </button>}
      <WorkspaceHistoryButtons />
    </div>
    <Header title={title} subtitle={subtitle} />
    <Button size="sm" variant="ghost" onClick={() => navigation?.returnToConversation()}>Back to chat</Button>
    {hosted && <Button className="workspace-tools-theme" size="sm" variant="ghost" onClick={onToggleTheme}>Switch theme</Button>}
  </div>;

  return (
    <OwnerContext.Provider value={{ ownerAccount, ownerSigningOut, ownerStatus, onOwnerSignOut: handleSignOut }}>
      {restoreError && <main className="owner-session-ended">
        <section className="owner-session-ended-card" role="alert">
          <h1>Couldn’t verify your workspace</h1>
          <p>Check your connection, then try opening it again.</p>
          <Button type="button" onClick={() => void reopen()}>Try again</Button>
        </section>
      </main>}
      <div ref={shell} className={showHeader ? "app-shell app-shell-tools" : "app-shell"}
        data-surface={hosted ? "hosted" : "native"} data-tools-sidebar={showHeader && toolsSidebar ? "open" : "closed"}>
        <a className="skip-link" href="#app-main" onClick={(event) => {
          event.preventDefault();
          document.getElementById("app-main")?.focus();
        }}>Skip to workspace</a>
        {hosted && workspaceHeader}
        {hosted
          ? (showHeader && toolsSidebar && <div className="app-tools-sidebar" id="workspace-tools-sidebar">
              <WorkspaceSidebar active={active} onNavigate={(target) => {
                onNavigate(target);
                if (window.matchMedia("(max-width: 720px)").matches) setToolsSidebar(false);
              }} canOpenConversation={canOpenConversation} onNewConversation={onNewConversation} />
            </div>)
          : <Rail active={active} onNavigate={onNavigate} canOpenConversation={canOpenConversation} onNewConversation={onNewConversation}
              ownerAccount={ownerAccount} ownerSigningOut={ownerSigningOut} ownerStatus={ownerStatus} onOwnerSignOut={handleSignOut} />}
        <main id="app-main" className="app-main" tabIndex={-1}>
          {!hosted && workspaceHeader}
          <div className={showHeader ? "app-content" : "app-content app-content-work"} data-workspace-scroll="main">{children}</div>
        </main>
      </div>
    </OwnerContext.Provider>
  );
}
