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
 * ask_send, ask_resume, ask_cancel) and args are filtered to the fields
 * the receiver admits. Commands without a qualified receiver contract —
 * chat_new/chat_search, desktop-local broker/terminal/MCP capabilities —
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

/**
 * Map a desktop (Tauri) invoke payload to the hosted receiver args.
 * Pure and exported for verification:
 *  - ask_send: unwrap the nested `{ request: {...} }` envelope and admit
 *    only { chatId, message } (chat_id -> chatId; null chatId = new chat).
 *    Richer desktop fields (mode, attachments, context_refs, model_choice,
 *    workflow, skill_id, specialist_handle) are not admitted by the
 *    recovered receiver and must not be forwarded — the receiver rejects
 *    unknown arg fields before dispatch. They await a receiver contract
 *    extension; desktop/Tauri is unaffected.
 *  - ask_resume: { chatId } only (chat_id accepted as input alias).
 *  - ask_cancel: { turnId } (turn_id accepted as input alias).
 *  - chat_select: { id } when present.
 *  - chat_list / ask_status / ask_receipts: {}.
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
  return {};
}

/** Commands admitted by the recovered hosted receiver (no others forward). */
const HOSTED_COMMANDS = new Set([
  "chat_list", "chat_select",
  "ask_send", "ask_resume", "ask_cancel", "ask_status", "ask_receipts",
]);

function idempotencyKey(): string {
  const cryptoObject = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoObject && typeof cryptoObject.randomUUID === "function") {
    return cryptoObject.randomUUID();
  }
  return `web-${Date.now()}-${Math.floor(Math.random() * 0xffffffff).toString(16)}`;
}

// --- Singleton SSE demux -------------------------------------------------
// useAsk subscribes to five named events. One EventSource to the receiver
// events route serves all of them; payloads keep their original shape
// ({ turn_id, ... }) and are delivered as { payload } like Tauri listen.
// The receiver replays scoped events and honors Last-Event-ID on reconnect
// (handled internally by EventSource). The stream closes when the last
// subscriber unsubscribes, and is recreated on the next subscription.

type PayloadHandler = (e: { payload: unknown }) => void;

const eventSubscribers = new Map<string, Set<PayloadHandler>>();
const attachedEvents = new Set<string>();
let eventSource: EventSource | null = null;

function attachEvent(source: EventSource, name: string): void {
  source.addEventListener(name, (event: MessageEvent) => {
    let payload: unknown = event.data;
    try {
      payload = JSON.parse(String(event.data));
    } catch {
      /* non-JSON event data: deliver the raw string as the payload */
    }
    eventSubscribers.get(name)?.forEach((handler) => {
      try {
        handler({ payload });
      } catch {
        /* a throwing subscriber must not break delivery to the others */
      }
    });
  });
}

function ensureEventSource(): EventSource {
  if (typeof EventSource === "undefined") {
    throw new HostAdapterError("FAILED", "This browser does not support EventSource streaming.");
  }
  if (eventSource && eventSource.readyState !== EventSource.CLOSED) return eventSource;
  const source = new EventSource(EVENTS_PATH, { withCredentials: true });
  eventSource = source;
  attachedEvents.forEach((name) => attachEvent(source, name));
  return source;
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
    let response: Response;
    try {
      response = await fetch(COMMANDS_PATH, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey(),
        },
        credentials: "include",
        body: JSON.stringify({ command: cmd, args: toHostedArgs(cmd, args) }),
      });
    } catch {
      throw new HostAdapterError("FAILED", `Could not reach PAIGE Cloud for "${cmd}".`, cmd);
    }
    if (!response.ok) {
      let detail = `PAIGE Cloud returned HTTP ${response.status} for "${cmd}".`;
      try {
        const payload = (await response.json()) as { error?: unknown; message?: unknown };
        const text = typeof payload.error === "string" ? payload.error : typeof payload.message === "string" ? payload.message : "";
        if (text) detail = text;
      } catch {
        /* non-JSON error body: keep the status detail */
      }
      throw new HostAdapterError(
        response.status === 401 || response.status === 403 ? "UNAUTHORIZED" : "FAILED",
        detail,
        cmd,
      );
    }
    if (response.status === 204 || response.status === 205) return undefined as T;
    const text = await response.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new HostAdapterError("FAILED", `PAIGE Cloud returned a non-JSON response for "${cmd}".`, cmd);
    }
  },

  async listen(event: string, handler: (e: { payload: unknown }) => void): Promise<() => void> {
    const source = ensureEventSource();
    let subscribers = eventSubscribers.get(event);
    if (!subscribers) {
      subscribers = new Set();
      eventSubscribers.set(event, subscribers);
    }
    subscribers.add(handler);
    if (!attachedEvents.has(event)) {
      attachedEvents.add(event);
      attachEvent(source, event);
    }
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(handler);
      if (!subscribers.size) eventSubscribers.delete(event);
      if (!eventSubscribers.size) {
        attachedEvents.clear();
        if (eventSource === source) {
          source.close();
          eventSource = null;
        }
      }
    };
  },

  getCurrentWebview() {
    return getCurrentWebview();
  },

  isNative: false,
  isTauri: () => false,
};
