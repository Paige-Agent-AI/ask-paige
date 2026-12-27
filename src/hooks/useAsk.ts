import { useCallback, useEffect, useRef, useState } from "react";
import { hostAdapter, HostAdapterError } from "../adapter";
import { invoke, listen, type UnlistenFn } from "../adapter/core";
import { followAcceptedTurn, HOSTED_CONVERSATION_EVENT, type AcceptedTurn, type HostedConversationEvent, type HostedReply } from "../adapter/web";
import { guardHostedReply } from "../ask/hostedHistory";
import { hasRenderableModelStatus } from "../types/ask";
import type {
  AskReceipt,
  AskStatus,
  AskTurnStarted,
  ChatToolEvent,
  GatewayHealth,
  ModelCandidate,
  ModelSelection,
  ToolResultEvent,
} from "../types/ask";

import type { WorkflowRequest } from "../types/chats";

const hostedReplyErrors: Record<HostedConversationEvent["state"], string | null> = {
  FINAL: null,
  REFUSED: "PAIGE Cloud declined this request. Your message is saved — retry or rephrase.",
  WITHHELD: "PAIGE Cloud held this response pending confirmation. Your message is saved — reload to see the confirmed reply.",
  INTERRUPTED: "The PAIGE response was interrupted.",
  LIMIT_REACHED: "PAIGE’s free model capacity is temporarily exhausted. Your message is saved — try again shortly.",
  disconnected: "Reply updates disconnected. Refresh to check for a saved reply.",
};

export type AskMode = "plan" | "build";

export interface ComposerState {
  mode: AskMode;
  /** Hosted-only Temporary selection. Never the plan/build mode. */
  temporary?: boolean;
  attachments: string[];
  contextRefs: string[];
  workflow?: WorkflowRequest;
  skillId?: string;
  specialistHandle?: string;
  modelChoice: string | null; // "auto", a gateway-qualified model id, or the saved preference
}

export interface UseAskResult {
  status: AskStatus | null;
  statusFailure: "access" | "unavailable" | null;
  busy: boolean;
  error: string | null;
  clearError: () => void;
  cancelNotice: string | null;
  selection: ModelSelection | null;
  toolEvents: ChatToolEvent[];
  receipts: AskReceipt[];
  liveActivity: AskReceipt[];
  liveText: string;
  settledTurn: string | null;
  hostedReply: HostedReply | null;
  activeTurnId: string | null;
  send: (message: string, composer: ComposerState, chatId: string | null, expectedHostedScope?: string) => Promise<AskTurnStarted | null>;
  resume: (chatId: string, workspaceRoot?: string, useOpenrouterFree?: boolean, afterRestart?: boolean) => Promise<AskTurnStarted | null>;
  observeHostedReply: (turn: AcceptedTurn) => boolean;
  cancel: () => Promise<void>;
  refresh: () => Promise<void>;
  connectOpenrouter: (key: string) => Promise<boolean>;
  disconnectOpenrouter: () => Promise<void>;
  connectOmniroute: (key: string) => Promise<void>;
  disconnectOmniroute: () => Promise<void>;
  connectSovereign: (url: string, key: string | null) => Promise<boolean>;
  disconnectSovereign: () => Promise<void>;
  setReasoningLevel: (level: string) => Promise<void>;
  connectOpencodeGo: (key: string) => Promise<boolean>;
  disconnectOpencodeGo: () => Promise<void>;
  setOpencodeGoAuto: (enabled: boolean) => Promise<void>;
  setSovereignWindow: (enabled: boolean, startHour: number, endHour: number) => Promise<void>;
  setModelSelection: (selection: "auto" | "manual", pin: string | null) => Promise<void>;
}

export function useAsk(): UseAskResult {
  const [status, setStatus] = useState<AskStatus | null>(null);
  const [statusFailure, setStatusFailure] = useState<UseAskResult["statusFailure"]>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clearError = useCallback(() => setError(null), []);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  const [selection, setSelection] = useState<ModelSelection | null>(null);
  const [toolEvents, setToolEvents] = useState<ChatToolEvent[]>([]);
  const [receipts, setReceipts] = useState<AskReceipt[]>([]);
  const [liveActivity, setLiveActivity] = useState<AskReceipt[]>([]);
  const [liveText, setLiveText] = useState("");
  const [settledTurn, setSettledTurn] = useState<string | null>(null);
  const [hostedReply, setHostedReply] = useState<HostedReply | null>(null);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const turnRef = useRef<string | null>(null);
  const earlyEvents = useRef<Array<(turnId: string) => void> | null>(null);
  const listenersReady = useRef<Promise<void> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await invoke<AskStatus>("ask_status");
      if (!hasRenderableModelStatus(s)) throw new Error("Invalid model status.");
      if (!hostAdapter.isNative && (!s.gateways.some((gateway) => gateway.gateway === "paige_cloud"
        && gateway.reachable === true && gateway.authenticated === true)
        || !s.catalog.some((model) => model.gateway === "paige_cloud" && model.id.trim()))) {
        throw new Error("The PAIGE Cloud model route is unavailable.");
      }
      setStatus(s);
      setStatusFailure(null);
    } catch (e) {
      if (hostAdapter.isNative) {
        setError("Gateway probe failed: " + String(e));
      } else {
        setStatus(null);
        setStatusFailure(e instanceof HostAdapterError && e.code === "UNAUTHORIZED" ? "access" : "unavailable");
      }
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const subs: UnlistenFn[] = [];
    async function subscribe<T extends { turn_id: string }>(name: string, accept: (payload: T) => void) {
      const unsubscribe = await listen<T>(name, ({ payload }) => {
        if (!mounted) return;
        if (!payload?.turn_id) return;
        if (payload.turn_id === turnRef.current) accept(payload);
        else earlyEvents.current?.push((turnId) => {
          if (turnRef.current === turnId && payload.turn_id === turnId) accept(payload);
        });
      });
      if (mounted) subs.push(unsubscribe);
      else unsubscribe();
    }
    const settle = (id: string) => {
      setSettledTurn(id);
      setBusy(false);
      turnRef.current = null;
      setActiveTurnId(null);
    };
    const subscriptions = [
      subscribe<{ turn_id: string; text: string }>("ask-delta", (payload) => {
        if (typeof payload.text === "string") setLiveText((previous) => previous + payload.text);
      }),
      subscribe<{ turn_id: string; tool: string }>("ask-tool-start", (payload) => {
        setToolEvents((prev) => [...prev, { tool: payload.tool, ok: true, summary: "Started", timestamp: Date.now() }]);
      }),
      subscribe<ToolResultEvent>("ask-tool-result", (payload) => {
        setToolEvents((prev) => [...prev, { tool: payload.tool, ok: payload.ok, summary: payload.summary, timestamp: Date.now() }]);
      }),
      subscribe<AskReceipt>("ask-activity", (payload) => {
        setLiveActivity((previous) => [...previous, payload]);
      }),
    ];
    if (hostAdapter.isNative) {
      subscriptions.push(
        subscribe<{ turn_id: string }>("ask-done", (payload) => settle(payload.turn_id)),
        subscribe<{ turn_id: string; message: string; reply_saved?: boolean }>("ask-error", (payload) => {
          setError(payload.reply_saved ? null : payload.message);
          settle(payload.turn_id);
        }),
      );
    } else {
      subscriptions.push(subscribe<HostedConversationEvent>(HOSTED_CONVERSATION_EVENT, (payload) => {
        setError(hostedReplyErrors[payload.state]);
        if (payload.state !== "disconnected") {
          guardHostedReply(payload, payload);
          setHostedReply(payload);
        }
        settle(payload.turn_id);
      }));
    }
    listenersReady.current = Promise.all(subscriptions).then(() => {});
    void listenersReady.current.catch(() => {});
    return () => {
      mounted = false;
      subs.forEach((unsubscribe) => unsubscribe());
    };
  }, []);

  useEffect(() => {
    refresh();
    void invoke<AskReceipt[]>("ask_receipts").then(setReceipts).catch(() => {});
  }, [refresh]);

  const start = useCallback(
    async (invokeTurn: () => Promise<AskTurnStarted>): Promise<AskTurnStarted | null> => {
      if (turnRef.current || earlyEvents.current) return null;
      earlyEvents.current = [];
      setBusy(true);
      setError(null);
      setCancelNotice(null);
      setSettledTurn(null);
      setHostedReply(null);
      setToolEvents([]);
      setLiveActivity([]);
      setLiveText("");
      try {
        await listenersReady.current;
        const started = await invokeTurn();
        if (!hostAdapter.isNative && started.chat_id) {
          guardHostedReply({ chat_id: started.chat_id, turn_id: started.turn_id });
        }
        turnRef.current = started.turn_id;
        setActiveTurnId(started.turn_id);
        setSelection(started.selection ?? null);
        earlyEvents.current.forEach((replay) => replay(started.turn_id));
        return started;
      } catch (e) {
        setBusy(false);
        setError(String(e));
        return null;
      } finally {
        earlyEvents.current = null;
      }
    },
    [],
  );

  const send = useCallback(
    (message: string, composer: ComposerState, chatId: string | null, expectedHostedScope?: string) => start(() => invoke<AskTurnStarted>("ask_send", {
      ...(expectedHostedScope === undefined ? {} : { expectedHostedScope }),
      request: {
        message, mode: composer.mode, attachments: composer.attachments.map((path) => ({ path })),
        context_refs: composer.contextRefs, chat_id: chatId, persist_chat: true, model_choice: composer.modelChoice,
        workflow: composer.workflow, skill_id: composer.skillId, specialist_handle: composer.specialistHandle,
        // Hosted Temporary is an explicit selection; the desktop envelope keeps
        // its plan/build mode and never receives this field.
        ...(!hostAdapter.isNative && composer.temporary === true ? { temporary: true } : {}),
      },
    })),
    [start],
  );

  const resume = useCallback(
    (chatId: string, workspaceRoot?: string, useOpenrouterFree?: boolean, afterRestart?: boolean) => start(() =>
      invoke<AskTurnStarted>("ask_resume", { chatId, workspaceRoot, useOpenrouterFree, afterRestart })),
    [start],
  );

  const cancel = useCallback(async () => {
    if (!turnRef.current) return;
    try {
      const out = await invoke<{ cancelled?: boolean }>("ask_cancel", { turnId: turnRef.current });
      // Completion already won the atomic race: report cancellation as too late.
      setCancelNotice(out && out.cancelled === false
        ? "The reply had already completed — cancellation was too late." : null);
    } catch {
      /* non-fatal */
    }
  }, []);

  const observeHostedReply = useCallback((turn: AcceptedTurn) => {
    if (hostAdapter.isNative || turnRef.current || earlyEvents.current) return false;
    turnRef.current = turn.turn_id;
    setActiveTurnId(turn.turn_id);
    setBusy(true);
    void listenersReady.current?.then(() => {
      if (turnRef.current === turn.turn_id) followAcceptedTurn(turn);
    }, () => {
      if (turnRef.current !== turn.turn_id) return;
      turnRef.current = null;
      setActiveTurnId(null);
      setBusy(false);
      setError(hostedReplyErrors.disconnected);
      setSettledTurn(turn.turn_id);
    });
    return true;
  }, []);

  const connectOpenrouter = useCallback(
    async (key: string) => {
      try {
        const s = (await invoke("ask_connect_openrouter", { key })) as AskStatus;
        setStatus(s);
        return true;
      } catch (e) {
        setError(String(e));
        return false;
      }
    },
    [],
  );

  const disconnectOpenrouter = useCallback(async () => {
    try {
      const s = (await invoke("ask_disconnect_openrouter")) as AskStatus;
      setStatus(s);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const connectOmniroute = useCallback(
    async (key: string) => {
      try {
        const s = (await invoke("ask_connect_omniroute", { key })) as AskStatus;
        setStatus(s);
      } catch (e) {
        setError(String(e));
        throw e;
      }
    },
    [],
  );

  const disconnectOmniroute = useCallback(async () => {
    try {
      const s = (await invoke("ask_disconnect_omniroute")) as AskStatus;
      setStatus(s);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const connectSovereign = useCallback(
    async (url: string, key: string | null) => {
      try {
        // Verify-before-store is enforced backend-side; a rejection throws and
        // nothing is saved. Resolves true when the endpoint was accepted.
        const s = (await invoke("ask_connect_sovereign", { url, key })) as AskStatus;
        setStatus(s);
        return true;
      } catch (e) {
        setError(String(e));
        return false;
      }
    },
    [],
  );

  const disconnectSovereign = useCallback(async () => {
    try {
      const s = (await invoke("ask_disconnect_sovereign")) as AskStatus;
      setStatus(s);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const setReasoningLevel = useCallback(async (level: string) => {
    try {
      await invoke("ask_set_reasoning_level", { level });
      const s = (await invoke("ask_status")) as AskStatus;
      setStatus(s);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const setSovereignWindow = useCallback(async (enabled: boolean, startHour: number, endHour: number) => {
    try {
      await invoke("ask_set_sovereign_window", { enabled, startHour, endHour });
      const s = (await invoke("ask_status")) as AskStatus;
      setStatus(s);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const connectOpencodeGo = useCallback(async (key: string) => {
    try {
      // Verify-before-store runs backend-side; rejection throws and stores
      // nothing. Resolves true only when the Go subscription was confirmed.
      const s = (await invoke("ask_connect_opencode_go", { key })) as AskStatus;
      setStatus(s);
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  }, []);

  const disconnectOpencodeGo = useCallback(async () => {
    try {
      const s = (await invoke("ask_disconnect_opencode_go")) as AskStatus;
      setStatus(s);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const setOpencodeGoAuto = useCallback(async (enabled: boolean) => {
    try {
      await invoke("ask_set_opencode_go_auto", { enabled });
      const s = (await invoke("ask_status")) as AskStatus;
      setStatus(s);
    } catch (e) {
      setError(String(e));
    }
  }, []);


  const setModelSelection = useCallback(
    async (sel: "auto" | "manual", pin: string | null) => {
      try {
        await invoke("ask_set_model_selection", { selection: sel, manualPin: pin });
        setStatus((current) => current && { ...current, selection: sel, manual_pin: pin });
      } catch (e) {
        setError(String(e));
      }
    },
    [],
  );

  return {
    status,
    statusFailure,
    busy,
    error,
    clearError,
    cancelNotice,
    selection,
    toolEvents,
    receipts,
    liveActivity,
    liveText,
    settledTurn,
    hostedReply,
    activeTurnId,
    send,
    resume,
    observeHostedReply,
    cancel,
    refresh,
    connectOpenrouter,
    disconnectOpenrouter,
    connectOmniroute,
    connectSovereign,
    disconnectSovereign,
    setReasoningLevel,
    connectOpencodeGo,
    disconnectOpencodeGo,
    setOpencodeGoAuto,
    setSovereignWindow,
    disconnectOmniroute,
    setModelSelection,
  };
}

export type { AskStatus, AskReceipt, GatewayHealth, ModelCandidate };
