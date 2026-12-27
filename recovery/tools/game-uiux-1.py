import io

TSX = r"src\screens\ModelsConnections.tsx"
CSS = r"src\screens\ModelsConnections.css"


def load(path):
    raw = io.open(path, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return raw, nl


def save(path, text):
    io.open(path, "w", encoding="utf-8", newline="").write(text)


# ---------- TSX ----------
raw, nl = load(TSX)

old_import = 'import { useEffect, useState, type FormEvent, type ReactNode } from "react";'
new_import = 'import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";'
assert raw.count(old_import) == 1
raw = raw.replace(old_import, new_import)

start = raw.index("const GOOGLE_REDIRECT = ")
end = raw.index("function ProviderSignIn", start)

new_component = '''const GOOGLE_REDIRECT = "http://127.0.0.1:8717/oauth/paige";
const GOOGLE_CLIENT_HINT = "That doesn't look like a Google client id. Copy it straight from Cloud Console (it ends in .apps.googleusercontent.com).";

function gcFriendly(error: string): string {
  if (error.includes("callback port")) return "Another window is holding the sign-in port. Close the other PAIGE window and try again.";
  if (error.includes("declined")) return "Consent was declined — nothing was stored. Try again whenever you're ready.";
  if (error.includes("timed out")) return "The browser sign-in didn't finish in time. Nothing was stored — try again.";
  if (error.includes("exactly as shown")) return GOOGLE_CLIENT_HINT;
  return error.replace(/^Error:\\s*/, "");
}

type GoogleStatus = { text: string; tone: "info" | "error" };

// GoogleConnect: one calm path from "not connected" to a capability receipt.
// Setup, browser hand-off and stored capabilities are separate states; every
// error says what happened, what PAIGE kept, and what to do next.
function GoogleConnect({ mcp, provider, id, onSaved }: {
  mcp: UseMcpResult;
  provider: "gmail" | "drive";
  id?: string;
  onSaved?: (id: string) => void;
}) {
  const label = provider === "gmail" ? "Gmail" : "Google Drive";
  const [needsClient, setNeedsClient] = useState(!id);
  const [clientId, setClientId] = useState("");
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [copied, setCopied] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<number | null>(null);
  const cancelRequested = useRef(false);
  const focusTarget = useRef<"client" | "signin" | "cancel" | null>(needsClient ? "client" : "signin");

  useEffect(() => {
    const target = focusTarget.current;
    focusTarget.current = null;
    if (target === "client") clientRef.current?.focus();
    else if (target === "signin") panelRef.current?.querySelector<HTMLElement>("[data-gc-primary]")?.focus();
    else if (target === "cancel") panelRef.current?.querySelector<HTMLElement>("[data-gc-cancel]")?.focus();
  }, [needsClient, saving, connecting]);

  useEffect(() => () => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
  }, []);

  const busy = saving || connecting || cancelling;

  async function copyRedirect() {
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(GOOGLE_REDIRECT);
      setCopied(true);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setStatus({ text: "Clipboard is unavailable — select the redirect URI and press Ctrl+C.", tone: "info" });
    }
  }

  async function saveClient() {
    const value = clientId.trim();
    if (!value || busy) return;
    setSaving(true);
    setStatus(null);
    try {
      await mcp.setGoogleClient(value);
      focusTarget.current = "signin";
      setNeedsClient(false);
    } catch (e) {
      focusTarget.current = "client";
      setStatus({ text: gcFriendly(String(e)), tone: "error" });
    } finally {
      setSaving(false);
    }
  }

  async function connect() {
    if (busy || needsClient) return;
    cancelRequested.current = false;
    focusTarget.current = "cancel";
    setConnecting(true);
    setStatus({ text: "Finish in your browser, then return here", tone: "info" });
    try {
      const connection = await mcp.signIn(provider, id);
      setStatus(null);
      onSaved?.(connection.id);
    } catch (e) {
      if (cancelRequested.current) {
        focusTarget.current = "signin";
        setStatus({ text: "Sign-in cancelled — nothing was stored", tone: "info" });
      } else {
        const message = gcFriendly(String(e));
        focusTarget.current = message === GOOGLE_CLIENT_HINT ? "client" : "signin";
        setStatus({ text: message, tone: "error" });
        if (message === GOOGLE_CLIENT_HINT) setNeedsClient(true);
      }
    } finally {
      cancelRequested.current = false;
      setConnecting(false);
    }
  }

  async function cancel() {
    if (!connecting || cancelling) return;
    cancelRequested.current = true;
    setCancelling(true);
    setStatus({ text: "Cancelling sign-in…", tone: "info" });
    try {
      await mcp.cancelSignIn();
    } catch (e) {
      cancelRequested.current = false;
      setStatus({ text: gcFriendly(String(e)), tone: "error" });
    } finally {
      setCancelling(false);
    }
  }

  function changeClient() {
    if (busy) return;
    focusTarget.current = "client";
    setClientId("");
    setStatus(null);
    setNeedsClient(true);
  }

  return (
    <div className="provider-form gc-panel" ref={panelRef}>
      {needsClient ? (
        <ol className="gc-setup">
          <li>In Google Cloud Console: <strong>Credentials &rarr; Create OAuth client ID &rarr; Desktop app</strong>{" "}
            (free, about a minute &mdash; one client covers Gmail and Drive).</li>
          <li>Add this exact redirect URI:
            <span className="gc-code-row">
              <code className="gc-code">{GOOGLE_REDIRECT}</code>
              <Button type="button" size="md" onClick={() => void copyRedirect()}
                aria-label={copied ? "Redirect URI copied" : "Copy redirect URI"}>
                <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
              </Button>
            </span>
          </li>
          <li>Paste its client id:
            <span className="gc-input-row">
              <input ref={clientRef} aria-label="Google OAuth client id" value={clientId}
                onChange={(e) => setClientId(e.target.value)} disabled={saving}
                placeholder="000000-abcdefghijklmnop.apps.googleusercontent.com"
                autoComplete="off" autoCapitalize="none" spellCheck={false} />
              <Button type="button" size="md" variant="primary" disabled={saving || connecting || !clientId.trim()}
                aria-busy={saving} onClick={() => void saveClient()}>
                {saving ? "Saving…" : "Save client id"}
              </Button>
            </span>
          </li>
        </ol>
      ) : (
        <div className="gc-client-state">
          <p>Google client id saved on this computer &mdash; Gmail and Drive share it.</p>
          <Button type="button" size="md" variant="ghost" disabled={busy} onClick={changeClient}>
            Change client id
          </Button>
        </div>
      )}
      <div className="provider-buttons">
        <Button type="button" size="md" variant="primary" data-gc-primary
          disabled={busy || needsClient}
          aria-busy={connecting} onClick={() => void connect()}>
          {connecting ? "Waiting for browser…" : "Sign in with Google"}
        </Button>
        {connecting && (
          <Button type="button" size="md" data-gc-cancel disabled={cancelling} onClick={() => void cancel()}>
            {cancelling ? "Cancelling…" : "Cancel"}
          </Button>
        )}
      </div>
      {status && (
        <p className={status.tone === "error" ? "connection-error gc-status" : "connection-help gc-status"}
          role={status.tone === "error" ? "alert" : "status"}>
          {status.text}
        </p>
      )}
      <ul className="gc-abilities" aria-label={`What ${label} connection allows`}>
        {provider === "gmail" ? <>
          <li><CheckIc /> Search and read your threads, labels and messages.</li>
          <li><LockIc /> Drafts and sends: I show you every one before anything leaves your account.</li>
        </> : <>
          <li><CheckIc /> Search and read the files in your Drive.</li>
          <li><LockIc /> Read-only by design: I never create, change, or delete Drive files.</li>
        </>}
      </ul>
    </div>
  );
}

function CheckIc() {
  return <svg className="gc-ic" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function LockIc() {
  return <svg className="gc-ic" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="3.5" y="7" width="9" height="6.5" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5.5 7V5.4a2.5 2.5 0 0 1 5 0V7" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>;
}

'''.replace("\n", nl)

raw = raw[:start] + new_component + raw[end:]
save(TSX, raw)
print("GoogleConnect TSX refined")

# ---------- CSS ----------
raw, nl = load(CSS)
marker = "/* --- GoogleConnect (Impeccable pass, Owner directive 2026-12-27) ---"
start = raw.index(marker)
new_css = '''/* --- GoogleConnect (Game UI/UX + Unslop pass, Owner directive 2026-12-27) ---
   One grid, existing tokens and the shared Button. Controls align at 36px,
   instructions and capabilities read at base size, and no local type scale
   competes with the rest of Models & Connections. */
.gc-panel {
  gap: var(--pd-space-4);
  max-width: 62ch;
  color: var(--pd-text);
  font-size: var(--pd-text-base);
  line-height: 1.55;
}

.gc-panel p { margin: 0; }
.gc-panel p,
.gc-panel li { text-wrap: pretty; }

.gc-setup {
  margin: 0;
  padding-inline-start: var(--pd-space-5);
  display: grid;
  gap: var(--pd-space-3);
}

.gc-setup li { padding-inline-start: var(--pd-space-1); }
.gc-setup li::marker {
  color: var(--pd-text-muted);
  font-variant-numeric: tabular-nums;
}
.gc-setup strong { font-weight: 500; }

.gc-code-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--pd-space-2);
  margin-block-start: var(--pd-space-2);
}

.gc-code {
  display: inline-flex;
  align-items: center;
  min-block-size: 36px;
  max-width: 100%;
  padding: var(--pd-space-1) var(--pd-space-3);
  border: 1px solid var(--pd-border);
  border-radius: var(--pd-radius-sm);
  background: var(--pd-bg-input);
  color: var(--pd-text);
  font-family: var(--pd-font-mono);
  font-size: var(--pd-text-base);
  line-height: 1.4;
  overflow-wrap: anywhere;
  user-select: all;
}

.gc-input-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: stretch;
  gap: var(--pd-space-2);
  margin-block-start: var(--pd-space-2);
}

.gc-input-row input {
  min-block-size: 36px;
  padding-inline: var(--pd-space-3);
  font-size: var(--pd-text-base);
}

.gc-panel .pd-button { font-size: var(--pd-text-base); }

.gc-panel .gc-client-state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--pd-space-2);
  color: var(--pd-text-muted);
}

.gc-status {
  max-width: 62ch;
  font-size: var(--pd-text-base);
  line-height: 1.55;
}

.gc-abilities {
  margin: 0;
  padding: var(--pd-space-3) var(--pd-space-4);
  list-style: none;
  display: grid;
  gap: var(--pd-space-2);
  border: 1px solid var(--pd-border);
  border-radius: var(--pd-radius);
  background: var(--pd-bg-input);
  color: var(--pd-text-muted);
}

.gc-abilities li {
  display: grid;
  grid-template-columns: 1rem minmax(0, 1fr);
  column-gap: var(--pd-space-2);
  align-items: start;
}

.gc-ic {
  width: 1rem;
  height: 1rem;
  margin-block-start: 0.2em;
  color: var(--pd-text-muted);
}

@media (max-width: 420px) {
  .gc-input-row { grid-template-columns: minmax(0, 1fr); }
}

@media (pointer: coarse) {
  .gc-input-row input { min-block-size: var(--pd-touch-target); }
}

@media (prefers-reduced-motion: reduce) {
  .gc-panel .pd-button:active { transform: none; }
}
'''.replace("\n", nl)

raw = raw[:start] + new_css
save(CSS, raw)
print("GoogleConnect CSS refined")
