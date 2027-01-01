import { notificationWindow, type Notice, type Report } from "../ask/activityProjection";
import { useMemo, useCallback, useEffect, useRef, useState } from "react";
import { hostAdapter, HostAdapterError } from "../adapter";
import { invoke, listen, type UnlistenFn } from "../adapter/core";
import { followAcceptedTurn, HOSTED_CONVERSATION_EVENT, type AcceptedTurn, type HostedConversationEvent, type HostedReply } from "../adapter/web";
import { guardHostedReply } from "../ask/hostedHistory";
import { discoverPickerRoutes, pickerRoutes, replacePickerRoute, scopedProviderStatus, type ConnectionStatusRoute, type PickerRoute } from "../ask/pickerDiscovery";
import { confirmsComposerSend } from "../ask/nativeComposerDraft";
import { hasRenderableModelStatus } from "../types/ask";
import type {
  AskReceipt,
  AskStatus,
  AskTurnStarted,
  GatewayHealth,
  ModelCandidate,
  ModelSelection,
  ToolResultEvent,
} from "../types/ask";

import type { WorkflowRequest } from "../types/chats";

const hostedReplyErrors: Record<HostedConversationEvent["state"], string | null> = {
  FINAL: null,
  REFUSED: "PAIGE Cloud declined this request. Your message is saved â€” retry or rephrase.",
  WITHHELD: "PAIGE Cloud held this response pending confirmation. Your message is saved â€” reload to see the confirmed reply.",
  INTERRUPTED: "The PAIGE response was interrupted.",
  LIMIT_REACHED: "PAIGEâ€™s free model capacity is temporarily exhausted. Your message is saved â€” try again shortly.",
  disconnected: "Reply updates disconnected. Refresh to check for a saved reply.",
};

export type AskMode = "plan" | "build";

export interface ComposerState {
  messageOnly?: boolean;
  explicitBuild?: boolean;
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
  refreshingModels: boolean;
  checkingModelRoutes: readonly PickerRoute[];
  refreshPicker: (force?: boolean, includeAccountCatalog?: boolean) => Promise<void>;
  statusFailure: "access" | "unavailable" | null;
  busy: boolean;
  error: string | null;
  clearError: () => void;
  cancelNotice: string | null;
  selection: ModelSelection | null;
  toolEvents: Report[];
  activity: Notice[];
  receipts: AskReceipt[];
  liveActivity: AskReceipt[];
  liveText: string;
  settledTurn: string | null;
  hostedReply: HostedReply | null;
  activeTurnId: string | null;
  phase: {turn_id: string; summary: string} | null;
  stopping: boolean;
  send: (message: string, composer: ComposerState, chatId: string | null, expectedHostedScope?: string, expectedRoot?: string | null, composerRevision?: string) => Promise<AskTurnStarted | null>;
  resume: (chatId: string, workspaceRoot?: string, useOpenrouterFree?: boolean, afterRestart?: boolean, toModel?: string) => Promise<AskTurnStarted | null>;
  observeHostedReply: (turn: AcceptedTurn) => boolean;
  cancel: () => Promise<void>;
  refresh: (allConnections?: boolean) => Promise<void>;
  refreshIfStale: (maxAgeMs?: number) => Promise<void>;
  connectOpenrouter: (key: string) => Promise<boolean>;
  disconnectOpenrouter: () => Promise<void>;
  sovereignError: string | null;
  connectSovereign: (url: string, key: string | null) => Promise<boolean>;
  disconnectSovereign: () => Promise<void>;
  setReasoningLevel: (level: string) => Promise<void>;
  connectOpencodeGo: (key: string) => Promise<boolean>;
  disconnectOpencodeGo: () => Promise<void>;
  setOpencodeGoAuto: (enabled: false) => Promise<void>;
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
  const [activity, setActivity] = useState<Notice[]>([]);
  const toolEvents = useMemo(() => activity.flatMap(a => "report" in a ? [a.report] : []), [activity]);
  const [receipts, setReceipts] = useState<AskReceipt[]>([]);
  const liveActivity = useMemo(() => activity.flatMap(a => "receipt" in a ? [a.receipt] : []), [activity]);
  const [liveText, setLiveText] = useState("");
  // Only public answer deltas enter this buffer. Tool input and raw receipts
  // are never treated as narration. Reset before accepting a new turn.
  const answerRound = useRef("");
  const [settledTurn, setSettledTurn] = useState<string | null>(null);
  const [hostedReply, setHostedReply] = useState<HostedReply | null>(null);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const turnRef = useRef<string | null>(null);
  const attemptRef = useRef<string | null>(null);
  const activeChats = useRef<Set<string>>(new Set());
  // attempt id (or turn id for untagged hosted turns) -> owning chat key and turn
  const activeAttempts = useRef<Map<string, {key: string; turnId: string}>>(new Map());
  const [phase, setPhase] = useState<UseAskResult["phase"]>(null);
  const [stopping, setStopping] = useState(false);
  const pendingSend = useRef<{request: string; preparing?: string; attempt?: string; turn?: string; started?: boolean; stop: boolean; signalled?: string} | null>(null);
  const signalStop = useCallback(async (id: string, attempt?: string | null) => {
    const pending = pendingSend.current;
    if (pending?.signalled === id) return;
    if (pending) pending.signalled = id;
    const current = () => pending ? pendingSend.current === pending : (turnRef.current === id && (!attempt || attemptRef.current === attempt));
    try {
      const result = await invoke<{cancelled?: boolean}>("ask_cancel", {turnId: id, attemptId: attempt ?? attemptRef.current ?? null});
      if (current() && result?.cancelled === false) {
        setStopping(false);
        setCancelNotice("The reply already finished.");
      }
    } catch {
      if (current()) {
        if (pending) pending.signalled = undefined;
        setStopping(false);
        setCancelNotice("Couldn\u2019t confirm cancellation. You can try again.");
      }
    }
  }, []);
  const earlyEvents = useRef<Array<(turnId: string) => void> | null>(null);
  const listenersReady = useRef<Promise<void> | null>(null);

  const [sovereignError, setSovereignError] = useState<string | null>(null);
  const refreshId = useRef(0);
  const connectionRequests = useRef<Partial<Record<ConnectionStatusRoute, number>>>({});
  const connectionObservations = useRef<Partial<Record<ConnectionStatusRoute, number>>>({});
  const connectionInventoryRevision = useRef(0);
  const activeConnections = useRef(new Set<ConnectionStatusRoute>());
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [checkingModelRoutes, setCheckingModelRoutes] = useState<readonly PickerRoute[]>([]);
  const pickerEpoch = useRef<number | null>(null);
  const pickerStatusAt = useRef(0);
  const verifiedStoredRoutes = useRef(false);
  // Ignore probes started before a settings update. A preference response
  // changes only that value, never the previously verified catalog.
  const acceptModelChange = useCallback((change: AskStatus | Partial<Pick<AskStatus, "opencode_go_in_auto" | "reasoning_level">>) => {
    ++refreshId.current;
    pickerEpoch.current = null;
    pickerStatusAt.current = 0;
    setCheckingModelRoutes([]);
    setRefreshingModels(false);
    if ("gateways" in change) {
      setStatus(change);
      setStatusFailure(null);
    } else {
      setStatus(current => current && { ...current, ...change });
    }
  }, []);
  // Freshness, not re-dialling: opening or switching chats must not churn healthy connections, so
     // callers ask for status only when the cached copy has actually aged out (Owner direction
     // 2026-12-28, connection lifecycle S-2).
     const statusAt = useRef(0);
     const refresh = useCallback(async (allConnections = false) => {
    if (!allConnections && pickerEpoch.current !== null) return;
    const id = ++refreshId.current;
    const connectionRevision = connectionInventoryRevision.current;
    const fresh = () => id === refreshId.current && connectionRevision === connectionInventoryRevision.current
      && activeConnections.current.size === 0;
    pickerEpoch.current = null;
    pickerStatusAt.current = 0;
    setCheckingModelRoutes([]);
    setRefreshingModels(allConnections && hostAdapter.isNative);
    try {
      const s = await invoke<AskStatus>(allConnections && hostAdapter.isNative ? "ask_probe" : "ask_status");
      if (!fresh()) return;
      if (!hasRenderableModelStatus(s)) throw new Error("Invalid model status.");
      if (!hostAdapter.isNative && (!s.gateways.some((gateway) => gateway.gateway === "paige_cloud"
        && gateway.reachable === true && gateway.authenticated === true)
        || !s.catalog.some((model) => model.gateway === "paige_cloud" && model.id.trim()))) {
        throw new Error("The PAIGE Cloud model route is unavailable.");
      }
      if (allConnections && hostAdapter.isNative) setSovereignError(null);
      setStatus(current => fresh() ? s : current);
      setStatusFailure(null);
      statusAt.current = Date.now();
    } catch (e) {
      if (!fresh()) return;
      if (hostAdapter.isNative) {
        // Preserve the last explicit pin. A status failure is not a failed chat turn.
        setStatusFailure("unavailable");
      } else {
        setStatus(null);
        setStatusFailure(e instanceof HostAdapterError && e.code === "UNAUTHORIZED" ? "access" : "unavailable");
      }
    } finally {
      if (id === refreshId.current) setRefreshingModels(false);
    }
  }, []);

  const accountCatalogRequest = useRef<string | null>(null);
  const openRouterPickerProbe = useRef<{
    id: number;
    observed: number | undefined;
    requested: boolean;
    connected: boolean;
  } | null>(null);
  const refreshOpenRouterListing = useCallback((id: number, observed: number | undefined) => {
    const route = "openrouter-direct";
    const token = String(id) + ":" + String(observed);
    const usable = () => refreshId.current === id && !activeConnections.current.has(route)
      && observed === connectionObservations.current[route];
    if (!usable() || accountCatalogRequest.current === token) return;
    accountCatalogRequest.current = token;
    void invoke<AskStatus>("ask_probe_picker_route", { route, accountCatalog: true })
      .then(value => {
        const listing = scopedProviderStatus(route, value).openrouter_discovery;
        setStatus(current => usable() && current?.openrouter_connected
          ? { ...current, openrouter_discovery: listing } : current);
      })
      .catch(() => { /* Existing eligible choices remain usable if discovery is unavailable. */ })
      .finally(() => {
        if (accountCatalogRequest.current === token) accountCatalogRequest.current = null;
      });
  }, []);

  const routerConnected = status?.openrouter_connected;
  const routerListing = status?.openrouter_discovery;
  const refreshPicker = useCallback(async (force = true, includeAccountCatalog = false) => {
    if (!hostAdapter.isNative) return;
    if (pickerEpoch.current !== null) {
      const active = openRouterPickerProbe.current;
      if (includeAccountCatalog && active && !active.requested) {
        active.requested = true;
        if (active.connected) refreshOpenRouterListing(active.id, active.observed);
      }
      return;
    }
    if (!force && Date.now() - pickerStatusAt.current < 60_000) {
      if (includeAccountCatalog && routerConnected && routerListing === undefined) {
        refreshOpenRouterListing(refreshId.current, connectionObservations.current["openrouter-direct"]);
      }
      return;
    }

    const id = ++refreshId.current;
    pickerEpoch.current = id;
    const requested = { ...connectionObservations.current };
    const catalogProbe = { id, observed: requested["openrouter-direct"],
      requested: includeAccountCatalog, connected: false };
    openRouterPickerProbe.current = catalogProbe;
    verifiedStoredRoutes.current = true;
    setRefreshingModels(true);
    setCheckingModelRoutes(pickerRoutes);
    setStatusFailure(null);
    let answered = false;
    let checked = false;

    try {
      await discoverPickerRoutes(route => invoke<AskStatus>("ask_probe_picker_route", { route }), (route, observation) => {
        if (refreshId.current !== id) return;
        const usable = () => refreshId.current === id && !activeConnections.current.has(route)
          && requested[route] === connectionObservations.current[route];
        if (usable()) {
          checked = true;
          answered ||= observation !== null;
          setStatus(current => usable() ? replacePickerRoute(current, route, observation) : current);
          if (route === "openrouter-direct" && observation?.openrouter_connected) {
            catalogProbe.connected = true;
            if (catalogProbe.requested) refreshOpenRouterListing(id, catalogProbe.observed);
          }
        }
        setCheckingModelRoutes(current => refreshId.current === id
          ? current.filter(checking => checking !== route) : current);
      });
    } finally {
      if (openRouterPickerProbe.current === catalogProbe) openRouterPickerProbe.current = null;
      if (refreshId.current === id) {
        pickerEpoch.current = null;
        setCheckingModelRoutes([]);
        setRefreshingModels(false);
        if (answered) {
          pickerStatusAt.current = Date.now();
          statusAt.current = pickerStatusAt.current;
        } else if (checked) {
          setStatusFailure("unavailable");
        }
      }
    }
  }, [refreshOpenRouterListing, routerConnected, routerListing]);

  const refreshIfStale = useCallback(async (maxAgeMs = 120_000) => {
    // A missing status is not merely an old one: always probe when we have never had one.
    if (statusAt.current !== 0 && Date.now() - statusAt.current <= maxAgeMs) return;
    if (pickerStatusAt.current !== 0) await refreshPicker();
    else await refresh();
  }, [refresh, refreshPicker]);

  useEffect(() => {
    let mounted = true;
    const observed = notificationWindow();
    const subs: UnlistenFn[] = [];
    async function subscribe<T extends { turn_id: string; attempt?: string }>(name: string, accept: (payload: T, current: boolean) => void, terminal = false) {
      const unsubscribe = await listen<T>(name, ({ payload }) => {
        if (!mounted) return;
        if (!payload?.turn_id) return;
        const isCurrent = () => {
          const pending = pendingSend.current;
          if (pending && !pending.started) return false;
          if (payload.attempt !== undefined) return attemptRef.current === payload.attempt && turnRef.current === payload.turn_id;
          return attemptRef.current === null && turnRef.current === payload.turn_id;
        };
        const isOwned = () => {
          if (isCurrent()) return true;
          if (payload.attempt !== undefined) {
            const entry = activeAttempts.current.get(payload.attempt);
            return entry?.turnId === payload.turn_id;
          }
          return false;
        };
        const deliver = () => {
          if (terminal ? isOwned() : isCurrent()) accept(payload, isCurrent());
        };
        if (terminal ? isOwned() : isCurrent()) deliver();
        else if (!terminal && isOwned()) { /* background event of an existing owner: never shown in the current response */ }
        else earlyEvents.current?.push(() => { if (terminal ? isOwned() : isCurrent()) accept(payload, isCurrent()); });
      });
      if (mounted) subs.push(unsubscribe);
      else unsubscribe();
    }
    const settle = (id: string, attempt?: string) => {
      const mapKey = attempt ?? id;
      const entry = activeAttempts.current.get(mapKey);
      const ownsTurn = entry?.turnId === id;
      const current = attempt !== undefined
        ? attemptRef.current === attempt && turnRef.current === id
        : attemptRef.current === null && turnRef.current === id;
      // Only an active owned attempt/turn or the currently displayed one may settle.
      if (!ownsTurn && !current) return;
      if (current) observed.clear();
      if (entry && ownsTurn) {
        activeAttempts.current.delete(mapKey);
        const keyStillActive = Array.from(activeAttempts.current.values()).some(other => other.key === entry.key);
        if (!keyStillActive) activeChats.current.delete(entry.key);
      }
      const pending = pendingSend.current;
      const pendingMatches = !!pending && (
        attempt !== undefined
          ? pending.attempt === attempt && (pending.turn === id || pending.preparing === id)
          : pending.turn === id
      );
      if (pendingMatches) pendingSend.current = null;
      const admissionPending = !!pending && !pendingMatches && !pending.started;
      if (!current) return;
      turnRef.current = null;
      attemptRef.current = null;
      // A terminal for the previous owner while a new request is still being
      // admitted must not mark the new request idle or settled.
      if (admissionPending) return;
      setSettledTurn(id);
      setPhase(null);
      setStopping(false);
      setBusy(false);
      setActiveTurnId(null);
    };
    async function registerPreparation() {
      const off = await listen<{request_id:string; turn_id:string; attempt?:string}>("ask-preparing", ({payload}) => {
        const pending = pendingSend.current;
        if (!mounted || !pending || pending.request !== payload?.request_id || !payload.turn_id) return;
        pending.preparing = payload.turn_id;
        pending.attempt = payload.attempt;
        if (pending.stop && payload.attempt) void signalStop(payload.turn_id, payload.attempt);
      });
      if (mounted) subs.push(off); else off();
    }
    const subscriptions = [
      subscribe<{ turn_id: string; text: string }>("ask-delta", (payload) => {
        setPhase(null);
        if (typeof payload.text === "string") {
          answerRound.current += payload.text;
          setLiveText(answerRound.current);
        }
      }),
      subscribe<{ turn_id: string; tool: string; call_id: string }>("ask-tool-start", (payload) => {
        setPhase(null);
        const report = observed.start(payload);
        setActivity(prev => [...prev, {report}]);
      }),
      subscribe<ToolResultEvent>("ask-tool-result", (payload) => {
        const report = observed.result(payload);
        if (!report) return;
        setPhase(null);
        setActivity(prev => [...prev, {report}]);
      }),
      subscribe<AskReceipt>("ask-activity", (payload) => {
        setPhase(null);
        let update: string | undefined;
        if (hostAdapter.isNative && payload.kind === "model_turn" && payload.tool === "model_round") {
          if (payload.outcome === "tools_returned") update = answerRound.current.trim() || undefined;
          // Never present the incomplete text of a retried round as an answer.
          if (payload.outcome !== "answered") setLiveText("");
          answerRound.current = "";
        }
        setActivity(prev => [...prev, {receipt:payload, update}]);
      }),
    ];
    if (hostAdapter.isNative) {
      subscriptions.push(
        registerPreparation(),
        subscribe<{turn_id:string; summary:string}>("ask-progress", payload => {
          if (typeof payload.summary === "string" && payload.summary.length <= 120) setPhase(payload);
        }),
        subscribe<{ turn_id: string; attempt?: string }>("ask-done", (payload) => settle(payload.turn_id, payload.attempt), true),
        subscribe<{ turn_id: string; attempt?: string; message: string; reply_saved?: boolean }>("ask-error", (payload, current) => {
          if (current) setError(payload.reply_saved ? null : payload.message);
          settle(payload.turn_id, payload.attempt);
        }, true),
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
      observed.clear();
      mounted = false;
      subs.forEach((unsubscribe) => unsubscribe());
    };
  }, []);

  useEffect(() => {
    refresh();
    void invoke<AskReceipt[]>("ask_receipts").then(setReceipts).catch(() => {});
  }, [refresh]);

  // A stored credential should behave like a connection. Verify saved gateways once after launch so
  // the owner can simply use them instead of hunting for a key they already entered - the complaint
  // on 2026-12-28 was not that Go failed, it was that Go looked disconnected while its sealed key sat
  // on disk. One probe per session; no key is re-entered and no inference spend occurs.
  useEffect(() => {
    if (verifiedStoredRoutes.current || !status) return;
    if (!status.gateways.some((gateway) => gateway.state === "saved_unchecked")) return;
    verifiedStoredRoutes.current = true;
    void refresh(true);
  }, [status, refresh]);

  const start = useCallback(
    async (invokeTurn: (requestId: string) => Promise<AskTurnStarted>, contextKey?: string): Promise<AskTurnStarted | null> => {
      const key = contextKey ?? (hostAdapter.isNative ? `new:${crypto.randomUUID()}` : "hosted");
      if (activeChats.current.has(key) || earlyEvents.current || (!hostAdapter.isNative && turnRef.current)) return null;
      const pending: {request: string; preparing?: string; attempt?: string; turn?: string; started?: boolean; stop: boolean; signalled?: string} = {request: hostAdapter.isNative ? crypto.randomUUID() : "", stop: false};
      pendingSend.current = pending;
      earlyEvents.current = [];
      setPhase(null);
      setStopping(false);
      setBusy(true);
      setError(null);
      setCancelNotice(null);
      setSettledTurn(null);
      setHostedReply(null);
      setActivity([]);
      answerRound.current = "";
      setLiveText("");
      try {
        await listenersReady.current;
        if (pending.stop) throw new Error("Cancelled before sending. Your draft is still here.");
        const started = await invokeTurn(pending.request);
        if (!hostAdapter.isNative && started.chat_id) {
          guardHostedReply({ chat_id: started.chat_id, turn_id: started.turn_id });
        }
        activeChats.current.add(key);
        activeAttempts.current.set(started.attempt ?? started.turn_id, {key, turnId: started.turn_id});
        pending.started = true;
        pending.turn = started.turn_id;
        pending.attempt = started.attempt ?? pending.attempt;
        turnRef.current = started.turn_id;
        attemptRef.current = started.attempt ?? null;
        setActiveTurnId(started.turn_id);
        setSelection(started.selection ?? null);
        earlyEvents.current.forEach((replay) => replay(started.turn_id));
        if (pending.stop) void signalStop(started.turn_id, started.attempt ?? null);
        return started;
      } catch (e) {
        activeChats.current.delete(key);
        if (pendingSend.current === pending) pendingSend.current = null;
        setPhase(null);
        setStopping(false);
        if (activeAttempts.current.size === 0) setBusy(false);
        setError(String(e));
        return null;
      } finally {
        earlyEvents.current = null;
      }
    },
    [signalStop],
  );

  const send = useCallback(
    (message: string, composer: ComposerState, chatId: string | null, expectedHostedScope?: string, expectedRoot?: string | null, composerRevision?: string) => start(requestId => invoke<AskTurnStarted>("ask_send", {
      ...(expectedHostedScope === undefined ? {} : { expectedHostedScope }),
      ...(hostAdapter.isNative && composer.messageOnly ? { messageOnly: true } : {}),
      request: {
        ...(hostAdapter.isNative ? {request_id: requestId,
          ...(composerRevision ? {composer_revision: composerRevision} : {}),
          expected_project_roots: expectedRoot ? [expectedRoot] : [], explicit_build: composer.explicitBuild === true} : {}),
        message, mode: composer.mode, attachments: composer.attachments.map((path) => ({ path })),
        context_refs: composer.contextRefs, chat_id: chatId, persist_chat: true, model_choice: composer.modelChoice,
        workflow: composer.workflow, skill_id: composer.skillId, specialist_handle: composer.specialistHandle,
        // Hosted Temporary is an explicit selection; the desktop envelope keeps
        // its plan/build mode and never receives this field.
        ...(!hostAdapter.isNative && composer.temporary === true ? { temporary: true } : {}),
      },
    }).then(started => {
      if (hostAdapter.isNative && composerRevision && !confirmsComposerSend(chatId, composerRevision, started)) {
        throw Error("Couldn’t confirm which conversation received your message. Check the conversation before sending again.");
      }
      return started;
    }), chatId ?? "new-chat"),
    [start],
  );

  const resume = useCallback(
    (chatId: string, workspaceRoot?: string, useOpenrouterFree?: boolean, afterRestart?: boolean, toModel?: string) => start(() =>
      invoke<AskTurnStarted>("ask_resume", { chatId, workspaceRoot, useOpenrouterFree, afterRestart, toModel: toModel ?? null }), chatId),
    [start],
  );

  const cancel = useCallback(async () => {
    const pending = pendingSend.current;
    if (!turnRef.current && !pending) return;
    if (pending) pending.stop = true;
    setStopping(true);
    setCancelNotice(null);
    // A new request still being admitted owns the Stop action; never cancel
    // the previous conversation's live turn while the new one is pending.
    if (pending && !pending.started) {
      if (pending.preparing) await signalStop(pending.preparing, pending.attempt ?? null);
      return;
    }
    const id = turnRef.current ?? pending?.preparing;
    const attempt = turnRef.current ? attemptRef.current : pending?.attempt;
    if (id) await signalStop(id, attempt ?? null);
  }, [signalStop]);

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

  const updateProviderConnection = useCallback(async (
    route: ConnectionStatusRoute,
    command: string,
    args?: { key: string | null; url?: string },
  ): Promise<boolean> => {
    const request = (connectionRequests.current[route] ?? 0) + 1;
    connectionRequests.current[route] = request;
    activeConnections.current.add(route);
    const invalidate = () => {
      ++connectionInventoryRevision.current;
      connectionObservations.current[route] = (connectionObservations.current[route] ?? 0) + 1;
    };
    invalidate();
    if (route === "openrouter-direct") {
      setStatus(current => current ? { ...current, openrouter_discovery: undefined } : current);
    }
    verifiedStoredRoutes.current = true;
    const latest = () => connectionRequests.current[route] === request;
    if (route === "sovereign") setSovereignError(null);
    else setError(null);

    try {
      const ticket = await invoke<number>("ask_begin_connection_change", { route });
      if (!latest()) return false;
      const result = await invoke<AskStatus | { status: AskStatus }>(command, { ...args, ticket });
      if (!latest()) return false;
      const scoped = scopedProviderStatus(route, route === "sovereign" && "status" in result ? result.status : result);
      setStatus(current => latest() ? replacePickerRoute(current, route, scoped) : current);
      setStatusFailure(null);
      return true;
    } catch (error) {
      if (!latest()) return false;
      if (route === "sovereign") setSovereignError(String(error));
      else setError(String(error));
      return false;
    } finally {
      if (latest()) {
        invalidate();
        activeConnections.current.delete(route);
        setCheckingModelRoutes(current => current.filter(checking => checking !== route));
      }
    }
  }, []);

  const connectOpenrouter = useCallback((key: string) =>
    updateProviderConnection("openrouter-direct", "ask_connect_openrouter", { key }), [updateProviderConnection]);
  const disconnectOpenrouter = useCallback(async () => {
    await updateProviderConnection("openrouter-direct", "ask_disconnect_openrouter");
  }, [updateProviderConnection]);

  const connectSovereign = useCallback((url: string, key: string | null) =>
    updateProviderConnection("sovereign", "ask_connect_sovereign", { url, key }), [updateProviderConnection]);
  const disconnectSovereign = useCallback(async () => {
    await updateProviderConnection("sovereign", "ask_disconnect_sovereign");
  }, [updateProviderConnection]);

  const connectOpencodeGo = useCallback((key: string) =>
    updateProviderConnection("opencode-go", "ask_connect_opencode_go", { key }), [updateProviderConnection]);
  const disconnectOpencodeGo = useCallback(async () => {
    await updateProviderConnection("opencode-go", "ask_disconnect_opencode_go");
  }, [updateProviderConnection]);

  const setReasoningLevel = useCallback(async (level: string) => {
    try {
      const { reasoning_level } = await invoke<{ reasoning_level: string | null }>("ask_set_reasoning_level", { level });
      acceptModelChange({ reasoning_level });
    } catch (e) {
      setError(String(e));
    }
  }, [acceptModelChange]);

  const setSovereignWindow = useCallback(async (enabled: boolean, startHour: number, endHour: number) => {
    setSovereignError(null);
    try {
      await invoke("ask_set_sovereign_window", { enabled, startHour, endHour });
      await refresh();
    } catch (e) {
      setSovereignError(String(e));
    }
  }, [refresh]);

  const setOpencodeGoAuto = useCallback(async (enabled: false) => {
    if (enabled !== false) return;
    try {
      const { opencode_go_in_auto } = await invoke<{ opencode_go_in_auto: boolean }>("ask_set_opencode_go_auto", { enabled });
      acceptModelChange({ opencode_go_in_auto });
    } catch (e) {
      setError(String(e));
    }
  }, [acceptModelChange]);


  const setModelSelection = useCallback(
    async (sel: "auto" | "manual", pin: string | null) => {
      try {
        await invoke("ask_set_model_selection", { selection: sel, manualPin: pin });
        setStatus((current) => current && { ...current, selection: sel, manual_pin: pin });
        await refresh();
      } catch (e) {
        setError(String(e));
      }
    },
    [refresh],
  );

  return {
    status,
    refreshingModels,
    checkingModelRoutes,
    refreshPicker,
    statusFailure,
    busy,
    error,
    clearError,
    cancelNotice,
    selection,
    toolEvents,
    activity,
    receipts,
    liveActivity,
    liveText,
    settledTurn,
    hostedReply,
    activeTurnId,
    phase,
    stopping,
    send,
    resume,
    observeHostedReply,
    cancel,
    refresh,
    refreshIfStale,
    connectOpenrouter,
    disconnectOpenrouter,
    sovereignError,
    connectSovereign,
    disconnectSovereign,
    setReasoningLevel,
    connectOpencodeGo,
    disconnectOpencodeGo,
    setOpencodeGoAuto,
    setSovereignWindow,
    setModelSelection,
  };
}

export type { AskStatus, AskReceipt, GatewayHealth, ModelCandidate };
