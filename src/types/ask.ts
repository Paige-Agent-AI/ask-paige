export interface GatewayHealth {
  gateway: string;
  label: string;
  reachable: boolean;
  authenticated: boolean;
  catalog_count: number;
  detail: string;
  rank: number;
}

export interface ModelCandidate {
  id: string;
  gateway: string;
  coding_tier: number;
  tools: boolean;
  context_bytes: number;
}

export interface ModelSelection {
  selected: ModelCandidate | null;
  rationale: string;
  manual_pin_honored: boolean;
  considered: number;
}

export interface AskStatus {
  gateways: GatewayHealth[];
  catalog: ModelCandidate[];
  selection: string;
  manual_pin: string | null;
  openrouter_connected: boolean;
}

export function hasRenderableModelStatus(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const { gateways, catalog } = value as Partial<AskStatus>;
  return Array.isArray(gateways)
    && gateways.every((gateway) => typeof gateway?.gateway === "string" && typeof gateway.label === "string")
    && Array.isArray(catalog)
    && catalog.every((model) => typeof model?.id === "string" && typeof model.gateway === "string");
}

export interface AskReceipt {
  timestamp: number;
  turn_id: string;
  kind: string;
  tool: string;
  gateway: string;
  model: string;
  summary: string;
  outcome: string;
  details: string;
  actor: string; // "human" | "agent" | "unknown"
}

export interface ToolResultEvent {
  turn_id: string;
  tool: string;
  call_id: string;
  ok: boolean;
  summary: string;
  output: string;
}

export interface AskTurnStarted {
  turn_id: string;
  chat_id: string | null;
  selection?: ModelSelection | null;
}

export type ChatRole = "user" | "assistant" | "system";

export interface ChatToolEvent {
  tool: string;
  ok: boolean;
  summary: string;
  timestamp: number;
}
