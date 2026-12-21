import { useEffect, useRef, useState } from "react";
import { Button } from "../components/Button";
import { MemoryConsent } from "./MemoryConsent";
import { memoryRequest } from "./memoryRequest";

const kinds = { preference: "Preference", decision: "Decision", commitment: "Commitment", open_loop: "Unfinished work", known_context: "Project note" } as const;
type Kind = keyof typeof kinds;
type Item = { kind?: Kind; id: string; intent?: string; scope: string; content: string; updatedAt: string; source: string; application: string; reason: string };
type Inventory = { version: 1; resolution?: "completed" | "closed_without_effect"; nextCursor?: string;
  items: Item[]; scopes: { id: string; label: string; writable?: boolean }[] };
type Form = { kind?: Kind; action: "save" | "correct" | "forget"; scope: string; content: string; item?: Item };

type Pending = { operation: Form["action"]; scope: string; intent: string; id?: string; updatedAt?: string };
const keyFor = (account: string) => "ask.memory.pending.v1." + account;
function readPending(account: string): Pending | null {
  const raw = localStorage.getItem(keyFor(account));
  if (!raw) return null;
  const item = JSON.parse(raw);
  if (!item || !["save","correct","forget"].includes(item.operation) || typeof item.scope !== "string" ||
      typeof item.intent !== "string" || (item.operation !== "save" &&
      (typeof item.id !== "string" || typeof item.updatedAt !== "string"))) throw new Error("reference-unavailable");
  return item;
}
async function reserveChange(account: string, pending: Pending) {
  if (!navigator.locks) throw new Error("reference-unavailable");
  try {
    await navigator.locks.request(keyFor(account), () => {
      if (readPending(account)) throw new Error("pending");
      // Only opaque references survive a reload. Never persist the text or a credential.
      localStorage.setItem(keyFor(account), JSON.stringify(pending));
    });
  } catch (error) {
    if (error instanceof Error && error.message === "pending") throw error;
    throw new Error("reference-unavailable");
  }
}
async function clearChange(account: string, intent: string) {
  await navigator.locks.request(keyFor(account), () => {
    if (readPending(account)?.intent === intent) localStorage.removeItem(keyFor(account));
  });
}

async function readView(account: string, action: Record<string, unknown>, signal: AbortSignal): Promise<Inventory> {
  const response = await memoryRequest(account, action, signal);
  if (response.status === 202) throw new Error("pending");
  if (!response.ok && response.headers.get("X-Ask-Workspace-Account") === account && typeof action.intent === "string") {
    const rejection = await response.clone().json().catch(() => ({}));
    const receipt = rejection?.receipt;
    if (receipt?.state === "closed_without_effect" && receipt.intent === action.intent &&
        receipt.operation === action.action && receipt.scope === action.scope &&
        receipt.id === action.id && receipt.updatedAt === action.updatedAt) throw new Error("not-applied");
  }
  if (response.status === 401 || response.status === 403) throw new Error("denied");
  if (!response.ok || response.headers.get("X-Ask-Workspace-Account") !== account) throw new Error("unavailable");
  const result = await response.json();
  if (result.version !== 1 || !Array.isArray(result.items) || !Array.isArray(result.scopes) ||
      (result.nextCursor !== undefined && typeof result.nextCursor !== "string")) throw new Error("unavailable");
  if (action.action === "reconcile" && result.settledIntent !== action.intent) throw new Error("pending");
  return result;
}

export function MemorySettings({ account }: { account: string | null }) {
  const [view, setView] = useState<Inventory | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [pendingCheck, setPendingCheck] = useState(false);
  const editing = useRef(false);
  const discarded = useRef(false);
  editing.current = form !== null;
  const submitting = useRef(false);
  const active = useRef<AbortController | null>(null);
  const firstLoaded = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const cancel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (form?.action === "forget") cancel.current?.querySelector("button")?.focus();
    else if (form) input.current?.focus();
  }, [form?.action, form?.item?.id]);
  useEffect(() => {
    if (!firstLoaded.current) return;
    document.getElementById("saved-memory-" + firstLoaded.current)?.focus();
    firstLoaded.current = null;
  }, [view]);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (editing.current && !submitting.current) discarded.current = true;
      submitting.current = false;
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      setView(null); setForm(null); setStatus(""); setBusy(false);
      if (!account || document.hidden) return;
      setBusy(true);
      try {
        const pending = readPending(account);
        setPendingCheck(!!pending);
        const result = await readView(account, pending ? { action: "reconcile", ...pending } : { action: "list" }, controller.signal);
        if (!alive || controller.signal.aborted) return;
        if (pending) await clearChange(account, pending.intent);
        if (!alive || controller.signal.aborted) return;
        setView(result); setPendingCheck(false);
        if (pending) setStatus(result.resolution === "closed_without_effect" ? "Your last change did not take effect." : "Your last change was confirmed.");
        else if (discarded.current) setStatus("Your unsaved edit was cleared when the workspace rechecked access.");
        discarded.current = false;
      } catch (error) {
        if (!alive || controller.signal.aborted) return;
        const code = error instanceof Error ? error.message : "";
        if (code === "denied") setStatus("Saved memories are unavailable for this session.");
        else if (code === "pending") setStatus("Your last change is still unconfirmed. Check again before making another change.");
        else setStatus("Cross-chat memory is unavailable in this workspace.");
      } finally { if (alive && !controller.signal.aborted) setBusy(false); }
    };
    void load();
    const changedElsewhere = (event: StorageEvent) => {
      if (account && event.key === keyFor(account) && !submitting.current) void load();
    };
    document.addEventListener("visibilitychange", load);
    window.addEventListener("storage", changedElsewhere);
    return () => {
      alive = false; active.current?.abort();
      document.removeEventListener("visibilitychange", load); window.removeEventListener("storage", changedElsewhere);
    };
  }, [account, reload]);
  function openForm(next: Form) { setStatus(""); setForm(next); }
  const loadMore = async () => {
    if (!account || !view?.nextCursor || form || busy) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true); setStatus("");
    try {
      const page = await readView(account, { action: "list", cursor: view.nextCursor }, controller.signal);
      if (controller.signal.aborted) return;
      if (JSON.stringify(page.scopes) !== JSON.stringify(view.scopes)) {
        setReload(current => current + 1);
        return;
      }
      const items = new Map(view.items.map(item => [item.id, item]));
      firstLoaded.current = page.items.find(item => !items.has(item.id))?.id ?? null;
      for (const item of page.items) items.set(item.id, item);
      setView({ ...page, items: Array.from(items.values()) });
      setStatus(page.nextCursor ? "More saved memories loaded." : "All saved memories loaded.");
      if (!page.nextCursor && !firstLoaded.current) heading.current?.focus();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof Error && error.message === "denied") {
        setView(null);
        setStatus("Saved memories are unavailable for this session.");
      } else setStatus("Couldn’t load more saved memories. Try again.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const submit = async () => {
    if (!account || !form || busy || submitting.current || !view || !active.current || active.current.signal.aborted) return;
    submitting.current = true;
    const action = form.action;
    const command = { action, scope: form.scope, intent: crypto.randomUUID(),
      ...(form.item ? { id: form.item.id, updatedAt: form.item.updatedAt } : {}),
      ...(form.item?.intent ? { itemIntent: form.item.intent } : {}),
      ...(action === "forget" ? {} : { content: form.content.trim(), ...(form.kind ? { kind: form.kind } : {}) }) };
    active.current.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true); setStatus("");
    try {
      await reserveChange(account, { operation: action, scope: form.scope, intent: command.intent,
        ...(form.item ? { id: form.item.id, updatedAt: form.item.updatedAt } : {}) });
      if (controller.signal.aborted) {
        await clearChange(account, command.intent);
        return;
      }
      setPendingCheck(true);
      const result = await readView(account, command, controller.signal);
      await clearChange(account, command.intent);
      if (controller.signal.aborted) return;
      setPendingCheck(false);
      setView(result); setForm(null);
      setStatus(action === "forget" ? "Removed from saved memories." : "Memory saved.");
      heading.current?.focus();
    } catch (error) {
      if (controller.signal.aborted) return;
      setView(null); setForm(null);
      const code = error instanceof Error ? error.message : "";
      if (code === "not-applied") {
        await clearChange(account, command.intent);
        setPendingCheck(false); setStatus("This change did not take effect. Check availability to edit again.");
      } else if (code === "reference-unavailable") {
        setStatus("Your browser couldn’t keep a recovery reference. This change was not sent.");
      } else {
        setPendingCheck(true);
        setStatus("Your last change is unconfirmed. Check its status before making another change.");
      }
    } finally {
      if (!controller.signal.aborted) { submitting.current = false; setBusy(false); }
    }
  };
  const writableScopes = view?.scopes.filter(scope => scope.writable !== false) ?? [];
  return <section className="settings-section" aria-labelledby="settings-memory">
    <div className="settings-section-title">
      <h2 id="settings-memory" ref={heading} tabIndex={-1}>Memory</h2>
      <p>Choose what PAIGE may use in future conversations.</p>
    </div>
    <div className="settings-scope-body memory-management">
      {account && <MemoryConsent account={account} onSaved={() => setReload(n => n + 1)} />}
      <h3>Saved memories</h3>
      <p role="status">{status || (busy ? "Checking saved memories…" : !account ? "Saved memories are unavailable on this device." :
        !form && view?.items.length === 0 && !view.nextCursor ? "You haven’t saved any memories here." : "")}</p>
      {account && !busy && !view && <div><Button size="sm" onClick={() => setReload(n => n + 1)}>{pendingCheck ? "Check last change" : "Check availability"}</Button></div>}
      {view && !form && <>
        {view.items.map(item => <article className="memory-item" key={item.id} id={"saved-memory-" + item.id} tabIndex={-1}>
          <p>{item.content}</p>
          <small>{item.kind && kinds[item.kind] ? kinds[item.kind] + " · " : ""}{view.scopes.find(s => s.id === item.scope)?.label} · {item.application}</small>
          <details><summary>Why does PAIGE remember this?</summary>
            <p>{item.reason}</p><p>Source · {item.source}</p>
            <p>Updated <time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleString()}</time></p>
          </details>
          <div className="settings-scope-actions">
            {writableScopes.some(scope => scope.id === item.scope) &&
              <Button size="sm" disabled={busy} onClick={() => openForm({ action: "correct", item, kind: item.kind, content: item.content, scope: item.scope })}>Correct</Button>}
            <Button size="sm" disabled={busy} onClick={() => openForm({ action: "forget", item, content: item.content, scope: item.scope })}>Forget</Button>
          </div>
        </article>)}
        {view.nextCursor && <div><Button size="sm" disabled={busy} onClick={() => void loadMore()}>Load more saved memories</Button></div>}
        {writableScopes.length > 0 && <div><Button size="sm" disabled={busy} onClick={() => openForm({
          action: "save", kind: "preference", scope: writableScopes[0].id, content: "" })}>Add a memory</Button></div>}
      </>}
      {form && view && <form onSubmit={e => { e.preventDefault(); void submit(); }}>
        {form.action === "forget" ? <><h3>Forget this memory?</h3><p>{form.content}</p>
          <p>PAIGE will stop recalling it as a saved memory. Its original conversation or source keeps its own history.</p></> :
          <>{form.action === "save" && <><label htmlFor="memory-kind">Remember as</label>
              <select id="memory-kind" value={form.kind} disabled={busy} onChange={e => setForm({ ...form, kind: e.target.value as Kind })}>
                {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></>}
            <label htmlFor="memory-text">What should PAIGE remember?</label>
            <textarea id="memory-text" placeholder={form.kind === "decision" ? "What did you decide, and why?" : undefined} ref={input} value={form.content} maxLength={500} required
              disabled={busy} onChange={e => setForm({ ...form, content: e.target.value })}/>
            {form.action === "save" ? <><label htmlFor="memory-scope">Use within</label>
              <select id="memory-scope" value={form.scope} disabled={busy} onChange={e => setForm({ ...form, scope: e.target.value })}>
                {writableScopes.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select></> : <p>Use within {view.scopes.find(s => s.id === form.scope)?.label}.</p>}
          </>}
        <div className="settings-scope-actions" ref={cancel}>
          <Button type="button" size="sm" disabled={busy} onClick={() => { setForm(null); heading.current?.focus(); }}>Cancel</Button>
          <Button type="submit" size="sm" variant={form.action === "forget" ? "danger" : "primary"}
            disabled={busy || (form.action !== "forget" && !form.content.trim())}>
            {form.action === "forget" ? "Confirm forget" : "Save memory"}
          </Button>
        </div>
      </form>}
    </div>
  </section>;
}
