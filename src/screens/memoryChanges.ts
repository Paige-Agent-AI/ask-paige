import { memoryRequest } from "./memoryRequest";

export const memoryKinds = { preference: "Preference", decision: "Decision", commitment: "Commitment",
  open_loop: "Unfinished work", known_context: "Project note" } as const;
export type MemoryKind = keyof typeof memoryKinds;
export type MemoryItem = { kind?: MemoryKind; id: string; intent?: string; scope: string; content: string;
  updatedAt: string; source: string; application: string; reason: string };
export type MemoryInventory = { version: 1; resolution?: "completed" | "closed_without_effect"; nextCursor?: string;
  items: MemoryItem[]; scopes: { id: string; label: string; writable?: boolean }[] };
type MemoryOperation = "save" | "correct" | "forget";
type PendingChange = { operation: MemoryOperation; scope: string; intent: string; id?: string; updatedAt?: string };
type MemoryMutation = { action: MemoryOperation; scope: string; id?: string; updatedAt?: string; itemIntent?: string;
  content?: string; kind?: MemoryKind };

export const memoryPendingKey = (account: string) => "ask.memory.pending.v1." + account;

export function readPendingMemoryChange(account: string): PendingChange | null {
  const raw = localStorage.getItem(memoryPendingKey(account));
  if (!raw) return null;
  const item = JSON.parse(raw);
  if (!item || !["save", "correct", "forget"].includes(item.operation) || typeof item.scope !== "string" ||
      typeof item.intent !== "string" || (item.operation !== "save" &&
      (typeof item.id !== "string" || typeof item.updatedAt !== "string"))) throw new Error("reference-unavailable");
  return { operation: item.operation, scope: item.scope, intent: item.intent,
    ...(item.operation === "save" ? {} : { id: item.id, updatedAt: item.updatedAt }) };
}

async function reserveChange(account: string, pending: PendingChange) {
  if (!navigator.locks) throw new Error("reference-unavailable");
  try {
    await navigator.locks.request(memoryPendingKey(account), () => {
      if (readPendingMemoryChange(account)) throw new Error("pending");
      // Keep only the original opaque operation reference across a reload.
      localStorage.setItem(memoryPendingKey(account), JSON.stringify(pending));
    });
  } catch (error) {
    if (error instanceof Error && error.message === "pending") throw error;
    throw new Error("reference-unavailable");
  }
}

async function clearChange(account: string, intent: string) {
  return navigator.locks.request(memoryPendingKey(account), () => {
    const current = readPendingMemoryChange(account);
    if (current?.intent !== intent) return false;
    localStorage.removeItem(memoryPendingKey(account));
    return true;
  });
}

export async function readMemoryView(account: string, action: Record<string, unknown>, signal: AbortSignal): Promise<MemoryInventory> {
  const response = await memoryRequest(account, action, signal);
  if (response.status === 202) throw new Error("pending");
  const expectedAccount = response.headers.get("X-Ask-Workspace-Account") === account;
  if (!response.ok && expectedAccount && typeof action.intent === "string") {
    const rejection = await response.json().catch(() => null);
    const receipt = rejection?.receipt;
    if (receipt?.state === "closed_without_effect" && receipt.intent === action.intent &&
        receipt.operation === action.action && receipt.scope === action.scope &&
        receipt.id === action.id && receipt.updatedAt === action.updatedAt) throw new Error("not-applied");
  }
  if (response.status === 401 || response.status === 403) throw new Error("denied");
  if (!response.ok || !expectedAccount) throw new Error("unavailable");
  const result = await response.json();
  if (result?.version !== 1 || !Array.isArray(result.items) || !Array.isArray(result.scopes) ||
      (result.nextCursor !== undefined && typeof result.nextCursor !== "string")) throw new Error("unavailable");
  if (action.action === "reconcile" && (result.settledIntent !== action.intent ||
      !["completed", "closed_without_effect"].includes(result.resolution))) throw new Error("pending");
  return result;
}

export async function checkMemoryChange(account: string, pending: PendingChange, signal: AbortSignal,
    { observeOnly = true } = {}): Promise<MemoryInventory> {
  const result = await readMemoryView(account, { action: "reconcile", ...pending,
    ...(observeOnly ? { observeOnly: true } : {}) }, signal);
  signal.throwIfAborted();
  if (!await clearChange(account, pending.intent)) throw new Error("stale-view");
  return result;
}

export async function submitMemoryChange(account: string, mutation: MemoryMutation, signal: AbortSignal,
    { onReserved, onChecking }: { onReserved?: (intent: string) => void; onChecking?: () => void } = {}): Promise<MemoryInventory> {
  const intent = crypto.randomUUID();
  const pending: PendingChange = { operation: mutation.action, scope: mutation.scope, intent,
    ...(mutation.action === "save" ? {} : { id: mutation.id, updatedAt: mutation.updatedAt }) };
  await reserveChange(account, pending);
  if (signal.aborted) {
    await clearChange(account, intent);
    signal.throwIfAborted();
  }
  onReserved?.(intent);
  let result: MemoryInventory;
  try {
    result = await readMemoryView(account, { ...mutation, intent }, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && error.message === "not-applied") {
      if (!await clearChange(account, intent)) throw new Error("stale-view");
      throw error;
    }
    if (error instanceof Error && error.message === "denied") throw error;
    onChecking?.();
    return checkMemoryChange(account, pending, signal);
  }
  signal.throwIfAborted();
  if (!await clearChange(account, intent)) throw new Error("stale-view");
  return result;
}
