import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { gatewayStateLabels, gatewayStateTones } from "../types/ask";
import { hostAdapter } from "../adapter";
import { invoke } from "../adapter/core";
import { Button } from "../components/Button";
import { useAsk } from "../hooks/useAsk";
import { useMcp, type UseMcpResult } from "../hooks/useMcp";
import { ModelRoundFacts } from "./WorkbenchReview";
import { ModelPicker } from "./ModelPicker";
import { PaigeCommandMark } from "../components/brand/PaigeCommandMark";
import type { McpServerStatus, OAuthProvider } from "../types/mcp";
import linearMark from "../assets/providers/linear.svg";
import supabaseMark from "../assets/providers/supabase.svg";
import githubMark from "../assets/providers/github.svg";
import gmailMark from "../assets/providers/gmail_2020q4_48dp.png";
import driveMark from "../assets/providers/drive_2020q4_48dp.png";
import omniMark from "../assets/providers/omniroute.png";
import opencodeMark from "../assets/providers/opencode.png";
import routerLightMark from "../assets/providers/openrouter-light.svg";
import routerDarkMark from "../assets/providers/openrouter-dark.svg";
import "./ModelsConnections.css";

const views = ["Connections", "Models", "Receipts"] as const;
const receiptMillis = (timestamp: number) => timestamp < 100_000_000_000 ? timestamp * 1000 : timestamp;

const presets = [
  { id: "paige", name: "PAIGE Orchestrator", mark: undefined, description: "Browse and connect PAIGE specialists." },
  { id: "linear", name: "Linear", mark: linearMark, description: "Find, create and update issues and projects." },
  { id: "supabase", name: "Supabase", mark: supabaseMark, description: "Work with a project's database, documentation, and scoped log counts." },
  { id: "github", name: "GitHub", mark: githubMark, description: "Read, create and update issues in a repository." },
  { id: "gmail", name: "Gmail", mark: gmailMark, description: "Search, read and draft email through your own Gmail." },
  { id: "drive", name: "Google Drive", mark: driveMark, description: "Search and read the files in your own Drive." },
  { id: "notion", name: "Notion", mark: undefined, description: "Read a selected Notion page as your Second Brain." },
] as const;

function serverPreset(server: McpServerStatus): { id: OAuthProvider; readOnly: boolean } | undefined {
  if (server.oauth_provider) return { id: server.oauth_provider, readOnly: false };
  if (server.kind !== "remote") return;
  try {
    const url = new URL(server.display);
    if (url.origin === "https://mcp.linear.app" && (url.pathname === "/mcp" || url.pathname === "/mcp/readonly")) {
      return { id: "linear", readOnly: url.pathname === "/mcp/readonly" };
    }
    if (url.origin === "https://mcp.supabase.com" && url.pathname === "/mcp" && url.searchParams.get("project_ref")) {
      return { id: "supabase", readOnly: url.searchParams.getAll("read_only").includes("true") };
    }
  } catch {
    // Custom servers may have an invalid or non-URL display value.
  }
}

function ConnectionRow({ name, mark, darkMark, description, status, tone = "", action, children }: {
  name: string;
  mark?: string;
  darkMark?: string;
  description: string;
  status: string;
  tone?: string;
  action: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="provider">
      <div className="provider-row">
        <span className={"provider-mark" + (name === "GitHub" ? " provider-mark-github" : "")} aria-hidden="true">
          {mark ? (
            <>
              <img className={darkMark ? "provider-mark-light" : undefined} src={mark} alt="" />
              {darkMark && <img className="provider-mark-dark" src={darkMark} alt="" />}
            </>
          ) : name === "PAIGE Orchestrator" ? <PaigeCommandMark plated={false} label={null} />
            : <span className="provider-initial">{name.slice(0, 1).toUpperCase()}</span>}
        </span>
        <div className="provider-identity">
          <h4>{name}</h4>
          <p title={description}>{description}</p>
        </div>
        <span className={"connection-status " + tone}>{status}</span>
        <div className="provider-action">{action}</div>
      </div>
      {children && <div className="provider-details">{children}</div>}
    </div>
  );
}

function ServerDetails({ server, mcp }: { server: McpServerStatus; mcp: UseMcpResult }) {
  const [busy, setBusy] = useState(false);
  const [brand, setBrand] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (tried || server.state !== "ready" || !server.oauth_provider) return;
    setTried(true);
    invoke<string | null>("mcp_server_icon", { id: server.id }).then(setBrand).catch(() => undefined);
  }, [server.state, server.id, server.oauth_provider, tried]);

  async function change(operation: () => Promise<unknown>) {
    setBusy(true);
    try {
      await operation();
    } catch {
      // The MCP hook exposes the error and refreshes the saved configuration.
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="provider-endpoint">{server.display}</p>
      {brand && <p className="connection-help"><img className="connector-brand" src={brand}
        alt="" width={20} height={20} /> This is the company's own connector mark, discovered on connect.</p>}
      <p className="connection-help">
        {server.state === "ready"
          ? server.capabilities.tools.length + " tools · " + server.capabilities.resources.length + " resources · " + server.capabilities.prompts.length + " prompts"
          : server.detail}
      </p>
      <div className="provider-buttons">
        {server.state === "ready" ? (
          <Button size="sm" disabled={busy} onClick={() => void change(() => mcp.disconnect(server.id))}>Disconnect</Button>
        ) : server.oauth_provider !== "github" && (
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void change(() => mcp.connect(server.id))}>Connect</Button>
        )}
        {server.oauth_provider !== "github" && <Button size="sm" disabled={busy} onClick={() => void change(() => mcp.reconnect(server.id))}>Reconnect</Button>}
        <Button size="sm" variant="danger" disabled={busy} onClick={() => void change(() => mcp.revoke(server.id))}>Remove from PAIGE</Button>
      </div>
      {server.oauth_provider && server.state !== "ready" && <ProviderSignIn provider={server.oauth_provider} mcp={mcp} id={server.id} />}
    </>
  );
}

const GOOGLE_REDIRECT = "http://127.0.0.1:8717/oauth/paige";
const GOOGLE_CLIENT_HINT = "That doesn't look like a Google client id. Copy it straight from Cloud Console (it ends in .apps.googleusercontent.com).";

function gcFriendly(error: string): string {
  if (error.includes("callback port")) return "Another window is holding the sign-in port. Close the other PAIGE window and try again.";
  if (error.includes("declined")) return "Consent was declined — nothing was stored. Try again whenever you're ready.";
  if (error.includes("timed out")) return "The browser sign-in didn't finish in time. Nothing was stored — try again.";
  if (error.includes("exactly as shown")) return GOOGLE_CLIENT_HINT;
  return error.replace(/^Error:\s*/, "");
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
                placeholder="…apps.googleusercontent.com"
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
          <Button type="button" size="md" variant="secondary" disabled={busy} onClick={changeClient}>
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

function ProviderSignIn({ provider, mcp, id, onSaved }: {
  provider: OAuthProvider;
  mcp: UseMcpResult;
  id?: string;
  onSaved?: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const name = presets.find((preset) => preset.id === provider)?.name ?? provider;
  if (provider === "gmail" || provider === "drive") {
    return <GoogleConnect mcp={mcp} provider={provider} id={id} onSaved={onSaved} />;
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const target = String(new FormData(form).get("target") ?? "").trim();
    const pat = String(new FormData(form).get("pat") ?? "").trim();
    const gclient = String(new FormData(form).get("gclient") ?? "").trim();
    const patInput = form.elements.namedItem("pat");
    if (patInput instanceof HTMLInputElement) patInput.value = "";
    setBusy(true);
    setStatus(provider === "github" && pat ? "Connecting GitHub..." : "Finish signing in to " + name + " in your browser.");
    try {
      if (gclient && (provider === "gmail" || provider === "drive")) {
        await mcp.setGoogleClient(gclient);
      }
      const connection = provider === "github" && pat
        ? await mcp.connectGithubPat(pat)
        : await mcp.signIn(provider, id, target);
      setStatus("");
      onSaved?.(connection.id);
    } catch (error) {
      setStatus(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    try {
      await mcp.cancelSignIn();
    } catch (error) {
      setStatus(String(error));
    }
  }

  return (
    <form className="provider-form" onSubmit={signIn}>
      {provider === "paige" && <p className="connection-help">For your Operator account, open Operator sign-in first. Then return here to authorize Ask PAIGE in the same browser.</p>}
      {provider === "linear" && <p className="connection-help">Grant PAIGE Read and Write access to the Linear workspace you choose.</p>}
      {provider === "supabase" && <p className="connection-help">Authorize database and analytics read access in the browser. PAIGE will use the selected project and ask you to confirm SQL and migrations.</p>}
      {provider === "github" && <p className="connection-help">Connect with a fine-grained personal access token (read-only, scoped to the repos you choose). The token is stored protected on this device and never shown in chat. Or use browser sign-in for a single-repo session.</p>}
      {!id && provider === "github" && (
        <label>Personal access token (recommended)
          <input name="pat" type="password" autoComplete="off" spellCheck={false} placeholder="github_pat_..." disabled={busy} />
        </label>
      )}
      {!id && provider === "supabase" && (
        <label>Project reference<input name="target" required pattern="[a-z0-9]{20}" placeholder="20-character project reference" disabled={busy} /></label>
      )}

      {provider === "notion" && <p className="connection-help">
        Sign in to the Notion workspace that contains your chosen page. Use /notion in a chat to read that page and see its receipt.
      </p>}
      {!id && provider === "notion" && (
        <label>Notion page link or ID<input name="target" required placeholder="https://www.notion.so/..." spellCheck={false} disabled={busy} /></label>
      )}
      {!id && provider === "github" && (
        <label>Repository (browser sign-in only)<input name="target" placeholder="owner/repository" spellCheck={false} disabled={busy} /></label>
      )}
      <div className="provider-buttons">
        {provider === "paige" && <Button type="button" size="sm" disabled={busy} onClick={() => {
          void invoke("mcp_paige_operator_login").catch((error) => setStatus(String(error)));
        }}>Open Operator sign-in</Button>}
        <Button type="submit" size="sm" variant="primary" disabled={busy}>
          {busy ? "Connecting " + name + "..." : provider === "github" && !id ? "Connect GitHub" : id ? "Sign in again" : "Sign in with " + name}
        </Button>
        {busy && <Button type="button" size="sm" onClick={() => void cancel()}>Cancel</Button>}
      </div>
      {status && <p className="connection-help" role="status">{status}</p>}
    </form>
  );
}

function McpSetup({ mcp, onSaved }: {
  mcp: UseMcpResult;
  onSaved: (id: string) => void;
}) {
  const [transport, setTransport] = useState<"remote" | "stdio">("remote");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [savedAs, setSavedAs] = useState("");

  // Customer journey (Owner assignment 2026-12-26): the connection is named,
  // not administered. The internal id is DERIVED from the display name and
  // de-duplicated - the raw identifier is never a required customer field.
  function deriveId(name: string) {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)
      || "connector";
    return Date.now().toString(36) + "-" + base;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (field: string) => String(fields.get(field) ?? "").trim();
    const name = value("name");
    const id = deriveId(name);
    const token = value("token");
    const headerName = value("header");
    const tokenInput = form.elements.namedItem("token");
    if (tokenInput instanceof HTMLInputElement) tokenInput.value = "";
    setProblem("");
    setSavedAs("");
    setBusy(true);
    try {
      if (transport === "stdio") {
        await mcp.addStdio(id, name, value("command"), value("args").split(/\s+/).filter(Boolean), {}, true);
      } else {
        const authorization = headerName && token ? headerName + " " + token
          : token ? "Bearer " + token : undefined;
        await mcp.addRemote(id, name, value("url"), authorization, undefined, true);
      }
      setSavedAs(name);
      onSaved(id);
    } catch (e) {
      // Honest, actionable failure: show WHY, and say explicitly whether the
      // connector was saved so "saved" and "connected" are never conflated.
      setProblem(String(e).replace(/^Error:\s*/, "") || "The connector could not be reached.");
      setSavedAs("Saved but not connected - open it from the list to fix the details and retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="provider-form" onSubmit={submit}>
          <label>Transport
            <select value={transport} onChange={(event) => setTransport(event.target.value as "remote" | "stdio")}>
              <option value="remote">Remote server (HTTPS)</option>
              <option value="stdio">Local process</option>
            </select>
          </label>
          <label>Connector name<input name="name" required placeholder="Company Ticket System" /></label>
          {transport === "remote" ? (
            <label>Server URL<input name="url" type="url" placeholder="https://example.com/mcp" required /></label>
          ) : (
            <div className="provider-fields">
              <label>Command<input name="command" required placeholder="node" /></label>
              <label>Arguments<input name="args" placeholder="path\\to\\server.js" /></label>
            </div>
          )}
      {transport === "remote" && (
        <>
          <label>
            Authentication token (optional)
            <input name="token" type="password" autoComplete="off" spellCheck={false} />
          </label>
          <label>
            Header name (leave blank for Authorization: Bearer)
            <input name="header" type="text" placeholder="apikey" autoComplete="off" />
          </label>
        </>
      )}
      {problem && <p className="connection-error" role="alert">{problem}</p>}
      {savedAs && <p className="connection-help" role="status">{savedAs}</p>}
      <div className="provider-buttons">
        <Button type="submit" size="sm" variant="primary" disabled={busy}>
          {busy ? "Connecting…" : "Connect"}
        </Button>
      </div>
    </form>
  );
}
function GatewayKey({ label, onConnect }: { label: string; onConnect: (key: string) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("key");
    if (busy || !(input instanceof HTMLInputElement) || !input.value.trim()) return;
    const key = input.value.trim();
    input.value = "";
    setBusy(true);
    setError("");
    try {
      await onConnect(key);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="provider-form" onSubmit={submit}>
      <label>{label}<input name="key" type="password" autoComplete="off" required /></label>
      <div className="provider-buttons">
        <Button size="sm" type="submit" variant="primary" disabled={busy}>{busy ? "Verifying…" : "Connect"}</Button>
      </div>
      {error && <p className="connection-error" role="alert">{error}</p>}
    </form>
  );
}

export function ModelsConnections() {
  return hostAdapter.isNative ? <NativeModelsConnections /> : <HostedModelsConnections />;
}

function HostedModelsConnections() {
  const { status, statusFailure, receipts, refresh } = useAsk();

  return (
    <div className="models-connections">
      <div className="connection-toolbar">
        <p role="status">{statusFailure === "access" ? "This session can’t read model status."
          : statusFailure === "unavailable" ? "Model status is currently unavailable."
          : !status ? "Checking model status…"
          : status.catalog.length === 0 ? "No models are listed for this session." : `${status.catalog.length} model${status.catalog.length === 1 ? "" : "s"} listed`}</p>
        <Button type="button" size="sm" variant="ghost" onClick={() => void refresh()}>Refresh status</Button>
      </div>
      {status && status.catalog.length > 0 && <ul className="provider-list">
        {status.catalog.map((model) => <li className="connection-record" key={`${model.gateway}:${model.id}`}>
          <strong>{model.id}</strong>
          <span>{status.gateways.find((gateway) => gateway.gateway === model.gateway)?.label ?? model.gateway}</span>
        </li>)}
      </ul>}
      {receipts.length > 0 && <section className="provider-section" aria-labelledby="hosted-receipts">
        <h2 id="hosted-receipts">Recent receipts</h2>
        {receipts.slice(0, 12).map((receipt, index) => <details className="connection-receipt" key={`${receipt.timestamp}:${index}`}>
          <summary className="connection-record"><strong>{receipt.summary || receipt.tool}</strong><span>{receipt.outcome}</span></summary>
          <div className="connection-receipt-body">
            <p>{[receipt.model, receipt.gateway].filter(Boolean).join(" · ")}</p>
            {receipt.tool === "model_round" && <ModelRoundFacts event={receipt} />}
          </div>
        </details>)}
      </section>}
    </div>
  );
}

function NativeModelsConnections() {
  const ask = useAsk();
  const mcp = useMcp();
  const [view, setView] = useState<(typeof views)[number]>("Connections");
  const [open, setOpen] = useState<string | null>(null);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [gatewayFilter, setGatewayFilter] = useState("");
  const [checking, setChecking] = useState(false);
  const [receiptLimit, setReceiptLimit] = useState(12);
  const omniroute = ask.status?.gateways.find((gateway) => gateway.gateway === "omniroute");
  const openrouter = ask.status?.gateways.find((gateway) => gateway.gateway === "openrouter-direct");
  const sovereign = ask.status?.gateways.find((gateway) => gateway.gateway === "sovereign");
  const opencodeGo = ask.status?.gateways.find((gateway) => gateway.gateway === "opencode-go");
  const [goKey, setGoKey] = useState("");
  const [sovUrl, setSovUrl] = useState("");
  const [sovKey, setSovKey] = useState("");
  const catalog = ask.status?.catalog ?? [];
  const receipts = [...ask.receipts, ...mcp.receipts].sort((a, b) => receiptMillis(b.timestamp) - receiptMillis(a.timestamp));
  const registeredServers = mcp.servers.map((server) => ({ server, preset: serverPreset(server) }));
  // Single source for both the word and its tone: the derived six-state.
  const rowStatus = (g?: GatewayHealthLike) => g ? (ask.error && !ask.status ? "Status unavailable"
    : gatewayStateLabels[g.state ?? (g.reachable ? (g.authenticated ? "connected" : "needs_sign_in") : g.configured ? "configured_offline" : "not_configured")])
    : ask.status ? "Status unavailable" : "Checking…";
  const rowTone = (g?: GatewayHealthLike) => {
    if (!g) return "";
    const state = g.state ?? (g.reachable ? (g.authenticated ? "connected" : "needs_sign_in") : g.configured ? "configured_offline" : "not_configured");
    return `connection-${gatewayStateTones[state]}`;
  };
  type GatewayHealthLike = { state?: import("../types/ask").GatewayState; reachable: boolean; authenticated: boolean; configured?: boolean; detail: string };

  const gatewayName = (id: string) => ask.status?.gateways.find((gateway) => gateway.gateway === id)?.label ?? id;
  const gatewayOptions = [...new Set(catalog.map((model) => model.gateway))];
  const filteredModels = catalog.filter((model) => (!gatewayFilter || model.gateway === gatewayFilter)
    && catalogQuery.trim().toLowerCase().split(/\s+/).every((term) =>
      (model.id + " " + gatewayName(model.gateway)).toLowerCase().includes(term)));
  const defaultModel = ask.status?.selection === "manual" ? ask.status.manual_pin : ask.status ? "auto" : null;
  const refresh = async () => {
    setChecking(true);
    try { await Promise.all([ask.refresh(), mcp.refresh()]); }
    finally { setChecking(false); }
  };

  function disclosure(id: string, label: string, name: string) {
    return (
      <Button size="sm" aria-label={(open === id ? "Close" : label) + ", " + name} aria-expanded={open === id}
        onClick={() => setOpen(open === id ? null : id)}>{open === id ? "Close" : label}</Button>
    );
  }

  function savedRow(server: McpServerStatus, mark?: string, readOnly = false) {
    const status = server.state === "ready" ? "Connected" : server.state === "auth_needed" ? "Sign-in needed"
      : server.state === "unsupported" ? "Unsupported" : server.state === "error" ? "Connection failed"
      : server.state === "connecting" ? "Connecting…" : "Disconnected";
    const tone = server.state === "ready" ? "connection-ready"
      : server.state === "error" || server.state === "unsupported" ? "connection-offline"
      : server.state === "auth_needed" ? "connection-attention" : "";
    const id = "server:" + server.id;
    const description = readOnly ? "Read-only endpoint · " + server.display
      : server.oauth_provider ? "Browser sign-in · " + server.display : server.display;
    return (
      <ConnectionRow key={id} name={server.name} mark={mark}
        description={description} status={status}
        tone={tone} action={disclosure(id, server.state === "ready" || server.state === "connecting" ? "Manage" : "Fix connection", server.name)}>
        {open === id && <ServerDetails server={server} mcp={mcp} />}
      </ConnectionRow>
    );
  }

  return (
    <div className="models-connections">
      <div className="connection-toolbar">
      <nav className="connection-nav" aria-label="Models and connections views">
        {views.map((name) => (
          <button key={name} type="button" aria-pressed={view === name} onClick={() => { setView(name); setOpen(null); }}>{name}</button>
        ))}
      </nav>
      <Button type="button" size="sm" variant="ghost" disabled={checking || mcp.refreshing} onClick={() => void refresh()}>
        {checking || mcp.refreshing ? "Checking status…" : "Refresh status"}
      </Button>
      </div>
      {view === "Connections" && (
        <>
          <section className="provider-section" aria-labelledby="integration-providers">
            <header className="provider-section-header">
              <div>
                <h3 id="integration-providers">Integrations</h3>
                <p>Connect tools and workspaces to Ask PAIGE.</p>
              </div>
              {disclosure("custom", "Add custom server", "for MCP")}
            </header>
            <div className="provider-list">
              {presets.flatMap((preset) => {
                const saved = registeredServers.filter((entry) => entry.preset?.id === preset.id);
                const rows = saved.map(({ server, preset: connection }) => savedRow(server, preset.mark, connection?.readOnly));
                const configured = saved.some((entry) => entry.server.oauth_provider === preset.id);
                if (!configured) {
                  rows.push(
                    <ConnectionRow key={"setup:" + preset.id} {...preset} status={mcp.refreshing && !mcp.servers.length ? "Checking…" : mcp.error && !mcp.servers.length ? "Status unavailable" : "Not connected"}
                      action={disclosure(preset.id, saved.length ? "Set up browser sign-in" : "Connect", preset.name)}>
                      {open === preset.id && <ProviderSignIn provider={preset.id} mcp={mcp} onSaved={(id) => setOpen("server:" + id)} />}
                    </ConnectionRow>,
                  );
                }
                return rows;
              })}
              {registeredServers.filter((entry) => !entry.preset).map(({ server }) => savedRow(server))}
            </div>
            {open === "custom" && <div className="provider-custom"><McpSetup mcp={mcp} onSaved={(id) => setOpen("server:" + id)} /></div>}
            {mcp.error && <p className="connection-error" role="alert">{mcp.error}</p>}
          </section>

          <section className="provider-section" aria-labelledby="gateway-providers">
            <header className="provider-section-header">
              <div>
                <h3 id="gateway-providers">Model gateways</h3>
                <p>Choose where PAIGE sends model requests.</p>
              </div>
            </header>
            <div className="provider-list">
              <ConnectionRow name="OmniRoute" mark={omniMark} description="Preferred local gateway"
                status={rowStatus(omniroute)}
                tone={rowTone(omniroute)}
                action={disclosure("omni", omniroute?.reachable && !omniroute.authenticated ? "Add key" : "Manage", "OmniRoute")}>
                {open === "omni" && (
                  <>
                    <p className="provider-endpoint">http://127.0.0.1:20128/v1</p>
                    <p className="connection-help">{omniroute?.detail ?? "Checking the gateway…"}</p>
                    {omniroute?.authenticated
                      ? <Button size="sm" onClick={ask.disconnectOmniroute}>Disconnect</Button>
                      : <GatewayKey label="OmniRoute endpoint key" onConnect={ask.connectOmniroute} />}
                  </>
                )}
              </ConnectionRow>
              <ConnectionRow name="OpenRouter" mark={routerLightMark} darkMark={routerDarkMark} description="Alternate model gateway"
                status={rowStatus(openrouter)}
                tone={rowTone(openrouter)}
                action={disclosure("router", openrouter?.reachable && !openrouter.authenticated ? "Add key" : "Manage", "OpenRouter")}>

                {open === "router" && (
                  <>
                    {openrouter?.detail && <p className="connection-help">{openrouter.detail}</p>}
                    {ask.status?.openrouter_connected ? (
                      <>
                        <p className="connection-help">{openrouter?.catalog_count ?? 0} live models</p>
                        <Button size="sm" onClick={ask.disconnectOpenrouter}>Disconnect</Button>
                      </>
                    ) : <GatewayKey label="OpenRouter API key" onConnect={ask.connectOpenrouter} />}
                    {ask.error && <p className="connection-error" role="alert">{ask.error}</p>}
                  </>
                )}
              <ConnectionRow name="OpenCode Go" mark={opencodeMark}
                description="External coding-model subscription"
                status={rowStatus(opencodeGo)}
                tone={rowTone(opencodeGo)}
                action={disclosure("go", opencodeGo && !opencodeGo.authenticated ? "Connect" : "Manage", "OpenCode Go")}>
                {open === "go" && (
                  <>
                    <p className="connection-help">{opencodeGo?.detail
                      ?? "Go models are verified against your OpenCode console key before anything is stored."}</p>
                    <label className="connection-field"><span>OpenCode API key</span>
                      <input type="password" autoComplete="off" spellCheck={false} value={goKey}
                        onChange={(event) => setGoKey(event.target.value)} />
                    </label>
                    <Button size="sm" disabled={!goKey.trim()} onClick={async () => {
                      if (await ask.connectOpencodeGo(goKey.trim())) setGoKey("");
                    }}>Connect</Button>{" "}
                    {opencodeGo?.configured && <Button size="sm" onClick={ask.disconnectOpencodeGo}>Disconnect</Button>}
                    {opencodeGo?.authenticated && (
                      <label className="connection-field"><span>Include in PAIGE Auto (external cloud)</span>
                        <input type="checkbox" checked={!!ask.status?.opencode_go_in_auto}
                          onChange={(event) => void ask.setOpencodeGoAuto(event.target.checked)} />
                      </label>
                    )}
                    <small>Off by default: routing to an external provider is your explicit choice.
                      Pinned models work without Auto.</small>
                  </>
                )}
              </ConnectionRow>

              </ConnectionRow>              <ConnectionRow name="PAIGE Sovereign" mark={omniMark} description="Owner-operated inference node"
                status={rowStatus(sovereign)}
                tone={rowTone(sovereign)}
                action={disclosure("sovereign", sovereign && !sovereign.authenticated ? (sovereign.reachable ? "Connect" : "Retry") : "Manage", "PAIGE Sovereign")}>
                {open === "sovereign" && (
                  <>
                    <p className="connection-help">{sovereign?.detail || "Configure the node endpoint when you are ready."}</p>
                    <label className="connection-field"><span>Endpoint URL</span>
                      <input type="url" placeholder="https://node.example/v1 or http://127.0.0.1:8000/v1"
                        value={sovUrl} onChange={(event) => setSovUrl(event.target.value)} />
                    </label>
                    <label className="connection-field"><span>API key (optional)</span>
                      <input type="password" autoComplete="off" value={sovKey}
                        onChange={(event) => setSovKey(event.target.value)} />
                    </label>
                    <Button size="sm" disabled={!sovUrl.trim()} onClick={async () => {
                      if (await ask.connectSovereign(sovUrl.trim(), sovKey.trim() || null)) setSovKey("");
                    }}>Connect</Button>{" "}
                    {sovereign?.configured && <Button size="sm" onClick={ask.disconnectSovereign}>Disconnect</Button>}
                    <div className="sovereign-schedule">
                      <label><span>Daily availability window</span>
                        <input type="checkbox" checked={!!ask.status?.sovereign_window}
                          onChange={(event) => void ask.setSovereignWindow(event.target.checked,
                            ask.status?.sovereign_window?.start_hour ?? 10, ask.status?.sovereign_window?.end_hour ?? 22)} />
                      </label>
                      {ask.status?.sovereign_window && <>
                        <label><span>From</span>
                          <input type="number" min={0} max={23} value={ask.status.sovereign_window.start_hour}
                            onChange={(event) => void ask.setSovereignWindow(true,
                              Number(event.target.value) || 0, ask.status?.sovereign_window?.end_hour ?? 22)} />
                        </label>
                        <label><span>To</span>
                          <input type="number" min={0} max={23} value={ask.status.sovereign_window.end_hour}
                            onChange={(event) => void ask.setSovereignWindow(true,
                              ask.status?.sovereign_window?.start_hour ?? 10, Number(event.target.value) || 0)} />
                        </label>
                        <small>ET. Outside the window the node is stopped by schedule.</small>
                      </>}
                    </div>
                  </>
                )}
              </ConnectionRow>

            </div>
          </section>
        </>
      )}
      {view === "Models" && (
        <section className="provider-section">
          <div className="provider-section-header connection-default-model">
            <div>
              <h3>Default model</h3>
              <p>Chats use this setting until you choose a model in that chat.</p>
            </div>
            <ModelPicker status={ask.status} choice={defaultModel} disabled={!ask.status}
              onChange={(choice) => ask.setModelSelection(choice === "auto" ? "auto" : "manual", choice === "auto" ? null : choice)} />
          </div>
          {ask.error && <p className="connection-error" role="alert">{ask.error}</p>}
          <header className="provider-section-header"><h3>Qualified models</h3><span className="connection-status">{filteredModels.length} of {catalog.length}</span></header>
          {catalog.length > 0 && <div className="connection-catalog-controls">
            <input aria-label="Search models" type="search" placeholder="Search models or providers" value={catalogQuery}
              onChange={(event) => setCatalogQuery(event.target.value)} />
            <select aria-label="Filter by gateway" value={gatewayFilter} onChange={(event) => setGatewayFilter(event.target.value)}>
              <option value="">All gateways</option>
              {gatewayOptions.map((gateway) => <option key={gateway} value={gateway}>{gatewayName(gateway)}</option>)}
            </select>
          </div>}
          <div className="provider-list">
            {filteredModels.map((model) => (
              <div className="connection-record" key={model.gateway + "::" + model.id}>
                <code>{model.id}</code>
                <span>{gatewayName(model.gateway)} · Tier {model.coding_tier}/5 · {Math.round(model.context_bytes / 1024)} KB{model.tools && " · Tools"}</span>
              </div>
            ))}
            {!filteredModels.length && <p className="connection-record">{catalog.length ? "No models match these filters." : ask.status ? "Connect a model gateway to load its catalog." : ask.error ? "The model catalog is unavailable." : "Checking model gateways…"}</p>}
          </div>
        </section>
      )}
      {view === "Receipts" && (
        <section className="provider-section">
          <header className="provider-section-header"><h3>Recent receipts</h3><span className="connection-status">{Math.min(receiptLimit, receipts.length)} of {receipts.length}</span></header>
          <div className="provider-list">
            {receipts.slice(0, receiptLimit).map((receipt, index) => (
              <details className="connection-receipt" key={receipt.timestamp + ":" + index}>
                <summary className="connection-record">
                  <strong>{receipt.tool.replace(/_/g, " ")}</strong>
                  <span>{receipt.outcome.replace(/_/g, " ")} · {new Date(receiptMillis(receipt.timestamp))
                    .toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                </summary>
                <div className="connection-receipt-body">
                  <p>{receipt.summary}</p>
                  <small>{"connection_id" in receipt ? receipt.connection_id : [receipt.model, receipt.gateway].filter(Boolean).join(" · ")}</small>
                  {receipt.tool === "model_round" && <ModelRoundFacts event={receipt} />}
                </div>
              </details>
            ))}
            {!receipts.length && <p className="connection-record">Model and MCP receipts appear here after a request runs.</p>}
          </div>
          {receiptLimit < receipts.length && <Button size="sm" variant="ghost" onClick={() => setReceiptLimit((limit) => limit + 12)}>Show more receipts</Button>}
        </section>
      )}
    </div>
  );
}
