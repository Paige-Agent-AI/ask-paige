import { useEffect, useRef, useState } from "react";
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

  const available = ["auto", ...ORDER.filter((level) => (model.reasoning_levels ?? []).includes(level))];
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
          <p><small>{model.gateway === "opencode-go"
            ? "You allowed project work on OpenCode Go. Its levels are your choice, not a check PAIGE ran \u2014 leave Auto if a reply comes back empty."
            : "Levels appear only for models with verified reasoning support."}</small></p>
        </div>
      )}
    </div>
  );
}
