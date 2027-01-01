import { useId, useRef, useState } from "react";
import { pickerChoiceChecking } from "../ask/pickerDiscovery";
import { ChevronRightIcon } from "../components/Icons";
import { gatewayStateLabels, type AskStatus, type ModelCandidate } from "../types/ask";

const gatewayNames: Record<string, string> = {
  "openrouter-direct": "OpenRouter",
  "opencode-go": "OpenCode Go",
  sovereign: "PAIGE Sovereign",
  "test-harness": "Test gateway",
};

const routeLabels: Record<string, string> = {
  "openrouter-direct::openrouter/auto": "OpenRouter · Auto",
  "openrouter-direct::openrouter/free": "OpenRouter · Free",
};

// Display only. Keep the exact catalog ID for selection, search and receipts.
const privateLabels: Record<string, string> = {
  "sovereign::/models/qwen3.8-gguf/Qwen3.8-27B-UD-Q4_K_XL.gguf": "Qwen 3.8 27B",
  "sovereign::/models/qwen3.5-9b": "Qwen 3.5 9B",
  "sovereign::/models/qwen3.5-4b": "Qwen 3.5 4B",
};

function modelKey(model: ModelCandidate) {
  return `${model.gateway}::${model.id}`;
}

// A verified subscription can still be paused. Only display the short,
// sanitized native availability messages, never an arbitrary provider error.
export function goAvailability(status: AskStatus | null) {
  if (!status) return null;
  const gateway = status.gateways.find(item => item.gateway === "opencode-go");
  if (!gateway) return { label: "Not checked", detail: "OpenCode Go hasn’t been checked yet." };
  if (gateway.detail?.startsWith("Go paused:")) return { label: "Paused", detail: gateway.detail };
  if (gateway.detail?.startsWith("Go unavailable:")) return { label: "Unavailable", detail: gateway.detail };
  if (gateway.reachable && gateway.authenticated &&
      !status.catalog.some(model => model.gateway === "opencode-go" && model.id.trim())) {
    return { label: "No models", detail: "OpenCode Go returned no compatible models." };
  }
  return null;
}

export function goSelectionBlock(status: AskStatus | null, choice: string | null, override: string | null,
  canPinGo: boolean, refreshing: boolean): string | null {
  if (!choice?.startsWith("opencode-go::")) return null;
  if (choice !== override) return "Choose a model for this chat. OpenCode Go requires a manual selection.";
  if (!canPinGo) return "OpenCode Go does the chat-only work it can be verified for. For tools, Build mode or a project chat, turn on \u201cProject work on Go\u201d in Models & Connections \u2192 OpenCode Go \u2192 Details, or choose another model.";
  if (refreshing) return "Checking OpenCode Go…";
  const go = goAvailability(status);
  if (go?.label === "Paused") return "Go is paused. Open the model picker for details or choose another model.";
  if (!status || go ||
      !status.gateways.some(g => g.gateway === "opencode-go" && g.reachable && g.authenticated) ||
      !status.catalog.some(m => m.gateway === "opencode-go" && m.id.trim() && modelKey(m) === choice)) {
    return "Open the model picker to refresh Go or choose another model.";
  }
  return null;
}

// A saved address alone says nothing about current access or model availability.
export function privateChatStatus(status: AskStatus | null) {
  const route = status?.gateways.find(item => item.gateway === "sovereign");
  if (!route) return { label: "Not checked", help: "Refresh status to check private chat.", tone: "" };
  if (route.state === "connected" && route.reachable && route.authenticated && route.catalog_count > 0
    && status?.catalog.some(model => model.gateway === "sovereign" && model.id.trim())) {
    return { label: "Available", help: "In Plan, try 'Read src/main.rs and explain it' with Qwen 3.8. PAIGE Auto uses PAIGE Sovereign.", tone: "connection-ready" };
  }
  if (route.state === "needs_sign_in" || route.state === "online_unauthenticated") {
    return { label: "Access needed", help: "PAIGE couldn’t verify access. Refresh status to try again.", tone: "connection-attention" };
  }
  if (route.state === "no_models") {
    return { label: "No models", help: "Refresh status in a moment to check for available models.", tone: "connection-attention" };
  }
  if (route.detail?.startsWith("Configured. Outside local availability.")) {
    return { label: "Closed", help: "Private chat is outside its available hours.", tone: "connection-offline" };
  }
  return { label: "Unavailable", help: "Check your connection and try again.", tone: "connection-offline" };
}

export function connectionMessage(message: string) {
  if (/No gateway is both reachable|No qualified model|No model qualified/i.test(message)) {
    return "No suitable model is available. Refresh status or choose another model.";
  }
  if (/\bHTTP (401|403)\b|unauthorized|forbidden|api[ _-]?key/i.test(message)) {
    return "PAIGE couldn’t verify access. Check the connection and try again.";
  }
  if (/gateway request failed|gateway returned|sovereign endpoint|\bHTTP \d{3}\b|127\.0\.0\.1|connect(?:ion)? refused|timed out|\b(?:SSM|AWS|DPAPI)\b/i.test(message)) {
    return "PAIGE couldn’t reach the model. Check your connection and try again.";
  }
  return message;
}

export function modelLabel(choice: string | null) {
  if (!choice || choice === "auto") return "PAIGE Auto";
  if (Object.prototype.hasOwnProperty.call(privateLabels, choice)) return privateLabels[choice];
  if (Object.prototype.hasOwnProperty.call(routeLabels, choice)) return routeLabels[choice];
  return choice.includes("::") ? choice.split("::", 2)[1] : choice;
}

interface ModelPickerProps {
  status: AskStatus | null;
  choice: string | null;
  disabled: boolean;
  onConnections?: () => void;
  onRefresh?: () => Promise<void>;
  onOpen?: () => void;
  checkingRoutes?: readonly string[];
  refreshing?: boolean;
  refreshFailed?: boolean;
  canPinGo?: boolean;
  inheritedGo?: boolean;
  onChange: (value: string) => Promise<void>;
}

export function ModelPicker({ status, choice, disabled, onChange, onConnections,
  onRefresh, onOpen, checkingRoutes, refreshing = false, refreshFailed = false, canPinGo = false, inheritedGo = false }: ModelPickerProps) {
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const ready = new Set(status?.gateways.filter((gateway) => gateway.reachable && gateway.authenticated)
    .map((gateway) => gateway.gateway));
  const catalog = new Map(status?.catalog.filter((model) => model.id.trim() && ready.has(model.gateway))
    .map((model) => [modelKey(model), model]));
  const gateway = choice?.includes("::") ? choice.split("::", 1)[0] : null;
  const selectedLabel = gateway && choice && !(choice in routeLabels)
    ? `${modelLabel(choice)} · ${gatewayNames[gateway] ?? gateway}`
    : modelLabel(choice);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matchesQuery = (value: string) => terms.every((term) => value.toLowerCase().includes(term));
  const openRouterListing = new Map(
    (ready.has("openrouter-direct") ? status?.openrouter_discovery ?? [] : [])
      .map(model => [model.id, model]),
  );
  const listedOnly = [...openRouterListing.values()].filter(model =>
    !catalog.has("openrouter-direct::" + model.id) && matchesQuery(model.id + " OpenRouter"));
  const matches = [...catalog].filter(([key, model]) =>
    matchesQuery(`${modelLabel(key)} ${model.id} ${model.gateway} ${gatewayNames[model.gateway] ?? model.gateway}`));
  const showPaigeAuto = matchesQuery("PAIGE Auto");
  const autoChoices = matches.filter(([key]) => key in routeLabels);
  const models = matches.filter(([key]) => !(key in routeLabels));

  const go = goAvailability(status);
  const pinState = gateway === "opencode-go" && choice
    ? go?.label ?? (inheritedGo ? "Select in chat" : !catalog.has(choice) ? "Unavailable" : null)
    : null;
  const label = pinState ? pinState + " · " + selectedLabel : selectedLabel;
  const goReasonId = panelId + "-go-status";
  const goNotice = go && (gateway === "opencode-go" || models.some(([, m]) => m.gateway === "opencode-go")
    || matchesQuery("OpenCode Go opencode-go") && (go.label !== "Not checked" || query.trim()))
    ? go.detail : !canPinGo && models.some(([, model]) => model.gateway === "opencode-go")
      ? "Go is chat-only in this conversation. Either start a chat with no project, or turn on \u201cProject work on Go\u201d in Models & Connections \u2192 OpenCode Go \u2192 Details \u2014 then choose it here." : "";
  const notice = refreshing ? (catalog.size && checkingRoutes ? "Checking more connections…" : "Checking model connections…")
    : refreshFailed ? "Couldn’t check models. Try Refresh models again."
    : onRefresh && !status ? "Checking model status…"
    : goNotice ? goNotice
    : onRefresh && !catalog.size && !listedOnly.length ? "No models available. Refresh models or check Models & Connections."
    : !showPaigeAuto && !matches.length && !listedOnly.length ? "No models match your search." : "";

  function close() {
    setOpen(false);
    setQuery("");
  }

  const checkingChoice = (key: string) => checkingRoutes ? pickerChoiceChecking(key, checkingRoutes) : refreshing;

  function pick(key: string) {
    if (checkingChoice(key) || (key.startsWith("opencode-go::") && (!canPinGo || go || !catalog.has(key)))) return;
    close();
    trigger.current?.focus();
    void onChange(key);
  }

  return (
    <div className="ask-model"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          close();
          trigger.current?.focus();
        }
      }}>
      {!onConnections && <span className="ask-model-label" aria-hidden="true">Model</span>}
      <button ref={trigger} type="button" className="ask-model-trigger" disabled={disabled}
        aria-expanded={open && !disabled} aria-controls={open && !disabled ? panelId : undefined}
        aria-label={`Model: ${label}`} title={label}
        onClick={() => {
          if (open) close();
          else {
            setOpen(true);
            onOpen?.();
          }
        }}>
        <span>{label}</span>
        <span aria-hidden="true">⌄</span>
      </button>
      {open && !disabled && (
        <div className="ask-model-panel" id={panelId} role="region" aria-label="Choose a model">
          <div className="ask-model-search-row">
            <input className="ask-model-search" type="search" aria-label="Search models"
              placeholder={onRefresh ? "Search models" : "Search models or providers"} autoFocus value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  event.currentTarget.closest(".ask-model-panel")?.querySelector<HTMLButtonElement>(".ask-model-options button:enabled")?.focus();
                }
              }} />
            {onRefresh && <button type="button" className="ask-refresh-models"
              aria-disabled={refreshing} onClick={() => { if (!refreshing) void onRefresh(); }}>
              Refresh models
            </button>}
          </div>
          {notice && <p className="ask-model-notice" id={goReasonId} role="status">{notice}</p>}
          <div className="ask-model-options" aria-busy={checkingRoutes ? refreshing && catalog.size === 0 : refreshing}>
            {showPaigeAuto && (
              <button type="button" disabled={!status || checkingChoice("auto")} aria-pressed={!choice || choice === "auto"} onClick={() => pick("auto")}>
                <strong>PAIGE Auto</strong>
                <small>Uses PAIGE Sovereign.</small>
              </button>
            )}
            {autoChoices.map(([key]) => (
              <button key={key} type="button" disabled={checkingChoice(key)} aria-pressed={choice === key} onClick={() => pick(key)}>
                <strong>{routeLabels[key]}</strong>
                <small>{key === "openrouter-direct::openrouter/auto" ? "May use paid models"
                  : "Free model pool"}</small>
              </button>
            ))}
            {models.map(([key, model]) => {
              const isGo = model.gateway === "opencode-go";
              const media = model.gateway === "openrouter-direct"
                ? openRouterListing.get(model.id)?.input_modalities.filter(value => value !== "text")
                : undefined;
              const blocked = isGo && (!!go || !canPinGo);
              return (
                <button key={key} type="button" disabled={checkingChoice(key) || blocked}
                  aria-describedby={blocked ? goReasonId : undefined} aria-pressed={!inheritedGo && choice === key}
                  onClick={() => pick(key)}>
                  <strong>{privateLabels[key] ?? model.id}</strong>
                  <small>{gatewayNames[model.gateway] ?? model.gateway}
                    {isGo ? " · " + (go?.label ?? "Plan · no project")
                      : privateLabels[key] === "Qwen 3.8 27B" ? " · Chat and source review" : ""}
                    {!!media?.length && " · Provider lists " + media.join(", ") + " input"}</small>
                </button>
              );
            })}
            {listedOnly.map(model => {
              const media = model.input_modalities.filter(value => value !== "text");
              return (
                <button key={"openrouter-listing:" + model.id} type="button" disabled>
                  <strong>{model.id}</strong>
                  <small>OpenRouter · No authorized chat route
                    {!!media.length && " · Provider lists " + media.join(", ") + " input"}</small>
                </button>
              );
            })}
          </div>
          {onConnections && <div className="ask-model-connections">
            {status?.gateways.length ? <dl aria-label="Connection status">
              {status.gateways.map(item => <div key={item.gateway}>
                <dt>{gatewayNames[item.gateway] ?? item.label}</dt>
                <dd>{item.gateway === "sovereign" ? privateChatStatus(status).label
                  : item.gateway === "opencode-go" && go ? go.label : gatewayStateLabels[item.state] ?? "Status unavailable"}</dd>
              </div>)}
            </dl> : null}
            <button type="button" onClick={() => { close(); onConnections(); }}>
              Models &amp; Connections <ChevronRightIcon width={15} height={15} aria-hidden />
            </button>
          </div>}
        </div>
      )}
    </div>
  );
}
