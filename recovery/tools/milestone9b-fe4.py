import io

t = r"src\types\ask.ts"
raw = io.open(t, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
if "gatewayStateLabels" in raw:
    print("already wired"); raise SystemExit

old = "  detail: string;" + nl + "  rank: number;" + nl + "}"
assert raw.count(old) == 1, raw.count(old)

new = """  detail: string;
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
  not_configured: "Not configured",
};

export const gatewayStateTones: Record<GatewayState, "ready" | "attention" | "offline"> = {
  connected: "ready",
  needs_sign_in: "attention",
  no_models: "attention",
  configured_offline: "offline",
  online_unauthenticated: "attention",
  not_configured: "offline",
};""".replace("\n", nl)
raw = raw.replace(old, new, 1)

old2 = "  manual_pin: string | null;" + nl + "  openrouter_connected: boolean;" + nl + "}"
assert raw.count(old2) == 1
raw = raw.replace(old2,
    "  manual_pin: string | null;" + nl + "  openrouter_connected: boolean;" + nl
    + "  reasoning_level?: string | null;" + nl + "}", 1)
io.open(t, "w", encoding="utf-8", newline="").write(raw)
print("types wired")
