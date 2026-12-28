import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { readOwnerAccount } from "./ownerSession";

export type Screen = "ask" | "projects" | "library" | "models" | "settings";
export const settingsSections = ["appearance", "general", "voice", "skills", "trust", "personal", "memory", "account", "about"] as const;
export type SettingsSection = typeof settingsSections[number];
export const workbenchSections = ["Plan", "Changes", "Versions", "Outputs", "Files", "Terminal", "Activity"] as const;
export type WorkbenchSection = typeof workbenchSections[number];

export type WorkspaceRoute =
  | { screen: "ask"; chat?: string | null; panel?: WorkbenchSection; document?: string; operation?: string }
  | { screen: "settings"; section?: SettingsSection }
  | { screen: "projects"; project?: string }
  | { screen: "models" | "library" };

const home: WorkspaceRoute = { screen: "ask" };
const slug = /^[a-zA-Z0-9_-]{1,96}$/;
const validId = (value: string | undefined) => value && slug.test(value) ? value : undefined;
const documentId = (value: string | undefined) => {
  if (!value) return undefined;
  try {
    const decoded = decodeURIComponent(value);
    return /^(?:(?:markdown|text|website):[a-f0-9]{64}|reply:turn-[a-zA-Z0-9-]{1,100})$/.test(decoded) ? decoded : undefined;
  } catch { return undefined; }
};
const namespace = "askWorkspaceNavigation";

export function parseWorkspaceRoute(location: Pick<Location, "hash" | "search">): WorkspaceRoute {
  const [view, first, second, third] = location.hash.startsWith("#workspace/")
    ? location.hash.slice("#workspace/".length).split("/") : [];
  if (view === "settings") return { screen: view, section: settingsSections.find((item) => item === first) };
  if (view === "projects") return { screen: view, project: validId(first) };
  if (view === "library") return { screen: view };
  if (view === "connections") return { screen: "models" };
  if (view === "work") return { screen: "ask", operation: validId(first) ?? "" };
  if (view === "chat") {
    const panel = workbenchSections.find((item) => item.toLowerCase() === second);
    return { screen: "ask", chat: first === "new" ? null : validId(first), panel,
      document: panel === "Versions" ? documentId(third) : undefined };
  }
  const work = new URLSearchParams(location.search).getAll("work");
  return work.length ? { screen: "ask", operation: work.length === 1 ? work[0] : "" } : home;
}

export function workspaceHash(route: WorkspaceRoute) {
  const base = "#workspace/";
  switch (route.screen) {
    case "settings": return base + "settings/" + (route.section ?? "appearance");
    case "projects": return base + "projects" + (route.project ? "/" + route.project : "");
    case "library": return base + "library";
    case "models": return base + "connections";
    case "ask": {
      if (route.operation !== undefined) return base + "work/" + (validId(route.operation) ?? "");
      return base + "chat/" + (route.chat === null ? "new" : validId(route.chat) ?? "") +
        (route.panel ? "/" + route.panel.toLowerCase() + (route.document ? "/" + encodeURIComponent(route.document) : "") : "");
    }
  }
}

type Entry = { epoch: string; scope: string; position: number; href: string };
type Coordinates = Record<string, number>;
type Stack = { epoch: string; last: number; scroll: Record<number, Coordinates> };
type Snapshot = { route: WorkspaceRoute; entry: Entry | null; last: number };

function scrollAreas() {
  return [...document.querySelectorAll<HTMLElement>("[data-workspace-scroll]")]
    .filter((area) => area.getClientRects().length > 0);
}

function readStack(key: string): Stack | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return value && typeof value.epoch === "string" && Number.isSafeInteger(value.last) &&
      value.last >= 0 && value.scroll && typeof value.scroll === "object" ? value : null;
  } catch { return null; }
}

function readEntry(scope: string): Entry | null {
  const entry = history.state?.[namespace];
  return entry?.scope === scope && typeof entry.epoch === "string" && entry.href === location.href &&
    Number.isSafeInteger(entry.position) && entry.position >= 0 ? entry : null;
}

export function useWorkspaceNavigation() {
  const [scope] = useState(() => (readOwnerAccount() ?? "tab") + location.pathname);
  const storageKey = "ask.workspace.history.v1." + scope;
  const [snapshot, setSnapshot] = useState<Snapshot>(() => ({ route: parseWorkspaceRoute(location), entry: null, last: 0 }));
  const entry = useRef<Entry | null>(null);
  const stack = useRef<Stack | null>(null);
  const conversation = useRef<WorkspaceRoute>(home);
  const traversing = useRef(false);
  const restore = useRef<Coordinates | null>(null);

  const persist = useCallback(() => {
    try { if (stack.current) sessionStorage.setItem(storageKey, JSON.stringify(stack.current)); }
    catch { /* Navigation remains usable in this document. */ }
  }, [storageKey]);

  const capture = useCallback(() => {
    const visible = scrollAreas();
    if (!entry.current || !stack.current || !visible.length) return;
    const positions = Object.fromEntries(visible.map((area) => [area.dataset.workspaceScroll!, area.scrollTop]));
    stack.current.scroll[entry.current.position] = positions;
    const oldest = Object.keys(stack.current.scroll).map(Number).sort((a, b) => a - b).slice(0, -32);
    for (const position of oldest) delete stack.current.scroll[position];
    persist();
  }, [persist]);

  const show = useCallback((next: Entry, restoring: boolean) => {
    entry.current = next;
    const route = parseWorkspaceRoute(location);
    if (route.screen === "ask" && route.operation === undefined) conversation.current = route;
    restore.current = restoring ? { ...stack.current?.scroll[next.position] } : null;
    setSnapshot({ route, entry: next, last: stack.current?.last ?? next.position });
  }, []);

  useLayoutEffect(() => {
    const previousScrollRestoration = history.scrollRestoration;
    history.scrollRestoration = "manual";
    const establish = (restoring: boolean) => {
      const state = readEntry(scope);
      const saved = stack.current ?? readStack(storageKey);
      if (state && saved && state.epoch === saved.epoch && state.position <= saved.last) {
        stack.current = saved;
        show(state, restoring);
        return;
      }
      const next = { epoch: crypto.randomUUID(), scope, position: 0, href: location.href };
      stack.current = { epoch: next.epoch, last: 0, scroll: {} };
      history.replaceState({ ...history.state, [namespace]: next }, "");
      persist();
      show(next, false);
    };
    establish(true);
    const onPop = () => {
      traversing.current = false;
      capture();
      establish(true);
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("pagehide", capture);
    return () => {
      history.scrollRestoration = previousScrollRestoration;
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("pagehide", capture);
    };
  }, [capture, persist, scope, show, storageKey]);

  useLayoutEffect(() => {
    const target = restore.current;
    if (!target) return;
    const unapplied = { ...target };
    const apply = () => {
      const visible = scrollAreas();
      for (const area of visible) {
        const key = area.dataset.workspaceScroll!;
        const desired = unapplied[key];
        if (typeof desired !== "number") continue;
        area.scrollTop = desired;
        if (Math.abs(area.scrollTop - desired) <= 1) delete unapplied[key];
      }
      if (!Object.keys(unapplied).length) return true;
      return false;
    };
    if (apply()) return;
    const observer = new MutationObserver(() => { if (apply()) observer.disconnect(); });
    observer.observe(document.getElementById("app-main") ?? document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "data-workspace-scroll"] });
    const stop = window.setTimeout(() => observer.disconnect(), 2000);
    const yieldToInput = () => {
      restore.current = null;
      observer.disconnect();
    };
    document.addEventListener("wheel", yieldToInput, { passive: true, capture: true });
    document.addEventListener("touchmove", yieldToInput, { passive: true, capture: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(stop);
      document.removeEventListener("wheel", yieldToInput, true);
      document.removeEventListener("touchmove", yieldToInput, true);
    };
  }, [snapshot.entry]);

  const navigate = useCallback((route: WorkspaceRoute, replace = false) => {
    if (!entry.current || !stack.current || traversing.current) return;
    const url = new URL(location.href);
    url.searchParams.delete("work");
    if (!replace) url.searchParams.delete("entry");
    url.hash = workspaceHash(route);
    if (url.href === location.href) return;
    capture();
    const next = { ...entry.current, position: entry.current.position + (replace ? 0 : 1), href: url.href };
    if (replace) history.replaceState({ ...history.state, [namespace]: next }, "", url);
    else {
      for (const key of Object.keys(stack.current.scroll)) if (Number(key) >= next.position) delete stack.current.scroll[Number(key)];
      stack.current.last = next.position;
      history.pushState({ [namespace]: next }, "", url);
    }
    persist();
    show(next, replace);
    if (!replace) {
      for (const area of scrollAreas()) {
        if (area.dataset.workspaceScroll === "main") area.scrollTop = 0;
      }
    }
  }, [capture, persist, show]);

  const go = (step: -1 | 1) => {
    if (!entry.current || !stack.current || traversing.current) return;
    const index = entry.current.position + step;
    if (index < 0 || index > stack.current.last) return;
    capture();
    traversing.current = true;
    history.go(step);
  };

  return {
    route: snapshot.route,
    navigate,
    returnToConversation: () => navigate(conversation.current),
    canBack: !!snapshot.entry?.position,
    canForward: !!snapshot.entry && snapshot.entry.position < snapshot.last,
    back: () => go(-1),
    forward: () => go(1),
    pendingScroll: (key: string) => restore.current?.[key] !== undefined,
  };
}

export const WorkspaceNavigationContext = createContext<ReturnType<typeof useWorkspaceNavigation> | null>(null);
export const useWorkspaceHistory = () => useContext(WorkspaceNavigationContext);
