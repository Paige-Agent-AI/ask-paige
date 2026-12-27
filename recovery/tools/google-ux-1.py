import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:70])

p = r"src\screens\ModelsConnections.tsx"
lines, nl = load(p)

# 1) GoogleConnect component, inserted before ProviderSignIn
anchor = find(lines, "function ProviderSignIn({ provider, mcp, id, onSaved }")
comp = '''const GOOGLE_REDIRECT = "http://127.0.0.1:8717/oauth/paige";

function gcFriendly(error: string): string {
  if (error.includes("callback port")) return "Another window is holding the sign-in port. Close the other PAIGE window and try again.";
  if (error.includes("declined")) return "Consent was declined - nothing was stored. Try again whenever you're ready.";
  if (error.includes("timed out")) return "The browser sign-in didn't finish in time. Nothing was stored - try again.";
  if (error.includes("exactly as shown")) return "That doesn't look like a Google client id. Copy it straight from Cloud Console (it ends in .apps.googleusercontent.com).";
  return error.replace(/^Error:\\s*/, "");
}

// GoogleConnect: the one-time path from "not connected" to a capability
// receipt. Two honest stages, no dead ends: every state names what happened,
// what PAIGE stored, and what to do next.
function GoogleConnect({ mcp, provider, id, onSaved }: {
  mcp: UseMcpResult;
  provider: "gmail" | "drive";
  id?: string;
  onSaved?: (id: string) => void;
}) {
  const label = provider === "gmail" ? "Gmail" : "Google Drive";
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [needsClient, setNeedsClient] = useState(!id);
  const [clientId, setClientId] = useState("");
  const [copied, setCopied] = useState(false);

  async function saveClient() {
    const value = clientId.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      await mcp.setGoogleClient(value);
      setNeedsClient(false);
      setStatus("Client id saved on this computer. Gmail and Drive share it.");
    } catch (e) {
      setStatus(gcFriendly(String(e)));
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    setBusy(true);
    setStatus("Finish in your browser - consent, then return here.");
    try {
      const connection = await mcp.signIn(provider, id);
      setStatus("");
      onSaved?.(connection.id);
    } catch (e) {
      const message = gcFriendly(String(e));
      setStatus(message);
      if (message.includes("client id")) setNeedsClient(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="provider-form gc-panel">
      {needsClient ? (
        <ol className="gc-setup">
          <li>In Google Cloud Console: <strong>Credentials &rarr; Create OAuth client ID &rarr; Desktop app</strong>
            {" "}(free, about a minute &mdash; one client covers Gmail and Drive).</li>
          <li>Add this exact redirect URI:
            <span className="gc-code-row">
              <code className="gc-code">{GOOGLE_REDIRECT}</code>
              <button type="button" className="gc-copy" onClick={() => {
                void navigator.clipboard?.writeText(GOOGLE_REDIRECT);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              }}>{copied ? "Copied" : "Copy"}</button>
            </span>
          </li>
          <li>Paste its client id:
            <span className="gc-input-row">
              <input aria-label="Google OAuth client id" value={clientId} onChange={(e) => setClientId(e.target.value)}
                placeholder="000000-abcdefghijklmnop.apps.googleusercontent.com" spellCheck={false} />
              <Button size="sm" disabled={busy || !clientId.trim()} onClick={() => void saveClient()}>Save</Button>
            </span>
          </li>
        </ol>
      ) : (
        <p className="connection-help">Google client id saved.{" "}<button type="button" className="gc-copy"
          onClick={() => setNeedsClient(true)}>Change</button></p>
      )}
      <div className="provider-buttons">
        <Button size="sm" variant="primary" disabled={busy || needsClient} onClick={() => void connect()}>
          {busy ? "Waiting for browser…" : "Sign in with Google"}
        </Button>
        {busy && <Button size="sm" onClick={() => void mcp.cancelSignIn().catch(() => undefined)}>Cancel</Button>}
      </div>
      {status && <p className="connection-help" role="status">{status}</p>}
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
    <path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function LockIc() {
  return <svg className="gc-ic gc-ic-lock" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="3.5" y="7" width="9" height="6.5" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5.5 7V5.4a2.5 2.5 0 0 1 5 0V7" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>;
}

'''.split("\n")
lines[anchor:anchor] = comp

# 2) early-return google providers out of the generic form
i = find(lines, "  const name = presets.find((preset) => preset.id === provider)?.name ?? provider;")
lines[i + 1:i + 1] = [
    "  if (provider === \"gmail\" || provider === \"drive\") {",
    "    return <GoogleConnect mcp={mcp} provider={provider} id={id} onSaved={onSaved} />;",
    "  }",
]

# 3) remove the now-dead inline google block from the generic form
j = find(lines, "      {(provider === \"gmail\" || provider === \"drive\") && <>")
k = find(lines, "      </>}", j)
del lines[j:k + 1]
save(p, lines, nl)
print("GoogleConnect shipped into the surface")
