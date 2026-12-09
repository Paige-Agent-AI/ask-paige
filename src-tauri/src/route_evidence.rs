use serde::Serialize;
use serde_json::Value;
use std::time::Instant;

#[derive(Default, Serialize)]
pub(crate) struct RoundEvidence {
    pub request_bytes: usize,
    pub elapsed_ms: u128,
    pub first_output_ms: Option<u128>,
    pub http_status: Option<u16>,
    pub request_id: Option<String>,
    pub provider: Option<String>,
    pub reported_model: Option<String>,
    pub strategy: Option<String>,
    pub gateway_latency_ms: Option<u64>,
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    pub cached_prompt_tokens: Option<u64>,
    pub cost_usd: Option<f64>,
    pub finish_reason: Option<String>,
    pub returned_tool_calls: Option<usize>,
    /// Every distinct model the gateway reported during this round, in order.
    /// A router can switch the upstream model between chunks; that must stay visible.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reported_models: Vec<String>,
    /// Which mechanism supplied `reported_model`: `gateway_header` or `stream_chunk`.
    #[serde(skip)]
    model_source: Option<&'static str>,
}

/// The identity Ask PAIGE may truthfully attribute an inference round to.
///
/// `model` and `provider` are the literal string `unknown` when the gateway did
/// not report them. They are never back-filled from the requested candidate id,
/// because a router alias does not identify the model that actually served the
/// request.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct ServingIdentity {
    pub model: String,
    pub provider: String,
    /// `gateway_header`, `stream_chunk`, or `unknown`.
    pub source: String,
    /// Number of distinct models the gateway named during this round.
    pub variants: usize,
}

impl ServingIdentity {
    /// Explicit unknown identity: never fabricated from the requested route.
    pub(crate) fn unknown() -> Self {
        Self { model: "unknown".into(), provider: "unknown".into(), source: "unknown".into(), variants: 0 }
    }

    pub(crate) fn known_model(&self) -> Option<&str> {
        (self.model != "unknown").then_some(self.model.as_str())
    }

    pub(crate) fn known_provider(&self) -> Option<&str> {
        (self.provider != "unknown").then_some(self.provider.as_str())
    }

    /// Compact, human-readable attribution such as `vendor/model · provider`.
    pub(crate) fn label(&self) -> String {
        match (self.known_model(), self.known_provider()) {
            (Some(model), Some(provider)) => format!("{model} · {provider}"),
            (Some(model), None) => model.to_string(),
            (None, Some(provider)) => format!("unknown model · {provider}"),
            (None, None) => "unknown model · unknown provider".to_string(),
        }
    }
}

/// A route label is untrusted gateway output. Keep it printable, bounded and
/// free of control characters, but do not reject legitimate model names: real
/// ids contain `()`, `+`, `@`, `#`, `,` and non-ASCII characters.
fn label(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty() && value.len() <= 128
            && !value.chars().any(char::is_control))
        .map(str::to_owned)
}

impl RoundEvidence {
    pub(crate) fn read_headers(&mut self, response: &ureq::Response, omniroute: bool) {
        self.http_status = Some(response.status());
        if !omniroute { return; }
        self.request_id = label(response.header("X-OmniRoute-Request-Id"));
        if let Some(model) = label(response.header("X-OmniRoute-Model")) {
            self.reported_model = Some(model);
            self.model_source = Some("gateway_header");
        }
        self.provider = label(response.header("X-OmniRoute-Provider"));
        self.decision(response.header("X-OmniRoute-Decision"));
    }

    fn decision(&mut self, value: Option<&str>) {
        for field in value.unwrap_or_default().split(';') {
            let Some((key, value)) = field.trim().split_once('=') else { continue };
            let value = value.trim();
            match key {
                "strategy" => self.strategy = label(Some(value)),
                "provider" if self.provider.is_none() => self.provider = label(Some(value)),
                "latency_ms" => self.gateway_latency_ms = value.parse().ok(),
                _ => {}
            }
        }
    }

    pub(crate) fn observe(&mut self, chunk: &Value, started: Instant) {
        if self.request_id.is_none() { self.request_id = label(chunk["id"].as_str()); }
        if let Some(model) = label(chunk["model"].as_str()) {
            if self.reported_model.as_deref() != Some(model.as_str()) {
                if !self.reported_models.contains(&model) {
                    self.reported_models.push(model.clone());
                }
                self.reported_model = Some(model);
                self.model_source = Some("stream_chunk");
            }
        }
        if self.provider.is_none() { self.provider = label(chunk["provider"].as_str()); }
        if let Some(usage) = chunk.get("usage").filter(|usage| usage.is_object()) {
            self.prompt_tokens = usage["prompt_tokens"].as_u64().or(self.prompt_tokens);
            self.completion_tokens = usage["completion_tokens"].as_u64().or(self.completion_tokens);
            self.cached_prompt_tokens = usage["prompt_tokens_details"]["cached_tokens"].as_u64().or(self.cached_prompt_tokens);
            self.cost_usd = usage["cost"].as_f64().filter(|cost| cost.is_finite() && *cost >= 0.0).or(self.cost_usd);
        }
        if self.first_output_ms.is_none() && chunk["choices"].as_array().is_some_and(|choices|
            choices.iter().any(|choice| {
                let delta = &choice["delta"];
                delta["content"].as_str().is_some_and(|text| !text.is_empty())
                    || delta["tool_calls"].as_array().is_some_and(|calls| calls.iter().any(|call|
                        ["name", "arguments"].iter().any(|field|
                            call["function"][*field].as_str().is_some_and(|value| !value.is_empty()))))
            })) {
            self.first_output_ms = Some(started.elapsed().as_millis());
        }
    }

    /// Attribution for this round, with unknowns stated as unknown rather than
    /// inferred from the requested route.
    pub(crate) fn serving(&self) -> ServingIdentity {
        ServingIdentity {
            model: self.reported_model.clone().unwrap_or_else(|| "unknown".into()),
            provider: self.provider.clone().unwrap_or_else(|| "unknown".into()),
            source: self.model_source.unwrap_or("unknown").to_string(),
            variants: self.reported_models.len(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn records_actual_output_and_ignores_unknown_header_fields() {
        let mut round = RoundEvidence::default();
        round.decision(Some("strategy=priority; provider=cloudflare-playground; latency_ms=834; token=should-not-be-saved"));
        assert_eq!(round.provider.as_deref(), Some("cloudflare-playground"));
        assert_eq!(round.strategy.as_deref(), Some("priority"));
        assert_eq!(round.gateway_latency_ms, Some(834));
        let clock = Instant::now();
        round.observe(&json!({"choices":[{"delta":{"role":"assistant"}}]}), clock);
        assert!(round.first_output_ms.is_none());
        round.observe(&json!({"model":"a/actual-model","choices":[{"delta":{"tool_calls":[{"function":{"name":"read_file"}}]}}]}), clock);
        round.observe(&json!({"usage":{"prompt_tokens":200,"completion_tokens":30,"prompt_tokens_details":{"cached_tokens":100},"cost":0.01}}), clock);
        assert!(round.first_output_ms.is_some());
        assert_eq!(round.reported_model.as_deref(), Some("a/actual-model"));
        assert_eq!(round.cached_prompt_tokens, Some(100));
        assert!(!serde_json::to_string(&round).unwrap().contains("should-not-be-saved"));
    }

    #[test]
    fn serving_states_unknown_instead_of_reusing_the_requested_route() {
        let round = RoundEvidence::default();
        let serving = round.serving();
        assert_eq!(serving.model, "unknown");
        assert_eq!(serving.provider, "unknown");
        assert_eq!(serving.source, "unknown");
        assert_eq!(serving.label(), "unknown model · unknown provider");
        assert!(serving.known_model().is_none());
    }

    #[test]
    fn a_router_switch_stays_visible_and_the_latest_model_wins() {
        let clock = Instant::now();
        let mut round = RoundEvidence::default();
        round.observe(&json!({"model":"vendor/first","choices":[{"delta":{"content":"a"}}]}), clock);
        round.observe(&json!({"model":"vendor/second","choices":[{"delta":{"content":"b"}}]}), clock);
        let serving = round.serving();
        assert_eq!(serving.model, "vendor/second");
        assert_eq!(serving.source, "stream_chunk");
        assert_eq!(serving.variants, 2);
    }

    #[test]
    fn legitimate_model_names_survive_the_label_filter() {
        assert_eq!(label(Some("meta-llama/llama-3.3-70b-instruct:free")).as_deref(),
            Some("meta-llama/llama-3.3-70b-instruct:free"));
        assert_eq!(label(Some("Qwen (2.5) Coder + Plus")).as_deref(), Some("Qwen (2.5) Coder + Plus"));
        assert_eq!(label(Some("ki zmò-Ünïcode")).as_deref(), Some("ki zmò-Ünïcode"));
        // Control characters and unbounded values are still rejected.
        assert!(label(Some("bad\r\nInjected: yes")).is_none());
        assert!(label(Some(&"x".repeat(129))).is_none());
        assert!(label(Some("   ")).is_none());
    }
}
