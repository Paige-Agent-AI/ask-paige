use serde::Serialize;
use serde_json::Value;
use std::time::Instant;

#[derive(Default, Serialize)]
pub(crate) struct RoundEvidence {
    pub request_bytes: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selected_inputs: Option<Value>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    opencode_go_billing: Option<OpenCodeGoBilling>,
    #[serde(skip)]
    opencode_go_usage_seen: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capacity_pool: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capacity_admission: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capacity_wait_ms: Option<u128>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capacity_permit: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub execution_started_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub execution_finished_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transport_receipt: Option<Value>,
    pub finish_reason: Option<String>,
    pub returned_tool_calls: Option<usize>,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum OpenCodeBillingSource {
    Free,
    Balance,
    Go,
    GoPlus,
    Byok,
}

#[derive(PartialEq, Serialize)]
struct OpenCodeGoBilling {
    source: OpenCodeBillingSource,
    reported_cost_usd: f64,
    list_cost_usd: Option<f64>,
    allowance_usd: Option<f64>,
    estimated: bool,
}

impl OpenCodeGoBilling {
    fn from_usage(usage: &Value) -> Option<Self> {
        let opencode = usage.get("opencode")?;
        let source = match opencode["billing_source"].as_str()? {
            "free" => OpenCodeBillingSource::Free,
            "balance" => OpenCodeBillingSource::Balance,
            "go" => OpenCodeBillingSource::Go,
            "go-plus" => OpenCodeBillingSource::GoPlus,
            "byok" => OpenCodeBillingSource::Byok,
            _ => return None,
        };
        let reported_cost_usd = nonnegative_usd(&usage["cost"])?;
        let estimated = match opencode.get("estimated") {
            None => false,
            Some(value) => value.as_bool()?,
        };
        if (estimated && source != OpenCodeBillingSource::Byok)
            || (matches!(source, OpenCodeBillingSource::Free | OpenCodeBillingSource::Go | OpenCodeBillingSource::GoPlus)
                && reported_cost_usd != 0.0)
        {
            return None;
        }
        Some(Self {
            source,
            reported_cost_usd,
            list_cost_usd: nonnegative_usd(&opencode["list_cost"]),
            allowance_usd: nonnegative_usd(&opencode["allowance"]),
            estimated,
        })
    }
}

fn nonnegative_usd(value: &Value) -> Option<f64> {
    value.as_f64().filter(|amount| amount.is_finite() && *amount >= 0.0)
}

fn label(value: Option<&str>) -> Option<String> {
    value.filter(|value| !value.is_empty() && value.len() <= 128
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || b" ._:/-".contains(&byte)))
        .map(str::to_owned)
}

impl RoundEvidence {
    pub(crate) fn read_headers(&mut self, response: &ureq::Response, omniroute: bool) {
        self.http_status = Some(response.status());
        if !omniroute { return; }
        self.request_id = label(response.header("X-OmniRoute-Request-Id"));
        self.reported_model = label(response.header("X-OmniRoute-Model"));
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

    // Call only for the authenticated OpenCode Go response. This receipt records
    // the reported result of a request and does not grant spending authority.
    pub(crate) fn observe_opencode_go_usage(&mut self, chunk: &Value) {
        let Some(usage) = chunk.get("usage").filter(|usage| usage.is_object()) else {
            return;
        };
        if !chunk["choices"].as_array().is_some_and(Vec::is_empty) {
            return;
        }
        let billing = OpenCodeGoBilling::from_usage(usage);
        if !self.opencode_go_usage_seen {
            self.opencode_go_billing = billing;
        } else if self.opencode_go_billing != billing {
            self.opencode_go_billing = None;
        }
        self.opencode_go_usage_seen = true;
    }

    pub(crate) fn observe(&mut self, chunk: &Value, started: Instant) {
        if self.request_id.is_none() { self.request_id = label(chunk["id"].as_str()); }
        if self.reported_model.is_none() { self.reported_model = label(chunk["model"].as_str()); }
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn open_code_go_reports_included_and_prepaid_usage_separately() {
        let mut included = RoundEvidence::default();
        included.observe_opencode_go_usage(&json!({"choices": [], "usage": {
            "cost": 0.0, "opencode": {"billing_source": "go-plus", "list_cost": 0.012, "allowance": 0.024}
        }}));
        let included = serde_json::to_value(&included).unwrap();
        let included = &included["opencode_go_billing"];
        assert_eq!(included["source"], "go-plus");
        assert_eq!(included["reported_cost_usd"], 0.0);
        assert_eq!(included["allowance_usd"], 0.024);

        let mut prepaid = RoundEvidence::default();
        prepaid.observe_opencode_go_usage(&json!({"choices": [], "usage": {
            "cost": 0.012, "opencode": {"billing_source": "balance", "list_cost": 0.012}
        }}));
        let prepaid = serde_json::to_value(&prepaid).unwrap();
        let prepaid = &prepaid["opencode_go_billing"];
        assert_eq!(prepaid["source"], "balance");
        assert_eq!(prepaid["reported_cost_usd"], 0.012);
        assert!(prepaid["allowance_usd"].is_null());
    }

    #[test]
    fn open_code_go_does_not_infer_billing_source_or_zero_cost() {
        let valid = json!({"choices": [], "usage": {
            "cost": 0.012, "opencode": {"billing_source": "balance"}
        }});
        let mut other_route = RoundEvidence::default();
        other_route.observe(&valid, Instant::now());
        assert!(other_route.opencode_go_billing.is_none());

        let mut go = RoundEvidence::default();
        go.observe_opencode_go_usage(&json!({"choices": [{"finish_reason":"stop"}], "usage": valid["usage"]}));
        assert!(go.opencode_go_billing.is_none());

        for usage in [
            json!({"opencode": {"billing_source":"balance"}}),
            json!({"cost":-0.012,"opencode": {"billing_source":"balance"}}),
            json!({"cost":0.012,"opencode": {"billing_source":"free"}}),
            json!({"cost":0.012,"opencode": {"billing_source":"balance","estimated":true}}),
            json!({"cost":0,"opencode": {"billing_source":"unrecognized"}}),
        ] {
            let mut receipt = RoundEvidence::default();
            receipt.observe_opencode_go_usage(&json!({"choices": [], "usage": usage}));
            assert!(serde_json::to_value(&receipt).unwrap().get("opencode_go_billing").is_none());
        }
    }

    #[test]
    fn open_code_go_conflicting_terminal_usage_remains_unverified() {
        let original = json!({"choices": [], "usage": {"cost": 0, "opencode": {"billing_source": "go"}}});
        let conflict = json!({"choices": [], "usage": {"cost": 0.012, "opencode": {"billing_source": "balance"}}});
        let mut receipt = RoundEvidence::default();
        receipt.observe_opencode_go_usage(&original);
        receipt.observe_opencode_go_usage(&original);
        assert_eq!(serde_json::to_value(&receipt).unwrap()["opencode_go_billing"]["source"], "go");
        receipt.observe_opencode_go_usage(&conflict);
        receipt.observe_opencode_go_usage(&original);
        assert!(receipt.opencode_go_billing.is_none());
    }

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
}
