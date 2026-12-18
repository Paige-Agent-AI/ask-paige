import { isTauri } from "@tauri-apps/api/core";
import { tauriHostAdapter } from "./tauri";
import { webHostAdapter, HostAdapterError } from "./web";

export interface BrowserDragDropHandlers {
  onDragOver?: (e: DragEvent) => void;
  onDragLeave?: (e: DragEvent) => void;
  onDrop?: (e: DragEvent) => void;
}

export interface DragDropPayload {
  paths: string[];
  type: string;
  position: { x: number; y: number };
}

export interface HostAdapter {
  invoke<T>(cmd: string, args?: unknown): Promise<T>;
  listen(event: string, handler: (e: { payload: unknown }) => void): Promise<() => void>;
  getCurrentWebview(): {
    onDragDropEvent: (cb: (e: { payload: DragDropPayload }) => void) => Promise<() => void>;
  };
  isNative: boolean;
  isTauri: () => boolean;
}

function pick(): HostAdapter {
  if (typeof window !== "undefined" && (window as unknown as { __PAIGE_WEB__?: boolean }).__PAIGE_WEB__) {
    return webHostAdapter;
  }
  // Tauri v2 injects `__TAURI_INTERNALS__`, not a legacy `__TAURI__` global;
  // isTauri() from @tauri-apps/api/core is the canonical native check. The
  // previous `__TAURI__` / `__PAIGE_NATIVE__` checks were never satisfied by
  // this build, so the desktop fell through to the web adapter and threw
  // HostAdapterError("UNAVAILABLE") on every command.
  if (isTauri()) {
    return tauriHostAdapter;
  }
  return webHostAdapter;
}

export const hostAdapter: HostAdapter = pick();

export { HostAdapterError };
export { tauriHostAdapter, webHostAdapter };
// BrowserDragDropHandlers and DragDropPayload already exported at declaration