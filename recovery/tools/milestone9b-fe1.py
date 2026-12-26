import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

# ---- gateway.rs: serialized `state` field computed at construction ----
g = r"src\gateway.rs"
lines, nl = load(g)
i = find(lines, "    pub configured: bool,")
lines[i + 1:i + 1] = [
    "    /// Derived honest state (kept in sync at construction; single source",
    "    /// is GatewayState::derive).",
    "    #[serde(default)]",
    "    pub state: GatewayState,",
]
# GatewayState enum is defined after GatewayHealth; serde(default) needs Default?
# snake_case enum + plain Default derive:
j = find(lines, "#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]")
lines[j] = "#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]"
k = find(lines, "pub enum GatewayState {")
lines[k + 1:k + 1] = ["    /// Nothing stored for this gateway (default until derived)."]
# Actually put Default on NotConfigured variant:
m = find(lines, "    NotConfigured,")
lines[m] = "    #[default]\n    NotConfigured,"
# remove the stray comment line added above
for x in range(len(lines) - 1, -1, -1):
    if lines[x].strip() == "/// Nothing stored for this gateway (default until derived).":
        del lines[x]
        break
# construction sites: after each "configured: ...," insert state derivation
n = 0
for x, l in enumerate(lines):
    s = l.strip()
    if s.startswith("configured:") and s.endswith(","):
        indent = l[:len(l) - len(l.lstrip())]
        lines[x + 1:x + 1] = [indent + "state: GatewayState::derive(" + s[:-1].split(": ", 1)[1].rstrip(",") + ", reachable, authenticated, catalog_count),"]
        n += 1
# the test helper uses shorthand `configured: authenticated,`? check formats handled
save(g, lines, nl)
print("gateway.rs: state field added at", n, "construction sites")


# ---- ask.rs: AskStatus carries the owner's reasoning level + pin rationale ----
a = r"src\ask.rs"
lines, nl = load(a)
i = find(lines, "pub struct AskStatus {")
lines[find(lines, "    pub openrouter_connected: bool,", i)] = (
    "    pub openrouter_connected: bool,\n"
    "    /// Owner-selected separated-reasoning level (None = engine default).\n"
    "    /// Levels are only meaningful for models whose support was VERIFIED.\n"
    "    #[serde(default)]\n"
    "    pub reasoning_level: Option<String>,"
)
j = find(lines, "    AskStatus {", i)
k = find(lines, "        openrouter_connected: openrouter_verified,", j)
lines[k + 1:k + 1] = ["        reasoning_level: cfg.reasoning_level.clone(),"]
save(a, lines, nl)
print("ask.rs: AskStatus.reasoning_level")

# ---- types/ask.ts: mirror + shared six-state vocabulary ----
t = r"src\types\ask.ts"
raw = io.open(t, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
raw = raw.replace("""  detail: string;
  rank: number;
}""", """  detail: string;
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
// "Ready"/"Offline"/"Key needed" wordings carried from the 12-21 base,
// "Not configured" confirmed by the DB5F8E72 live-smoke record): every card,
// chip and title must use the SAME word for the SAME derived state.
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
};""", 1)
raw = raw.replace("""  manual_pin: string | null;
  openrouter_connected: boolean;
}""", """  manual_pin: string | null;
  openrouter_connected: boolean;
  reasoning_level?: string | null;
}""", 1)
io.open(t, "w", encoding="utf-8", newline="").write(raw)
print("types/ask.ts: vocabulary exported")
