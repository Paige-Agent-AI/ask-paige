/**
 * Web/Cloud implementation of the PAIGE host adapter.
 *
 * This adapter targets the PAIGE Cloud hosted-application receiver on the
 * same origin as the served bundle (ANT-168/169/176):
 *   - POST /api/ask/v1/commands  { command, args } with an Idempotency-Key
 *   - GET  /api/ask/v1/events    Server-Sent Events (one demuxed stream)
 *
 * URLs are same-origin relative on purpose: the identical bundle runs on
 * any customer domain the Cloud receiver serves, and the HttpOnly
 * __Host-paige_cloud_session cookie rides same-origin requests via
 * credentials: "include". JavaScript never reads the cookie and sends no
 * Authorization/apikey headers. There is no build-time cloud URL override:
 * a cross-origin or absolute base would silently break receiver origin
 * admission, so the adapter cannot express one.
 *
 * The qualified command set mirrors the recovered Cloud receiver exactly
 * (hosted-ask-transport: ask_status, ask_receipts, chat_list, chat_select,
 * ask_send, ask_resume, ask_cancel, engineering_work_read) and args are
 * filtered to the fields the receiver admits. Commands without a qualified
 * receiver contract — chat_new/chat_search and desktop-local broker/terminal/MCP —
 * throw HostAdapterError("UNAVAILABLE") honestly instead of fabricating
 * a hosted path. Client-side adapter selection is never authorization,
 * identity, or execution authority: the Cloud receiver authenticates and
 * scopes every dispatch.
 *
 * Browser file selection and browser drag-drop are implemented through
 * appropriate browser APIs (HTML input[type=file], DragEvent) behind
 * qualified content-access contracts — they are not routed to Tauri.
 */

import { HostAdapter, BrowserDragDropHandlers } from "./index";

/**
 * Capability state returned when a command is not qualified for Cloud.
 * Callers must inspect this before attempting any operation.
 */
export class HostAdapterError extends Error {
  constructor(
    public readonly code: "UNAVAILABLE" | "UNAUTHORIZED" | "FAILED",
    message: string,
    public readonly command?: string,
    public readonly httpStatus?: number,
  ) {
    super(message);
    this.name = "HostAdapterError";
  }
}

/**
 * Browser-native drag-drop handlers using standard DragEvent APIs.
 * No Tauri webview dependency. Subscribers handle paths as browser FileList
 * references or DataTransfer items, subject to qualified content-access.
 */
export interface BrowserDragDrop {
  onDragOver?: (e: DragEvent) => void;
  onDragLeave?: (e: DragEvent) => void;
  onDrop?: (e: DragEvent) => void;
}

/**
 * Register browser drag-drop handlers on a given element. Returns an
 * unsubscribe function. No Tauri webview events are involved.
 */
export function registerBrowserDragDrop(
  element: HTMLElement,
  handlers: BrowserDragDropHandlers,
): () => void {
  const onDragOver = (e: DragEvent) => { e.preventDefault(); handlers.onDragOver?.(e); };
  const onDragLeave = (e: DragEvent) => { e.preventDefault(); handlers.onDragLeave?.(e); };
  const onDrop = (e: DragEvent) => { e.preventDefault(); handlers.onDrop?.(e); };

  element.addEventListener("dragover", onDragOver);
  element.addEventListener("dragleave", onDragLeave);
  element.addEventListener("drop", onDrop);

  return () => {
    element.removeEventListener("dragover", onDragOver);
    element.removeEventListener("dragleave", onDragLeave);
    element.removeEventListener("drop", onDrop);
  };
}

/**
 * Web drag-drop: browser-native. Returns a handle compatible with the
 * Tauri path so Attachments.tsx compiles identically on web.
 * Actual subscription goes through registerBrowserDragDrop().
 */
export function getCurrentWebview() {
  return {
    onDragDropEvent: (_cb: (e: { payload: { paths: string[]; type: string; position: { x: number; y: number } } }) => void) => Promise.resolve(() => {}),
  };
}

/** Same-origin hosted receiver routes (recovered Cloud transport contract). */
const COMMANDS_PATH = "/api/ask/v1/commands";
const EVENTS_PATH = "/api/ask/v1/events";
export const originalId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * Map a desktop (Tauri) invoke payload to the hosted receiver args.
 * Pure and exported for verification:
 *  - ask_send: unwrap the nested `{ request: {...} }` envelope and admit
 *    only { chatId, message, mode? } (chat_id -> chatId; null chatId = new chat).
 *    `mode` is the hosted Temporary selection only: it is forwarded as the
 *    exact literal "temporary" when the request carries the explicit
 *    `temporary: true` flag, and is never derived from the desktop
 *    plan/build `mode`. Other desktop fields (attachments, context_refs,
 *    model_choice, workflow, skill_id, specialist_handle) are not admitted
 *    by the recovered receiver and must not be forwarded.
 *  - ask_resume: { chatId } only (chat_id accepted as input alias).
 *  - ask_cancel: { turnId } (turn_id accepted as input alias).
 *  - chat_select: { id } when present.
 *  - chat_list / ask_status / ask_receipts: {}.
 *  - engineering_work_read: { operationId } only.
 */
export function toHostedArgs(cmd: string, args: unknown): Record<string, unknown> {
  const obj: Record<string, unknown> =
    args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  if (cmd === "ask_send") {
    const req: Record<string, unknown> =
      obj.request && typeof obj.request === "object"
        ? (obj.request as Record<string, unknown>)
        : obj;
    const out: Record<string, unknown> = {};
    if ("message" in req) out.message = req.message;
    if ("chatId" in req) out.chatId = req.chatId;
    else if ("chat_id" in req) out.chatId = req.chat_id;
    // Hosted Temporary is an explicit selection, never the plan/build mode.
    if (req.temporary === true) out.mode = "temporary";
    return out;
  }
  if (cmd === "ask_resume") {
    const out: Record<string, unknown> = {};
    if ("chatId" in obj) out.chatId = obj.chatId;
    else if ("chat_id" in obj) out.chatId = obj.chat_id;
    return out;
  }
  if (cmd === "ask_cancel") {
    const out: Record<string, unknown> = {};
    if ("turnId" in obj) out.turnId = obj.turnId;
    else if ("turn_id" in obj) out.turnId = obj.turn_id;
    return out;
  }
  if (cmd === "chat_select") {
    const out: Record<string, unknown> = {};
    if ("id" in obj) out.id = obj.id;
    return out;
  }
  if (cmd === "engineering_work_read") return { operationId: obj.operationId };
  return {};
}

/** Commands admitted by the recovered hosted receiver (no others forward). */
const HOSTED_COMMANDS = new Set([
  "chat_list", "chat_select",
  "ask_send", "ask_resume", "ask_cancel", "ask_status", "ask_receipts",
  "engineering_work_read",
]);

function idempotencyKey(): string {
  const cryptoObject = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoObject && typeof cryptoObject.randomUUID === "function") {
    return cryptoObject.randomUUID();
  }
  return `web-${Date.now()}-${Math.floor(Math.random() * 0xffffffff).toString(16)}`;
}

interface PendingHostedSend {
  chatId: string | null;
  bodyHash: string;
  key: string;
}

const conversationScopeHeader = "X-Paige-Conversation-Scope";
const conversationModeHeader = "x-ask-conversation-mode";
const conversationScopePattern = /^[0-9a-f]{64}$/;
const pendingSendStorage = "paige.hosted.pending-sends.v2";
const pendingSends = new Map<string, PendingHostedSend[]>();
let verifiedSendScope: string | null = null;
let historyReadVersion = 0;
let verifiedScopeVersion = 0;

/**
 * Server-resolved mode of conversations opened in this tab. The mode is read
 * from the authenticated chat_select response header, never inferred from what
 * the client sent, and holds no message text. It is cleared with the verified
 * account scope.
 */
const hostedChatModes = new Map<string, "standard" | "temporary">();

export function getHostedChatMode(chatId: string | null | undefined): "standard" | "temporary" | null {
  return chatId ? hostedChatModes.get(chatId) ?? null : null;
}

function rememberHostedChatMode(chatId: unknown, header: string | null): void {
  if (typeof chatId !== "string" || !originalId.test(chatId)) return;
  if (header === "temporary") hostedChatModes.set(chatId, "temporary");
  else if (header === null) hostedChatModes.set(chatId, "standard");
  // An unrecognized mode is not guessed: the last server fact stays.
}

function forgetVerifiedScope(): void {
  verifiedSendScope = null;
  hostedChatModes.clear();
}

function readPendingSends(scope: string): PendingHostedSend[] {
  const cached = pendingSends.get(scope);
  if (cached) return cached;
  let entries: PendingHostedSend[] = [];
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(`${pendingSendStorage}.${scope}`) ?? "null");
    if (Array.isArray(value)) {
      entries = value.filter((item) => item &&
        (item.chatId === null || (typeof item.chatId === "string" && originalId.test(item.chatId))) &&
        typeof item.bodyHash === "string" && /^[0-9a-f]{64}$/.test(item.bodyHash) &&
        typeof item.key === "string" && originalId.test(item.key));
    }
  } catch {
    // In-memory recovery still applies if the browser disables session storage.
  }
  pendingSends.set(scope, entries);
  return entries;
}

function writePendingSends(scope: string, value: PendingHostedSend[]): void {
  pendingSends.set(scope, value);
  const storageKey = `${pendingSendStorage}.${scope}`;
  try {
    if (value.length) sessionStorage.setItem(storageKey, JSON.stringify(value));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // Use the same key for a retry within the current page.
  }
}

export function hasVerifiedHostedSendScope(): boolean {
  return verifiedSendScope !== null;
}

export function getHostedConversationScope(): string | null {
  return verifiedSendScope;
}

export function hasPendingHostedSend(chatId: string | null): boolean {
  return verifiedSendScope !== null && readPendingSends(verifiedSendScope).some((send) => send.chatId === chatId);
}

export function startNewHostedDraft(): void {
  const scope = verifiedSendScope;
  if (scope && hasPendingHostedSend(null)) writePendingSends(scope, readPendingSends(scope).filter((send) => send.chatId !== null));
}

async function pendingSendKey(scope: string, chatId: string | null, body: string): Promise<string> {
  // Keep the exact wire payload bound without storing the message text in the tab.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const bodyHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const entries = readPendingSends(scope);
  const previous = entries.find((send) => send.chatId === chatId && send.bodyHash === bodyHash);
  if (previous) return previous.key;
  const key = crypto.randomUUID();
  writePendingSends(scope, [...entries, { chatId, bodyHash, key }]);
  return key;
}

function hostedErrorDetail(payload: unknown, fallback: string): string {
  const detail = payload as { error?: unknown; message?: unknown } | null | undefined;
  const error = typeof detail?.error === "string" ? detail.error : "";
  if (error === "original_refusal") return "PAIGE Cloud declined this request. Your message is saved — retry or rephrase.";
  if (error === "answer_required") return "PAIGE needs your input before this work can continue.";
  return error || (typeof detail?.message === "string" ? detail.message : "") || fallback;
}

export const HOSTED_CONVERSATION_EVENT = "hosted-conversation";
const terminalStates = ["FINAL", "REFUSED", "WITHHELD", "INTERRUPTED", "LIMIT_REACHED"] as const;
type TerminalState = (typeof terminalStates)[number];

export interface AcceptedTurn {
  turn_id: string; // Original accepted intent, distinct from an original assistant row.
  chat_id: string;
}

export type HostedReply = AcceptedTurn & { state: TerminalState; rowId: string };
export type HostedConversationEvent = HostedReply | (AcceptedTurn & { state: "disconnected" });

type PayloadHandler = (e: { payload: unknown }) => void;

const eventSubscribers = new Map<string, Set<PayloadHandler>>();
const attachedEvents = new Set<string>(); // Names attached to the current EventSource.
const turnEvents = new Set([HOSTED_CONVERSATION_EVENT, "ask-delta", "ask-tool-start", "ask-tool-result", "ask-activity"]);
let eventSource: EventSource | null = null;
let pendingTurn: AcceptedTurn | null = null;

function deliver(name: string, payload: unknown): void {
  eventSubscribers.get(name)?.forEach((handler) => {
    try {
      handler({ payload });
    } catch {
      /* a throwing subscriber must not break delivery to the others */
    }
  });
}

function closeEventSource(): void {
  eventSource?.close();
  eventSource = null;
  attachedEvents.clear();
}

function finishTurn(outcome: HostedConversationEvent): void {
  pendingTurn = null;
  closeEventSource();
  deliver(HOSTED_CONVERSATION_EVENT, outcome);
}

function attachEvent(source: EventSource, name: string): void {
  if (attachedEvents.has(name)) return;
  attachedEvents.add(name);
  if (name === HOSTED_CONVERSATION_EVENT) {
    for (const state of terminalStates) {
      source.addEventListener(state, (event: MessageEvent) => {
        if (source !== eventSource || !pendingTurn) return;
        let record: { role?: string; turn_id?: string; thread_id?: string; interactive_intent_id?: string } | null;
        try {
          record = JSON.parse(event.data);
        } catch {
          return;
        }
        if (record?.role !== "assistant" || !originalId.test(event.lastEventId) || record.turn_id !== event.lastEventId
          || (record.thread_id !== undefined && record.thread_id !== pendingTurn.chat_id)
          || record.interactive_intent_id !== pendingTurn.turn_id) return;
        finishTurn({ ...pendingTurn, state, rowId: record.turn_id });
      });
    }
    return;
  }
  source.addEventListener(name, (event: MessageEvent) => {
    if (source !== eventSource) return;
    let payload: unknown = event.data;
    try {
      payload = JSON.parse(String(event.data));
    } catch {
      /* non-JSON event data: deliver the raw string as the payload */
    }
    deliver(name, payload);
  });
}

function ensureEventSource(): EventSource {
  if (typeof EventSource === "undefined") {
    throw new HostAdapterError("FAILED", "This browser does not support EventSource streaming.");
  }
  if (eventSource && eventSource.readyState !== EventSource.CLOSED) return eventSource;
  closeEventSource();
  const path = pendingTurn ? `${EVENTS_PATH}?${new URLSearchParams({
    chat_id: pendingTurn.chat_id, intent_id: pendingTurn.turn_id,
  })}` : EVENTS_PATH;
  const source = new EventSource(path, { withCredentials: true });
  eventSource = source;
  eventSubscribers.forEach((_handlers, name) => attachEvent(source, name));
  source.addEventListener("error", () => {
    // A finite successful page reconnects natively with its original cursor.
    if (source === eventSource && pendingTurn && source.readyState === EventSource.CLOSED) {
      finishTurn({ ...pendingTurn, state: "disconnected" });
    }
  });
  return source;
}

export function followAcceptedTurn(turn: AcceptedTurn): void {
  if (!eventSubscribers.has(HOSTED_CONVERSATION_EVENT)) return;
  // A new acceptance can select a new original thread. A fresh source cannot
  // apply a prior thread's Last-Event-ID to it. Subsequent page replays use
  // the browser's normal cursor until the matching original row lands.
  closeEventSource();
  pendingTurn = turn;
  try {
    ensureEventSource();
  } catch {
    finishTurn({ ...turn, state: "disconnected" });
  }
}

/** Web/Cloud implementation of the PAIGE host adapter. */
export const webHostAdapter: HostAdapter = {
  async invoke<T>(cmd: string, args?: unknown): Promise<T> {
    if (!HOSTED_COMMANDS.has(cmd)) {
      // Honest capability state: commands outside the recovered receiver's
      // admitted set (incl. chat_new/chat_search, broker/terminal/MCP and
      // provider-connection commands) have no qualified hosted contract.
      throw new HostAdapterError(
        "UNAVAILABLE",
        `Cloud command "${cmd}" is not yet qualified against PAIGE Cloud. Coordinate actual versioned contracts through ANT-169/176 before use.`,
        cmd,
      );
    }
    const hostedArgs = toHostedArgs(cmd, args);
    const readSavedWork = cmd === "engineering_work_read";
    if (readSavedWork && (typeof hostedArgs.operationId !== "string" || !originalId.test(hostedArgs.operationId))) {
      throw new HostAdapterError("FAILED", "This Work link is invalid.", cmd);
    }
    const body = JSON.stringify({ command: cmd, args: hostedArgs });
    const chatId = hostedArgs.chatId ?? null;
    const sendScope = cmd === "ask_send" ? verifiedSendScope : null;
    const selectionScope = cmd === "chat_select" ? verifiedSendScope : null;
    const selectionScopeVersion = verifiedScopeVersion;
    if (cmd === "ask_send" && !sendScope) {
      throw new HostAdapterError("UNAUTHORIZED", "Reload conversations to verify this workspace before sending.", cmd);
    }
    if (cmd === "ask_send" && args && typeof args === "object" && "expectedHostedScope" in args
      && args.expectedHostedScope !== sendScope) {
      throw new HostAdapterError("UNAUTHORIZED", "Your account changed. Return to the original workspace to open this draft.", cmd);
    }
    const key = sendScope && (chatId === null || (typeof chatId === "string" && originalId.test(chatId)))
      ? await pendingSendKey(sendScope, chatId, body)
      : idempotencyKey();
    if (sendScope && sendScope !== verifiedSendScope) {
      throw new HostAdapterError("UNAUTHORIZED", "Your account changed. Reload to continue with the current workspace.", cmd);
    }
    const headers: Record<string, string> = { "Content-Type": "application/json", "Idempotency-Key": key };
    // The receiver can compare this opaque scope with the current account before dispatch.
    if (sendScope) headers[conversationScopeHeader] = sendScope;
    const historyRead = cmd === "chat_list" ? ++historyReadVersion : null;
    const rememberHistoryScope = (scope: string | null = null) => {
      if (historyRead !== historyReadVersion) return;
      const next = scope && conversationScopePattern.test(scope) ? scope : null;
      // A different account scope makes earlier conversation modes stale.
      if (next !== verifiedSendScope) hostedChatModes.clear();
      verifiedSendScope = next;
      if (next) verifiedScopeVersion++;
    };
    let response: Response;
    try {
      response = await fetch(COMMANDS_PATH, {
        method: "POST",
        headers,
        credentials: "include",
        body,
        ...(readSavedWork ? { cache: "no-store", redirect: "error" } : {}),
      });
    } catch {
      rememberHistoryScope();
      throw new HostAdapterError("FAILED", `Could not reach PAIGE Cloud for "${cmd}".`, cmd);
    }
    if (!response.ok) {
      rememberHistoryScope();
      const unauthorized = response.status === 401 || response.status === 403;
      // A denied reopen invalidates its cached modes too. A late denial must
      // not discard a scope verified by a completed newer history read.
      if (unauthorized && ((sendScope && verifiedSendScope === sendScope)
        || (selectionScope && verifiedSendScope === selectionScope
          && selectionScopeVersion === verifiedScopeVersion))) {
        forgetVerifiedScope();
        // Preserve the send fence. A reopen denial allows a pending history
        // response to verify scope again without restoring the rejected mode.
        if (sendScope) historyReadVersion++;
      }
      let detail = `PAIGE Cloud returned HTTP ${response.status} for "${cmd}".`;
      let refusal = "";
      try {
        const payload = await response.json() as { error?: unknown } | null;
        if (payload && typeof payload.error === "string") refusal = payload.error;
        detail = hostedErrorDetail(payload, detail);
      } catch {
        /* non-JSON error body: keep the status detail */
      }
      if (cmd === "ask_send" && sendScope) {
        if (refusal === "operation_state_unavailable") {
          // The server holds this operation but nothing is recoverable: drop
          // the claim so the user's explicit resubmission creates a genuinely
          // new operation instead of silently re-inferring the old one.
          writePendingSends(sendScope, readPendingSends(sendScope).filter((send) => send.key !== key));
        }
        // "turn_not_saved" (held or uncertain) keeps the same key: the retry
        // reconciles the original operation without a second model call.
      }
      throw new HostAdapterError(
        unauthorized ? "UNAUTHORIZED" : "FAILED",
        detail,
        cmd,
        response.status,
      );
    }
    if (readSavedWork && (response.status !== 200 || response.redirected)) {
      throw new HostAdapterError("FAILED", "The saved Work could not be verified.", cmd, response.status);
    }
    let payload: unknown;
    try {
      const text = await response.text();
      payload = text ? JSON.parse(text) : undefined;
    } catch {
      rememberHistoryScope();
      throw new HostAdapterError("FAILED", `PAIGE Cloud returned an incomplete or non-JSON response for "${cmd}".`, cmd);
    }
    if (historyRead !== null) rememberHistoryScope(response.status === 200 && Array.isArray(payload)
      ? response.headers.get(conversationScopeHeader) : null);
    if (cmd === "chat_select" && response.status === 200) {
      rememberHostedChatMode(hostedArgs.id, response.headers.get(conversationModeHeader));
    }
    if (cmd === "ask_send" || cmd === "ask_resume") {
      const receipt = payload as Partial<AcceptedTurn & { turnId: unknown; error: unknown; mode: unknown }> | null | undefined;
      const requestedMode = cmd === "ask_send" && hostedArgs.mode === "temporary" ? "temporary" : undefined;
      const receiptMode = cmd === "ask_send" ? receipt?.mode : undefined;
      if (response.status !== 202 || receipt?.error != null
        || typeof receipt?.turn_id !== "string" || !originalId.test(receipt.turn_id)
        || typeof receipt.chat_id !== "string" || !originalId.test(receipt.chat_id)
        || (receipt.turnId !== undefined && receipt.turnId !== receipt.turn_id)
        || (receiptMode !== undefined && receiptMode !== "temporary")
        || (requestedMode === "temporary" && receiptMode !== "temporary")
        || (requestedMode === undefined && receiptMode !== undefined)
        || (typeof hostedArgs.chatId === "string" && receipt.chat_id !== hostedArgs.chatId)) {
        throw new HostAdapterError("FAILED", hostedErrorDetail(payload, "PAIGE Cloud did not confirm that this turn started."), cmd);
      }
      if (requestedMode === "temporary") hostedChatModes.set(receipt.chat_id, "temporary");
      if (sendScope) writePendingSends(sendScope, readPendingSends(sendScope).filter((send) => send.key !== key));
      followAcceptedTurn({ turn_id: receipt.turn_id, chat_id: receipt.chat_id });
    }
    return payload as T;
  },

  async listen(event: string, handler: (e: { payload: unknown }) => void): Promise<() => void> {
    // Ask only needs the original event feed after a turn is accepted. Avoid
    // paging an empty or idle conversation on every Preview tab.
    const source = turnEvents.has(event) ? eventSource : ensureEventSource();
    let subscribers = eventSubscribers.get(event);
    if (!subscribers) {
      subscribers = new Set();
      eventSubscribers.set(event, subscribers);
    }
    subscribers.add(handler);
    if (source) attachEvent(source, event);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(handler);
      if (!subscribers.size) eventSubscribers.delete(event);
      if (!eventSubscribers.size || (event === HOSTED_CONVERSATION_EVENT && !subscribers.size && pendingTurn)) {
        pendingTurn = null;
        closeEventSource();
      }
    };
  },

  getCurrentWebview() {
    return getCurrentWebview();
  },

  isNative: false,
  isTauri: () => false,
};
