import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return raw, nl

def J(nl, s):
    return s.replace("\n", nl)

# ---------------- useAsk.ts ----------------
p = r"src\hooks\useAsk.ts"
raw, nl = load(p)
if "connectSovereign" not in raw:
    iface_anchor = "  setModelSelection: (selection: \"auto\" | \"manual\", pin: string | null) => Promise<void>;"
    assert raw.count(iface_anchor) == 1
    raw = raw.replace(iface_anchor, J(nl, """  connectSovereign: (url: string, key: string | null) => Promise<boolean>;
  disconnectSovereign: () => Promise<void>;
  setReasoningLevel: (level: string) => Promise<void>;
""" + iface_anchor), 1)

    impl_anchor = "  const setModelSelection = useCallback("
    i = raw.find(impl_anchor)
    assert i > 0
    impl = J(nl, """  const connectSovereign = useCallback(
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

""")
    raw = raw[:i] + impl + raw[i:]

    ret_anchor = "    connectOmniroute,"
    assert raw.count(ret_anchor) == 1
    raw = raw.replace(ret_anchor, J(nl, """    connectOmniroute,
    connectSovereign,
    disconnectSovereign,
    setReasoningLevel,"""), 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("useAsk: sovereign + reasoning methods")

# ---------------- ReasoningPill component ----------------
pill = r"src\screens\ReasoningPill.tsx"
PILL = '''import { useEffect, useRef, useState } from "react";
import type { AskStatus, ModelCandidate } from "../types/ask";

// The reasoning pill (12-24/25 Intelligence UX parity rebuild): shows the
// owner-selected separated-reasoning level for the ACTIVE model, but ONLY when
// that model's support was VERIFIED at connect/probe time. Levels come from
// the catalog advertisement - never inferred from the model name.
const ORDER = ["off", "minimal", "low", "medium", "high"];
const TITLES: Record<string, string> = {
  auto: "Auto (engine default)",
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
};

export function activeReasoningModel(status: AskStatus | null, choice: string | null): ModelCandidate | null {
  if (!status) return null;
  const ready = new Set(status.gateways.filter((g) => g.reachable && g.authenticated).map((g) => g.gateway));
  if (choice && choice !== "auto") {
    const gw = choice.split("::", 1)[0];
    const id = choice.slice(gw.length + 2);
    return status.catalog.find((m) => m.gateway === gw && m.id === id
      && (ready.has(gw) || status.manual_pin === choice)) ?? null;
  }
  // PAIGE Auto: the pill reflects the roster-preferred qualified sovereign
  // route when connected, else the first reasoning-capable ready model.
  const inReady = status.catalog.filter((m) => ready.has(m.gateway) && m.reasoning_supported);
  return inReady.find((m) => m.gateway === "sovereign") ?? inReady[0] ?? null;
}

interface ReasoningPillProps {
  status: AskStatus | null;
  choice: string | null;
  disabled: boolean;
  onSet: (level: string) => Promise<void>;
}

export function ReasoningPill({ status, choice, disabled, onSet }: ReasoningPillProps) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const model = activeReasoningModel(status, choice);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  if (!model || !model.reasoning_supported) return null;

  const available = ["auto", ...ORDER.filter((level) => model.reasoning_levels.includes(level))];
  const current = status?.reasoning_level ?? "auto";
  const shown = available.includes(current) ? current : "auto";
  return (
    <div className="ask-reasoning-pill" ref={wrap}
      onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
      <button type="button" className="ask-reasoning-trigger" disabled={disabled}
        aria-expanded={open && !disabled}
        aria-label={`Reasoning: ${TITLES[shown]}`} title={`Reasoning for ${model.id}: ${TITLES[shown]}`}
        onClick={() => setOpen((value) => !value)}>
        <span aria-hidden="true">◐</span> {TITLES[shown]}
      </button>
      {open && !disabled && (
        <div className="ask-reasoning-menu" role="menu" aria-label="Reasoning level">
          {available.map((level) => (
            <button key={level} type="button" role="menuitemradio" aria-checked={level === shown}
              onClick={() => { setOpen(false); void onSet(level); }}>
              {TITLES[level]}
            </button>
          ))}
          <p><small>Levels appear only for models with verified reasoning support.</small></p>
        </div>
      )}
    </div>
  );
}
'''
io.open(pill, "w", encoding="utf-8", newline="").write(J("\r\n", PILL))
print("ReasoningPill.tsx created")

# ---------------- AskPaige.tsx ----------------
p = r"src\screens\AskPaige.tsx"
raw, nl = load(p)

old_summary = J(nl, '''  const gatewaySummary = ask.status
    ? ask.status.gateways.map((g) => `${g.label}: ${g.reachable ? (g.authenticated ? "ready" : "auth needed") : "offline"}`).join(" · ")
    : "probing…";''')
if old_summary in raw:
    raw = raw.replace(old_summary, J(nl, '''  const gatewaySummary = ask.status
    ? ask.status.gateways.map((g) => `${g.label}: ${gatewayStateLabels[g.state] ?? (g.authenticated ? "Ready" : g.reachable ? "Key needed" : "Offline")}`).join(" · ")
    : "probing…";'''), 1)
    print("gatewaySummary via vocabulary")
else:
    print("WARN gatewaySummary anchor missing")

old_chip = J(nl, '''                healthNode={!hosted && <div className="ask-status-chip" title={gatewaySummary} aria-label={gatewaySummary}>
                  <span className={`ask-dot ${omnirouteHealth?.reachable && omnirouteHealth?.authenticated ? "on" : omnirouteHealth?.reachable ? "warn" : "off"}`} />
                  OmniRoute
                  <span className={`ask-dot ask-dot-second ${openrouterHealth?.authenticated ? "on" : "off"}`} />
                  OpenRouter
                </div>}''')
if old_chip in raw:
    new_chip = J(nl, '''                healthNode={!hosted && <div className="ask-status-chip" title={gatewaySummary} aria-label={gatewaySummary}>
                  <span className={`ask-dot ${dotFor(omnirouteHealth?.state)}`} />
                  OmniRoute
                  <span className={`ask-dot ask-dot-second ${dotFor(openrouterHealth?.state)}`} />
                  OpenRouter
                  {sovereignHealth && <>
                    <span className={`ask-dot ask-dot-second ${dotFor(sovereignHealth?.state)}`} />
                    PAIGE Sovereign
                  </>}
                </div>}''')
    raw = raw.replace(old_chip, new_chip, 1)
    print("chip updated")
else:
    print("WARN chip anchor missing")

anchor = "  const omnirouteHealth = ask.status?.gateways.find((g) => g.gateway === \"omniroute\");"
if anchor in raw and "const dotFor" not in raw:
    raw = raw.replace(anchor, J(nl, '''  const dotFor = (state?: GatewayState) =>
    state === undefined ? "off" : gatewayStateTones[state] === "ready" ? "on" : gatewayStateTones[state] === "attention" ? "warn" : "off";
''' + anchor), 1)

sovereign_anchor = "  const openrouterHealth = ask.status?.gateways.find((g) => g.gateway === \"openrouter-direct\");"
if sovereign_anchor in raw and "sovereignHealth = " not in raw:
    raw = raw.replace(sovereign_anchor, sovereign_anchor + J(nl, '''
  const sovereignHealth = ask.status?.gateways.find((g) => g.gateway === "sovereign");'''), 1)

imp = "import { ModelPicker, modelLabel } from \"./ModelPicker\";"
if imp in raw and "gatewayStateLabels" not in raw:
    raw = raw.replace(imp, imp + J(nl, '''
import { gatewayStateLabels, gatewayStateTones, type GatewayState } from "../types/ask";
import { ReasoningPill } from "./ReasoningPill";'''), 1)

old_model = J(nl, '''                modelNode={!hosted && <div className="ask-composer-model"><ModelPicker status={ask.status} choice={modelChoice} onChange={changeModel}
                  disabled={ask.busy || !ask.status} /></div>}''')
if old_model in raw:
    raw = raw.replace(old_model, J(nl, '''                modelNode={!hosted && <div className="ask-composer-model"><ModelPicker status={ask.status} choice={modelChoice} onChange={changeModel}
                  disabled={ask.busy || !ask.status} />
                  <ReasoningPill status={ask.status} choice={modelChoice} disabled={ask.busy || !ask.status}
                    onSet={ask.setReasoningLevel} /></div>}'''), 1)
    print("pill placed in composer")
else:
    print("WARN model anchor missing")

io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("AskPaige wired")
