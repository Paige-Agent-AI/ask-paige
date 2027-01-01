export interface GatewayHealth {
  gateway: string;
  label: string;
  reachable: boolean;
  authenticated: boolean;
  catalog_count: number;
  detail: string;
  rank: number;
  configured: boolean;
  state: GatewayState;
}

export type GatewayState =
  | "connected"
  | "needs_sign_in"
  | "no_models"
  | "configured_offline"
  | "online_unauthenticated"
  | "saved_unchecked"
  | "not_configured";

// Six-state vocabulary (parity rebuild of the 12-24/25 Intelligence UX;
// "Ready"/"Offline"/"Key needed" carried from the 12-21 base, "Not
// configured" confirmed by the DB5F8E72 live-smoke record): every card,
// chip and title uses the SAME word for the SAME derived state.
// (online_unauthenticated is reserved for public-catalog gateways; the
// backend derive collapses it to needs_sign_in today - same word.)
export const gatewayStateLabels: Record<GatewayState, string> = {
  connected: "Ready",
  needs_sign_in: "Key needed",
  no_models: "No models",
  configured_offline: "Offline",
  online_unauthenticated: "Key needed",
  saved_unchecked: "Saved",
  not_configured: "Not configured",
};

// A saved, unverified key is not a fault. Marking it "attention" is what pushed owners to re-enter
// credentials they had already stored safely.
export const gatewayStateTones: Record<GatewayState, "ready" | "attention" | "offline"> = {
  connected: "ready",
  needs_sign_in: "attention",
  no_models: "attention",
  configured_offline: "offline",
  online_unauthenticated: "attention",
  saved_unchecked: "ready",
  not_configured: "offline",
};

export interface ModelCandidate {
  id: string;
  gateway: string;
  coding_tier: number;
  tools: boolean;
  context_bytes: number;
  reasoning_supported?: boolean;
  reasoning_levels?: string[];
  vision_supported?: boolean;
}

export interface ModelSelection {
  selected: ModelCandidate | null;
  rationale: string;
  manual_pin_honored: boolean;
  considered: number;
}

export interface OpenRouterListedModel {
  id: string;
  input_modalities: string[];
  output_modalities: string[];
  prompt_usd_per_token: string | null;
  completion_usd_per_token: string | null;
}

export interface AskStatus {
  openrouter_discovery?: OpenRouterListedModel[];
  gateways: GatewayHealth[];
  catalog: ModelCandidate[];
  selection: string;
  manual_pin: string | null;
  openrouter_connected: boolean;
  reasoning_level?: string | null;
  sovereign_window?: SovereignWindow | null;
  opencode_go_in_auto?: boolean;
  go_project_work?: boolean;
}

export interface SovereignWindow {
  enabled: boolean;
  start_hour: number;
  end_hour: number;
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
  attempt?: string;
  chat_id: string | null;
  composer_revision?: string;
  selection?: ModelSelection | null;
}

export type ChatRole = "user" | "assistant" | "system";

export interface ChatToolEvent {
  tool: string;
  ok: boolean;
  summary: string;
  timestamp: number;
}
