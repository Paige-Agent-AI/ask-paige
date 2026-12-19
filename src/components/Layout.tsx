import { useCallback, useEffect, useState, type ReactNode } from "react";
import { hostAdapter } from "../adapter";
import { clearComposerDrafts } from "../ask/composerDraft";
import { readOwnerAccount, signOutOwner, verifyOwnerSession } from "../ownerSession";
import { Rail } from "./Rail";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import { OwnerContext } from "./ownerContext";
import { Header } from "./Header";
import { Button } from "./Button";
import { PaigeCommandMark } from "./brand/PaigeCommandMark";
import "./Layout.css";

export type Screen = "ask" | "projects" | "library" | "models" | "settings";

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
  onNavigate,
  title,
  subtitle,
  onToggleTheme,
  canOpenConversation,
  onNewConversation,
  children,
}: {
  active: Screen;
  onNavigate: (s: Screen) => void;
  title: string;
  subtitle?: string;
  onToggleTheme: () => void;
  canOpenConversation: boolean;
  onNewConversation: () => void;
  children: ReactNode;
}) {
  const hosted = !hostAdapter.isNative;
  const [ownerAccount] = useState(() => (hosted ? readOwnerAccount() : null));
  const [ownerSigningOut, setOwnerSigningOut] = useState(false);
  const [ownerStatus, setOwnerStatus] = useState("");
  const [ownerNotice, setOwnerNotice] = useState<{ heading: string; message: string } | null>(null);

  useEffect(() => {
    if (!ownerAccount) return;
    let activeCheck = true;
    const checkSession = async () => {
      const state = await verifyOwnerSession(fetch, ownerRequestSignal());
      if (activeCheck && state === "signed-out") {
        clearComposerDrafts(window.sessionStorage);
        window.location.replace("/account.html");
      }
    };
    void checkSession();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void checkSession();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      activeCheck = false;
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [ownerAccount]);

  const handleSignOut = useCallback(async () => {
    if (ownerSigningOut) return;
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

  return (
    <OwnerContext.Provider value={{ ownerAccount, ownerSigningOut, ownerStatus, onOwnerSignOut: handleSignOut }}>
      <div className={active === "ask" ? "app-shell" : "app-shell app-shell-tools"} data-surface={hosted ? "hosted" : "native"}>
        <a className="skip-link" href="#app-main">Skip to workspace</a>
        {hosted
          ? (active !== "ask" && <WorkspaceSidebar active={active} onNavigate={onNavigate}
              canOpenConversation={canOpenConversation} onNewConversation={onNewConversation} />)
          : <Rail active={active} onNavigate={onNavigate} canOpenConversation={canOpenConversation} onNewConversation={onNewConversation}
              ownerAccount={ownerAccount} ownerSigningOut={ownerSigningOut} ownerStatus={ownerStatus} onOwnerSignOut={handleSignOut} />}
        <main id="app-main" className="app-main" tabIndex={-1}>
          {active !== "ask" && <div className="app-tools-head">
            <Header title={title} subtitle={subtitle} />
            {hosted && <Button size="sm" variant="ghost" onClick={onToggleTheme}>Switch theme</Button>}
          </div>}
          <div className={active === "ask" ? "app-content app-content-work" : "app-content"}>{children}</div>
        </main>
      </div>
    </OwnerContext.Provider>
  );
}
