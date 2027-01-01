// PAIGE Desktop - engineering inference gateway registry + auto model-selection
// policy (Increment 1E).
//
// This is a fixed, compile-time gateway table inside the Ask PAIGE session
// layer — NOT a general provider registry or a second orchestration engine.
// The fixed table includes a manual-only on-device lane and a separate
// explicitly labeled local test-harness route that is only
// enabled by the `insecure-test-bypass` cargo feature for automated tests.
//
// The model-selection policy is implemented here and unit-tested: PAIGE
// decides which qualified model handles a task based on mode, tool needs,
// context size and live gateway health. Manual pin always wins when valid.

use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------------------
// Gateway registry (compile-time)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GatewayId {
    Sovereign,
    OpenrouterDirect,
    OpencodeGo,
    TestHarness,
}

impl GatewayId {
    pub fn key(&self) -> &'static str {
        match self {
GatewayId::Sovereign => "sovereign",
                        GatewayId::OpenrouterDirect => "openrouter-direct",
                        GatewayId::OpencodeGo => "opencode-go",
            GatewayId::TestHarness => "test-harness",
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
GatewayId::Sovereign => "PAIGE Sovereign",
            GatewayId::OpenrouterDirect => "OpenRouter (direct alternate)",
            GatewayId::OpencodeGo => "OpenCode Go",
            GatewayId::TestHarness => "Local Test Harness (tests only)",
        }
    }

    pub fn base_url(&self) -> &'static str {
        match self {
            // Sovereign has NO compile-time URL: it is owner-configured at runtime
            // (never hardcoded). base_url() must never be called for it; use
            // effective_base_url() which reads the sealed runtime config.
            GatewayId::Sovereign => "",
            GatewayId::OpenrouterDirect => "https://openrouter.ai/api/v1",
            // OpenCode Go: official Go inference base (verified 2026-12-26).
            // The catalog is live and filtered by transport; a Go key is
            // required for inference.
            GatewayId::OpencodeGo => "https://opencode.ai/inference/go/openai/v1",
            // OpenAI-compatible local harness; only reachable when the test
            // feature is enabled and the harness process is running.
            GatewayId::TestHarness => "http://127.0.0.1:41011/v1",
        }
    }

    pub fn is_test_only(&self) -> bool {
        matches!(self, GatewayId::TestHarness)
    }

    /// True for the owner-configured sovereign inference gateway.
    pub fn is_sovereign(&self) -> bool {
        matches!(self, GatewayId::Sovereign)
    }

    /// Runtime-resolved base URL. Non-sovereign gateways keep their static
    /// URLs; the sovereign endpoint comes from the sealed runtime config and
    /// fails closed when unconfigured. Never a hardcoded provider.
    pub fn effective_base_url(&self) -> Result<String, String> {
        match self {
            GatewayId::Sovereign => crate::secrets::GatewayConfig::load()
                .sovereign_base_url
                .ok_or_else(|| "The sovereign gateway is not configured.".to_string()),
            other => Ok(other.base_url().to_string()),
        }
    }


    fn auto_model(&self) -> Option<&'static str> {
        match self {
            // Sovereign has no router alias. Resolve an exact qualified ID from its live catalog.
            GatewayId::Sovereign => None,
            GatewayId::OpenrouterDirect => Some("openrouter/auto"),
            // PAIGE Auto participation for OpenCode Go requires the owner's
            // explicit opt-in (external cloud); manual pin always works.
            GatewayId::OpencodeGo => {
                if crate::secrets::GatewayConfig::load().opencode_go_in_auto {
                    Some("auto")
                } else {
                    None
                }
            }
            GatewayId::TestHarness => None,
        }
    }
}

/// Explicit connection discovery order for the active estate. OmniRoute and
/// Magnitude are retired (R12): they are not registered, listed, probed,
/// selectable, dispatched or eligible for fallback. Auto probes Sovereign separately.
pub const PRODUCTION_GATEWAYS: &[GatewayId] = &[GatewayId::Sovereign, GatewayId::OpenrouterDirect, GatewayId::OpencodeGo];

// ---------------------------------------------------------------------------
// Model catalog + qualification
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
pub struct ModelCandidate {
    /// Fully-qualified model id as sent to the gateway.
    pub id: String,
    pub gateway: String,
    /// Coding quality tier 1..=5 (owner-qualified).
    pub coding_tier: u8,
    /// Tool/function-call support.
    pub tools: bool,
    /// Context window in bytes (approx).
    pub context_bytes: u64,
/// Separated-reasoning support VERIFIED at connect/probe time (never inferred
/// from the model name). Levels are advertised only when verified.
#[serde(default)]
pub reasoning_supported: bool,
#[serde(default)]
pub reasoning_levels: Vec<String>,
/// Image input support verified from the catalog's input modalities.
#[serde(default)]
pub vision_supported: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct GatewayHealth {
    pub gateway: String,
    pub label: String,
    pub reachable: bool,
    pub authenticated: bool,
    pub catalog_count: usize,
    pub detail: String,
    /// A stored credential/endpoint EXISTS for this gateway (may be invalid).
    /// Distinct from `authenticated`, which requires live verification.
    #[serde(default)]
    pub configured: bool,
    /// Derived honest state, serialized for the UI; computed via
    /// GatewayState::derive at every construction site.
    #[serde(default)]
    pub state: GatewayState,
    /// Preference rank (0 = preferred).
    pub rank: usize,
}

/// Honest gateway connection state (six-state vocabulary). Derived ONLY from
/// live probe facts - never inferred from config existence alone.
/// (String labels are set after verbatim extraction from the original
/// 12-25 binary; the enum semantics and mapping are the durable design.)
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum GatewayState {
    /// Live-verified credential AND a non-empty authorized catalog.
    Connected,
    /// Endpoint answered, but the stored credential failed verification.
    NeedsSignIn,
    /// Credential verified, endpoint answered, but zero usable models.
    NoModels,
    /// A credential/endpoint is stored but the endpoint did not answer.
    ConfiguredOffline,
    /// Endpoint answered (public catalog) with no verified credential.
    OnlineUnauthenticated,
    /// A credential is stored on this computer and no check has run against it yet in this session.
    /// Deliberately distinct from ConfiguredOffline: nothing failed and no endpoint was contacted.
    /// Owners were previously told a saved key was missing because an unprobed gateway produced no
    /// status row at all (Owner complaint 2026-12-28).
    SavedUnchecked,
    /// Nothing stored for this gateway.
    #[default]
    NotConfigured,
}

impl GatewayState {
    pub fn derive(configured: bool, reachable: bool, authenticated: bool, catalog_count: usize) -> Self {
        if !configured {
            // An anonymous local endpoint still has an honest non-configured
            // label; reachability shows through detail text.
            return Self::NotConfigured;
        }
        if !reachable {
            return Self::ConfiguredOffline;
        }
        if authenticated {
            if catalog_count == 0 { Self::NoModels } else { Self::Connected }
        } else {
            Self::NeedsSignIn
        }
    }
}

impl GatewayHealth {
    pub fn state(&self) -> GatewayState {
        GatewayState::derive(self.configured, self.reachable, self.authenticated, self.catalog_count)
    }
}


pub const OPENROUTER_KNOWN_MODELS: &[(&str, u8, bool, u64)] = &[
    ("openai/gpt-5.4", 5, true, 400_000),
    ("anthropic/claude-sonnet-4.6", 5, true, 200_000),
    ("z-ai/glm-5.3", 4, true, 200_000),
    ("openai/gpt-5.4-mini", 3, true, 128_000),
];

// Qualified pool for the TEST-ONLY harness gateway (mirrors the harness
// scripts in scripts/test-harness-gateway.mjs; never used in release builds).
pub const TEST_HARNESS_KNOWN_MODELS: &[(&str, u8, bool, u64)] = &[
    ("harness/alpha-coder", 5, true, 128_000),
    ("harness/beta-analyst", 4, true, 128_000),
    ("harness/gamma-mini", 2, false, 8_192),
];

// ---------------------------------------------------------------------------
// Selection policy
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct AskTask {
    pub mode: String,       // "plan" | "build"
    pub message: String,
    pub attachment_bytes: u64,
    pub needs_tools: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct ModelSelection {
    pub selected: Option<ModelCandidate>,
    pub rationale: String,
    /// True when the owner's manual pin was honored.
    pub manual_pin_honored: bool,
    /// Candidates considered, in the order evaluated.
    pub considered: usize,
}

/// Token estimate: ~4 chars per token.
#[allow(dead_code)]
fn estimate_tokens(bytes: u64) -> u64 {
    bytes / 4
}

/// PAIGE's engineering model-selection policy (Auto).
///
/// Quality/fitness first within owner-provided gateways; no silent cost
/// downgrade. Criteria (in declared order):
/// 1. Manual pin wins when present, valid and on a healthy gateway.
/// 2. Only gateways that are reachable AND authenticated are considered.
/// 3. Gateway preference rank (owner preference among active routes).
/// 4. BUILD mode with tool needs requires `tools == true`.
/// 5. Context window must fit the conversation + attachments (with 2x headroom).
/// 6. Prefer the gateway's advertised Auto route when it fits.
/// 7. Highest coding tier wins among other candidates; prefer larger context on ties.
///
/// The policy is pure and unit-tested. `rationale` explains the decision in
/// concise owner-readable language.
pub fn select_model(
    task: &AskTask,
    catalog: &[ModelCandidate],
    health: &[GatewayHealth],
    manual_pin: Option<&str>,
    include_test_gateways: bool,
) -> ModelSelection {
    let healthy: Vec<&GatewayHealth> = health
        .iter()
        .filter(|h| h.reachable && h.authenticated)
        .filter(|h| match GatewayId::from_key(&h.gateway) {
            Some(g) => !g.is_test_only() || include_test_gateways,
            None => false,
        })
        .collect();

    // 1. Manual pin.
    if let Some(pin) = manual_pin {
        // An older ID-only preference has no reliable gateway provenance:
        // the previously selected provider may be missing from today's catalog.
        let Some((gateway, id)) = pin.split_once("::") else {
            return ModelSelection {
                selected: None,
                rationale: format!("Select a gateway for {pin} again in the model picker, or choose PAIGE Auto."),
                manual_pin_honored: false,
                considered: catalog.len(),
            };
        };
        let selected = catalog.iter()
            .find(|c| c.id == id && c.gateway == gateway
                // Capability, not category: any Sovereign entry the owner qualified and the
                // catalog served may carry this turn. Reaching catalog membership already means
                // it is on the owner's roster; tool and Build turns require the entry to advertise
                // tools, which the roster's tool qualification decides (Owner direction 2026-12-28).
                && (gateway != GatewayId::Sovereign.key() ||
                    (c.context_bytes >= required_context_bytes(task)
                        && (!task.needs_tools && task.mode == "plan" || c.tools)))
                && healthy.iter().any(|h| h.gateway == gateway))
            .cloned();
        let rationale = match &selected {
            Some(model) => format!("Manual override honored: {} on {}.", model.id, model.gateway),
            None if is_retired_gateway_key(gateway) => format!(
                "{gateway} was retired from AskPAIGE. Select an approved model or PAIGE Auto to continue."),
            None => format!("{id} on {gateway} is unavailable. Select another model or PAIGE Auto."),
        };
        return ModelSelection {
            manual_pin_honored: selected.is_some(),
            selected,
            rationale,
            considered: catalog.len(),
        };
    }

    auto_select(task, catalog, &healthy)
}

pub(crate) const FREE_HANDOFF_ROUTER: &str = "openrouter/free";

/// Free-only inference policy (Owner directive 2026-12-18): until PAIGE's own
/// serving is qualified, every production inference route must be an
/// explicitly zero-cost free route. Anything else fails closed.
pub fn is_free_route(id: &str) -> bool {
    id == FREE_HANDOFF_ROUTER || id.ends_with(":free")
}

/// Retired services from Owner directive R12 (2027-01-01). They may never be
/// registered, discovered, probed, selected, dispatched or used as fallbacks.
pub fn is_retired_gateway_key(key: &str) -> bool {
    matches!(key, "omniroute" | "magnitude")
}

/// Free eligibility per production gateway. OpenRouter for the free router or
/// :free models; retired services and unknown routes fail closed.
pub fn free_only_route(gateway_key: &str, id: &str) -> bool {
    match gateway_key {
        "sovereign" => is_sovereign_qualified(id),
        "openrouter-direct" => is_free_route(id),
        "test-harness" => true,
        _ => false,
    }
}

pub(crate) fn select_free_handoff_model(
    task: &AskTask, catalog: &[ModelCandidate], health: &[GatewayHealth],
) -> Option<ModelSelection> {
    select_free_tool_model(task, catalog, health,
        "PAIGE Auto selected OpenRouter Free Models Router for the requested native specialist handoff.")
}

pub(crate) fn select_free_tool_model(
    task: &AskTask, catalog: &[ModelCandidate], health: &[GatewayHealth], rationale: &str,
) -> Option<ModelSelection> {
    let gateway = GatewayId::OpenrouterDirect.key();
    if !health.iter().any(|route| route.gateway == gateway && route.reachable && route.authenticated) {
        return None;
    }
    let model = catalog.iter().find(|route| route.gateway == gateway && route.id == FREE_HANDOFF_ROUTER
        && route.tools && route.context_bytes >= required_context_bytes(task))?;
    Some(ModelSelection {
        selected: Some(model.clone()),
        rationale: rationale.into(),
        manual_pin_honored: false,
        considered: catalog.len(),
    })
}

fn required_context_bytes(task: &AskTask) -> u64 {
    task.attachment_bytes
        .saturating_add(task.message.len() as u64)
        .saturating_mul(2)
        .saturating_add(8_192)
}

/// Historical text-completion identities, in preference order. A live,
// authenticated catalog must still advertise the exact ID. This list confers
// no tool, work, or deployment authorization.
pub(crate) const SOVEREIGN_CHAT: [&str; 3] = [
    "/models/qwen3.8-gguf/Qwen3.8-27B-UD-Q4_K_XL.gguf",
    "/models/qwen3.5-9b",
    "/models/qwen3.5-4b",
];

/// Roster-aware qualification: the config list is the authority at runtime, while the
/// built-in const keeps this pure function testable without touching stored config.
pub fn qualified_sovereign(id: &str, roster: &[String]) -> bool {
    roster.iter().any(|entry| entry == id)
}

// ---------------------------------------------------------------------------
// ONE authoritative eligibility registry for PAIGE's own intelligence
// (Model Fabric Capability Parity, Owner direction 2026-12-29).
//
// Before this, eligibility was re-derived at 13 sites with const and config
// disagreeing (docs/MODEL-FABRIC-LIFECYCLE.md §B): a model could be on the
// owner's roster yet const-blocked, silently chat-only. These functions are now
// the ONLY way any caller asks "is this her model, and with what provenance".
// The const SOVEREIGN_CHAT remains only as the seed for the config default
// (secrets::default_sovereign_models); at runtime the stored roster decides.
// ---------------------------------------------------------------------------

/// Where a capability claim comes from. Owner ruling 2026-12-29 (parity plan A2): the
/// stored roster IS the runtime authority - a Declared roster entry (owner assertion about
/// the served artifact) qualifies the lanes, and Probed is the stronger, expiry-bound
/// evidence tier kept for diagnostics and any future tightening; production decisions read
/// provenance presence, not its strength (round-4 LOW-1 reconciliation: the former "BUILD
/// advertisement requires Probed" wording overclaimed against the roster-authority ruling).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ToolProvenance {
    /// Owner listed the model as tool-qualified (Models & Connections assertion).
    Declared,
    /// The two-step chained tool fixture actually executed against this id.
    Probed,
}

/// Chat qualification for PAIGE's own models, straight from the stored roster.
pub fn sovereign_chat_qualified(id: &str, cfg: &crate::secrets::GatewayConfig) -> bool {
    qualified_sovereign(id, &cfg.sovereign_roster())
}

/// Which roster entry is the primary engineering model (was: hardcoded const index 0).
pub fn sovereign_primary(cfg: &crate::secrets::GatewayConfig) -> Option<String> {
    cfg.sovereign_roster().first().cloned()
}

/// Tool provenance for a sovereign id, resolved once, from config. Roster membership is
/// prerequisite - provenance for a model that is no longer hers is nothing. A PROBE EXPIRES
/// (review M3): evidence older than the staleness bound demotes to Declared, so a silently
/// swapped artifact under the same id cannot keep build strength forever. Roster[0] fallback
/// semantics are preserved (a blank tool list declares the primary), never invented.
pub fn sovereign_tool_provenance(id: &str, cfg: &crate::secrets::GatewayConfig) -> Option<ToolProvenance> {
    if !sovereign_chat_qualified(id, cfg) { return None; }
    const PROBE_MAX_AGE_MS: u64 = 14 * 24 * 60 * 60 * 1000;   // 14 days
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    if cfg.sovereign_tools_probed.iter().any(|probe|
        probe.id == id && probe.at_ms <= now_ms && now_ms - probe.at_ms <= PROBE_MAX_AGE_MS) {
        return Some(ToolProvenance::Probed);
    }
    cfg.sovereign_tool_models().iter().any(|m| m == id).then_some(ToolProvenance::Declared)
}

/// True only when the model's tool qualification is Probed. No production lane branches on
/// it today (roster authority above); the qualification tests pin the ladder so any future
/// strength-gated decision has a verified predicate.
#[cfg(test)]
pub fn sovereign_tools_probed(id: &str, cfg: &crate::secrets::GatewayConfig) -> bool {
    matches!(sovereign_tool_provenance(id, cfg), Some(ToolProvenance::Probed))
}


pub fn is_sovereign_qualified(id: &str) -> bool {
    sovereign_chat_qualified(id, &crate::secrets::GatewayConfig::for_decisions())
}

fn auto_select(task: &AskTask, catalog: &[ModelCandidate], healthy: &[&GatewayHealth]) -> ModelSelection {
    if healthy.is_empty() {
        return ModelSelection {
            selected: None,
            rationale: "No gateway is both reachable and authenticated. Connect a gateway in Models & Connections.".to_string(),
            manual_pin_honored: false,
            considered: catalog.len(),
        };
    }

    // Rank gateways by owner preference.
    let mut ranked_gateways: Vec<&GatewayHealth> = healthy.iter().copied()
        .filter(|h| match GatewayId::from_key(&h.gateway) {
            // The owner's Auto scope is decided by the caller from config, so this selector
            // stays pure and unit-testable (SEIR): what arrives here is already what the
            // owner allowed. Only the Go opt-in is consulted directly, as before.
            Some(GatewayId::OpencodeGo) => crate::secrets::GatewayConfig::load().opencode_go_in_auto,
            Some(_) => true,
            None => false,
        })
        .collect();
    ranked_gateways.sort_by_key(|h| (h.gateway != "sovereign", h.rank));

    let needed_bytes = required_context_bytes(task);

    let mut best: Option<(&ModelCandidate, &GatewayHealth, String)> = None;
    for gw in &ranked_gateways {
        let mut candidates: Vec<&ModelCandidate> = catalog.iter().filter(|c| c.gateway == gw.gateway).collect();
        if gw.gateway == "sovereign" {
            // Her own intelligence serves every workload its qualified capabilities allow,
            // including tool and Build turns (Owner direction 2026-12-28). What a candidate may
            // do comes from the catalog entry the roster produced, never from an assumption that
            // a sovereign model is chat-only.
            let tool_turn = task.needs_tools || task.mode == "build";
            candidates.retain(|c| c.context_bytes >= needed_bytes && (!tool_turn || c.tools));
            // Preference order is the owner's ROSTER (review M1), not the const; with the
            // default config the two are identical, so behavior is preserved and testable.
            let roster = crate::secrets::GatewayConfig::for_decisions().sovereign_roster();
            if let Some(model) = candidates.into_iter()
                .min_by_key(|c| roster.iter().position(|id| *id == c.id).unwrap_or(usize::MAX)) {
                return ModelSelection {
                    selected: Some(model.clone()),
                    rationale: format!("PAIGE Auto selected {} on Sovereign for {}.", model.id,
                        if tool_turn { "project work" } else { "text chat" }),
                    manual_pin_honored: false,
                    considered: catalog.len(),
                };
            }
            continue;
        }
        if candidates.is_empty() {
            continue;
        }
        // 4. BUILD + tools requirement.
        if task.needs_tools || task.mode == "build" {
            candidates.retain(|c| c.tools);
            if candidates.is_empty() {
                continue;
            }
        }
        let auto_model = GatewayId::from_key(&gw.gateway).and_then(|id| id.auto_model());
        if let Some(route) = candidates.iter().find(|c| {
            Some(c.id.as_str()) == auto_model && c.context_bytes >= needed_bytes
        }) {
            return ModelSelection {
                selected: Some((*route).clone()),
                rationale: format!("Auto selected the advertised route {} on {}.", route.id, gw.gateway),
                manual_pin_honored: false,
                considered: catalog.len(),
            };
        }

        // 5. Context fit. An Auto route outside its context budget can only be
        // considered under the existing best-effort policy.
        let ctx_fit_empty = !candidates.iter().any(|c| c.context_bytes >= needed_bytes);
        let pool: Vec<&&ModelCandidate> = if ctx_fit_empty {
            candidates.iter().collect()
        } else {
            candidates.iter().filter(|c| c.context_bytes >= needed_bytes).collect()
        };
        // 6. Highest coding tier; tie-break on larger context.
        let pick = pool.iter().max_by_key(|c| (c.coding_tier, c.context_bytes)).unwrap();
        let ctx_note = if ctx_fit_empty {
            " (warning: context window smaller than estimated need)"
        } else {
            ""
        };
        let reason = format!(
            "Auto selected {} on {}: coding tier {}/5, tools={}, ~{}KB context, gateway rank {}{}. Mode {}.",
            pick.id,
            gw.gateway,
            pick.coding_tier,
            pick.tools,
            pick.context_bytes / 1024,
            gw.rank + 1,
            ctx_note,
            task.mode.to_uppercase()
        );
        best = Some((pick, gw, reason));
        break; // first healthy gateway in preference order that has a qualifying model
    }

    match best {
        Some((c, _gw, reason)) => ModelSelection {
            selected: Some((*c).clone()),
            rationale: reason,
            manual_pin_honored: false,
            considered: catalog.len(),
        },
        None => ModelSelection {
            selected: None,
            rationale: "No qualified model matched the task on any healthy gateway.".to_string(),
            manual_pin_honored: false,
            considered: catalog.len(),
        },
    }
}

impl GatewayId {
    pub fn from_key(key: &str) -> Option<GatewayId> {
        match key {
            "openrouter-direct" => Some(GatewayId::OpenrouterDirect),
            "sovereign" => Some(GatewayId::Sovereign),
            "opencode-go" => Some(GatewayId::OpencodeGo),
            "test-harness" => Some(GatewayId::TestHarness),
            _ => None,
        }
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gateway_state_derivation_is_exhaustive_and_honest() {
        use GatewayState::*;
        assert_eq!(GatewayState::derive(false, false, false, 0), NotConfigured);
        assert_eq!(GatewayState::derive(false, true, false, 12), NotConfigured);
        assert_eq!(GatewayState::derive(true, false, false, 0), ConfiguredOffline);
        assert_eq!(GatewayState::derive(true, true, false, 0), NeedsSignIn);
        assert_eq!(GatewayState::derive(true, true, true, 0), NoModels);
        assert_eq!(GatewayState::derive(true, true, true, 7), Connected);
    }

    #[test]
    fn sovereign_roster_requires_the_exact_qualified_artifact() {
        let cfg = crate::secrets::GatewayConfig::default();
        for id in SOVEREIGN_CHAT { assert!(qualified_sovereign(id, &cfg.sovereign_roster())); }
        for id in ["/models/qwen3.8-27b-fp8", "Qwen3.5-9B-Instruct",
                   "/models/qwen3.5-4b-extra", "/models/qwen4-27b", "qwen39-120b", ""] {
            assert!(!qualified_sovereign(id, &cfg.sovereign_roster()));
        }
    }

    #[test]
    fn roster_is_the_single_authority_without_rebuild() {
        let mut cfg = crate::secrets::GatewayConfig::default();
        cfg.sovereign_models = vec!["/models/qwen4-35b-a3b".to_string(),
            "/models/qwen3.5-4b".to_string()];
        assert!(sovereign_chat_qualified("/models/qwen4-35b-a3b", &cfg));
        assert!(!sovereign_chat_qualified(SOVEREIGN_CHAT[0], &cfg));
        assert_eq!(sovereign_primary(&cfg).as_deref(), Some("/models/qwen4-35b-a3b"));
    }

    #[test]
    fn tool_provenance_is_resolved_once_and_never_invented() {
        use crate::secrets::SovereignProbe;
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        let mut cfg = crate::secrets::GatewayConfig::default();
        assert_eq!(sovereign_tool_provenance(SOVEREIGN_CHAT[0], &cfg), Some(ToolProvenance::Declared));
        assert_eq!(sovereign_tool_provenance("/models/qwen3.5-4b", &cfg), None);
        assert!(!sovereign_tools_probed(SOVEREIGN_CHAT[0], &cfg));
        cfg.sovereign_tools_probed = vec![SovereignProbe {
            id: "/models/qwen3.5-4b".into(), at_ms: now_ms, fixture: "two-step-chained-file".into() }];
        assert_eq!(sovereign_tool_provenance("/models/qwen3.5-4b", &cfg), Some(ToolProvenance::Probed));
        assert!(sovereign_tools_probed("/models/qwen3.5-4b", &cfg));
        cfg.sovereign_tools_probed = vec![SovereignProbe {
            id: "/models/qwen3.5-4b".into(), at_ms: now_ms - 15 * 24 * 60 * 60 * 1000,
            fixture: "two-step-chained-file".into() }];
        assert_eq!(sovereign_tool_provenance("/models/qwen3.5-4b", &cfg), None);
        assert!(!sovereign_tools_probed("/models/qwen3.5-4b", &cfg));
        cfg.sovereign_tools_probed = vec![SovereignProbe {
            id: "/models/qwen4-35b-a3b".into(), at_ms: now_ms, fixture: "x".into() }];
        assert_eq!(sovereign_tool_provenance("/models/qwen4-35b-a3b", &cfg), None);
    }

    fn health(gateway: &str, reachable: bool, authenticated: bool, rank: usize) -> GatewayHealth {
        GatewayHealth {
            gateway: gateway.to_string(),
            label: gateway.to_string(),
            reachable,
            authenticated,
            catalog_count: 0,
            detail: String::new(),
            configured: reachable,
            state: if reachable && authenticated {
                GatewayState::Connected
            } else if reachable {
                GatewayState::NeedsSignIn
            } else {
                GatewayState::ConfiguredOffline
            },
            rank,
        }
    }

    fn candidate(id: &str, gateway: &str, tier: u8, tools: bool, ctx: u64) -> ModelCandidate {
        ModelCandidate {
            id: id.to_string(),
            gateway: gateway.to_string(),
            coding_tier: tier,
            tools,
            context_bytes: ctx,
            reasoning_supported: false, reasoning_levels: Vec::new(), vision_supported: false,
        }
    }

    fn healthy_all() -> Vec<GatewayHealth> {
        vec![health("openrouter-direct", true, true, 0)]
    }

    fn task(mode: &str, needs_tools: bool, attachment_bytes: u64) -> AskTask {
        AskTask { mode: mode.into(), message: "x".into(), attachment_bytes, needs_tools }
    }

    #[test]
    fn explicit_handoff_prefers_only_the_healthy_free_tool_router() {
        let task = AskTask { mode: "plan".into(), message: "Delegate to a supporting specialist".into(),
            attachment_bytes: 0, needs_tools: true };
        let paid = candidate("openrouter/auto", "openrouter-direct", 5, true, 128_000);
        let free = candidate("openrouter/free", "openrouter-direct", 3, true, 128_000);
        assert!(select_free_handoff_model(&task, &[paid.clone()], &healthy_all()).is_none());
        assert!(select_free_handoff_model(&task, &[free.clone()], &[health("openrouter-direct", true, false, 0)]).is_none());
        let model = select_free_handoff_model(&task, &[paid, free], &healthy_all()).unwrap();
        assert!(!model.manual_pin_honored);
        assert_eq!(model.selected.unwrap().id, "openrouter/free");
    }

    #[test]
    fn auto_prefers_sovereign_with_qualifying_model() {
        let mut cfg = crate::secrets::GatewayConfig::default();
        cfg.sovereign_models = vec!["/models/qwen3.5-4b".into()];
        let catalog = vec![
            candidate("/models/qwen3.5-4b", "sovereign", 5, true, 400_000),
            candidate("openai/gpt-5.4", "openrouter-direct", 5, true, 400_000),
        ];
        let hs = vec![
            health("openrouter-direct", true, true, 0),
            health("sovereign", true, true, 1),
        ];
        let sel = select_model(&task("build", true, 0), &catalog, &hs, None, false);
        assert_eq!(sel.selected.unwrap().gateway, "sovereign");
        assert!(!sel.manual_pin_honored);
        assert!(sel.rationale.contains("Auto selected"));
    }

    #[test]
    fn auto_falls_back_to_openrouter_when_sovereign_unavailable() {
        let catalog = vec![
            candidate("/models/qwen3.5-4b", "sovereign", 5, true, 400_000),
            candidate("openai/gpt-5.4", "openrouter-direct", 5, true, 400_000),
        ];
        let hs = vec![
            health("sovereign", false, false, 1),
            health("openrouter-direct", true, true, 0),
        ];
        let sel = select_model(&task("build", true, 0), &catalog, &hs, None, false);
        assert_eq!(sel.selected.unwrap().gateway, "openrouter-direct");
    }

    #[test]
    fn auto_prefers_the_advertised_router_on_each_healthy_gateway() {
        let catalog = vec![
            candidate("openrouter/auto", "openrouter-direct", 3, true, 128_000),
            candidate("openai/gpt-5.4", "openrouter-direct", 5, true, 400_000),
        ];
        let primary = select_model(&task("build", true, 0), &catalog, &healthy_all(), None, false).selected.unwrap();
        assert_eq!((primary.gateway.as_str(), primary.id.as_str()), ("openrouter-direct", "openrouter/auto"));
    }

    #[test]
    fn qualified_selection_stays_on_the_gateway_chosen_by_the_owner() {
        let catalog = vec![
            candidate("openrouter/auto", "openrouter-direct", 4, true, 128_000),
        ];
        let mut healths = healthy_all();
        let pin = Some("openrouter-direct::openrouter/auto");
        let selected = select_model(&task("plan", false, 0), &catalog, &healths, pin, false).selected.unwrap();
        assert_eq!(selected.gateway, "openrouter-direct");
        healths[0].authenticated = false;
        let unavailable = select_model(&task("plan", false, 0), &catalog, &healths, pin, false);
        assert!(unavailable.selected.is_none());
        assert!(unavailable.rationale.contains("is unavailable"));
        let legacy = select_model(&task("plan", false, 0), &catalog, &healthy_all(), Some("openrouter/auto"), false);
        assert!(legacy.selected.is_none());
        assert!(legacy.rationale.contains("Select a gateway"));
    }

    #[test]
    fn auto_requires_tools_for_build() {
        let catalog = vec![
            candidate("nocode/beta", "openrouter-direct", 4, false, 100_000),
            candidate("coder/alpha", "openrouter-direct", 3, true, 100_000),
        ];
        let sel = select_model(&task("build", true, 0), &catalog, &healthy_all(), None, false);
        assert_eq!(sel.selected.unwrap().id, "coder/alpha");
    }

    #[test]
    fn plan_can_use_non_tool_model() {
        let catalog = vec![candidate("nocode/beta", "openrouter-direct", 5, false, 400_000)];
        let sel = select_model(&task("plan", false, 0), &catalog, &healthy_all(), None, false);
        assert!(sel.selected.is_some(), "PLAN mode should allow non-tool models");
    }

    #[test]
    fn context_fit_surfaces_best_effort_warning() {
        let catalog = vec![candidate("small/ctx", "openrouter-direct", 5, true, 8_192)];
        let sel = select_model(&task("build", true, 64_000), &catalog, &healthy_all(), None, false);
        assert!(sel.rationale.contains("warning: context window smaller"));
    }

    #[test]
    fn manual_pin_is_honored() {
        let catalog = vec![candidate("openai/gpt-5.4", "openrouter-direct", 5, true, 400_000)];
        let sel = select_model(&task("plan", false, 0), &catalog, &healthy_all(),
            Some("openrouter-direct::openai/gpt-5.4"), false);
        assert_eq!(sel.selected.unwrap().id, "openai/gpt-5.4");
        assert!(sel.manual_pin_honored);
        assert!(sel.rationale.contains("Manual override honored"));
    }

    #[test]
    fn manual_pin_on_unhealthy_gateway_requests_reselection() {
        let catalog = vec![candidate("openai/gpt-5.4", "openrouter-direct", 5, true, 400_000)];
        let hs = vec![health("openrouter-direct", false, false, 0)];
        let sel = select_model(&task("plan", false, 0), &catalog, &hs,
            Some("openrouter-direct::openai/gpt-5.4"), false);
        assert!(!sel.manual_pin_honored);
        assert!(sel.selected.is_none());
        assert!(sel.rationale.contains("is unavailable"));
    }

    #[test]
    fn unknown_or_retired_pin_requests_reselection_with_explicit_remedy() {
        let catalog = vec![candidate("openrouter/openai/gpt-5.4", "openrouter-direct", 5, true, 400_000)];
        let sel = select_model(&task("plan", false, 0), &catalog, &healthy_all(),
            Some("openrouter-direct::nope/model"), false);
        assert!(!sel.manual_pin_honored && sel.selected.is_none());
        assert!(sel.rationale.contains("is unavailable"));
        for pin in ["omniroute::auto/best-free", "magnitude::hf:unsloth/Qwen3.5-0.8B-GGUF/Qwen3.5-0.8B-Q4_K_M.gguf"] {
            let retired = select_model(&task("plan", false, 0), &catalog, &healthy_all(), Some(pin), false);
            assert!(!retired.manual_pin_honored && retired.selected.is_none());
            assert!(retired.rationale.contains("retired from AskPAIGE"), "{}", retired.rationale);
        }
    }

    #[test]
    fn no_healthy_gateway_reports_truthfully() {
        let catalog = vec![candidate("openai/gpt-5.4", "openrouter-direct", 5, true, 400_000)];
        let hs = vec![health("openrouter-direct", true, false, 0)];
        let sel = select_model(&task("build", true, 0), &catalog, &hs, None, false);
        assert!(sel.selected.is_none());
        assert!(sel.rationale.contains("No gateway is both reachable and authenticated"));
    }

    #[test]
    fn tier_beats_gateway_order_within_same_gateway() {
        let catalog = vec![
            candidate("mid/tier", "openrouter-direct", 3, true, 400_000),
            candidate("top/tier", "openrouter-direct", 5, true, 100_000),
        ];
        let sel = select_model(&task("build", true, 0), &catalog, &healthy_all(), None, false);
        assert_eq!(sel.selected.unwrap().id, "top/tier");
    }

    #[test]
    fn retired_gateways_are_absent_and_never_silently_selected() {
        assert!(is_retired_gateway_key("omniroute"));
        assert!(is_retired_gateway_key("magnitude"));
        assert!(!is_retired_gateway_key("sovereign"));
        assert!(!is_retired_gateway_key("openrouter-direct"));
        assert_eq!(GatewayId::from_key("omniroute"), None);
        assert_eq!(GatewayId::from_key("magnitude"), None);
        let keys: Vec<&str> = PRODUCTION_GATEWAYS.iter().map(|g| g.key()).collect();
        assert_eq!(keys, vec!["sovereign", "openrouter-direct", "opencode-go"]);
        assert!(!keys.contains(&"omniroute") && !keys.contains(&"magnitude"));
        // Even a stale catalog + health row naming a retired route can never be
        // chosen by Auto, and never acts as a fallback for another route.
        let catalog = vec![
            candidate("auto/best-free", "omniroute", 5, true, 400_000),
            candidate("hf:unsloth/Qwen3.5-0.8B-GGUF/Qwen3.5-0.8B-Q4_K_M.gguf", "magnitude", 5, true, 400_000),
        ];
        let hs = vec![
            health("omniroute", true, true, 0),
            health("magnitude", true, true, 1),
        ];
        let sel = select_model(&task("plan", false, 0), &catalog, &hs, None, false);
        assert!(sel.selected.is_none());
        assert!(sel.rationale.contains("No gateway is both reachable and authenticated"));
    }

    #[test]
    fn estimate_tokens_sane() {
        assert_eq!(estimate_tokens(400), 100);
    }

    #[test]
    fn free_only_policy_excludes_every_paid_route() {
        for free in ["openrouter/free", "z-ai/glm-5.3:free", "meta-llama/llama-4:free"] {
            assert!(is_free_route(free), "{free} should be free");
        }
        for paid in ["openai/gpt-5.4", "openrouter/auto", "anthropic/claude-sonnet-4.6", "openrouter/free-pro"] {
            assert!(!is_free_route(paid), "{paid} must not be treated as free");
        }
        assert!(free_only_route("openrouter-direct", "openrouter/free"));
        assert!(!free_only_route("openrouter-direct", "openai/gpt-5.4"));
        assert!(!free_only_route("omniroute", "auto/best-free"));
        assert!(!free_only_route("magnitude", "hf:unsloth/Qwen3.5-0.8B-GGUF/Qwen3.5-0.8B-Q4_K_M.gguf"));
        assert!(free_only_route("test-harness", "harness/alpha-coder"),
            "the local harness is not a production inference route");
        assert!(!free_only_route("unknown-route", "anything"));
    }

    #[test]
    fn opencode_go_identity_and_owner_gated_auto_participation() {
        use crate::secrets::scope_test_config_dir;
        let gw = GatewayId::OpencodeGo;
        assert_eq!(gw.key(), "opencode-go");
        assert_eq!(gw.label(), "OpenCode Go");
        assert_eq!(gw.base_url(), "https://opencode.ai/inference/go/openai/v1");
        assert_eq!(GatewayId::from_key("opencode-go"), Some(GatewayId::OpencodeGo));
        assert!(gw.effective_base_url().is_ok());
        let _scope = scope_test_config_dir("opencode_go_auto");
        let mut cfg = crate::secrets::GatewayConfig::default();
        cfg.save().unwrap();
        let catalog = vec![candidate("opencode-go/auto", "opencode-go", 4, true, 200_000)];
        let hs = vec![health("opencode-go", true, true, 0)];
        let off = select_model(&task("plan", false, 0), &catalog, &hs, None, false);
        assert!(off.selected.is_none(), "explicit opt-in is required before PAIGE Auto may use OpenCode Go");
        let manual = select_model(&task("plan", false, 0), &catalog, &hs, Some("opencode-go::opencode-go/auto"), false);
        assert!(manual.manual_pin_honored, "manual pin works regardless of Auto participation");
        assert_eq!(manual.selected.unwrap().gateway, "opencode-go");
        cfg.set_opencode_go_in_auto(true).unwrap();
        let on = select_model(&task("plan", false, 0), &catalog, &hs, None, false);
        assert_eq!(on.selected.unwrap().gateway, "opencode-go");
    }
}
