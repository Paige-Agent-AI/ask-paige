import io

p = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri\src\gateway.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

anchor = "    #[test]" + nl + "    fn ledger_normalization_matches_family_and_size_only()"
assert raw.count(anchor) == 1
tests = '''    #[test]
    fn opencode_go_identity_and_routing_rules() {
        let gw = GatewayId::OpencodeGo;
        assert_eq!(gw.key(), "opencode-go");
        assert_eq!(gw.label(), "OpenCode Go");
        assert_eq!(gw.base_url(), "https://opencode.ai/inference/go/openai/v1");
        // Static rule: no compile-time-only auto route; participation in PAIGE
        // Auto is decided by the (default-off) owner preference, never silently.
        assert!(!matches!(gw, GatewayId::Sovereign | GatewayId::TestHarness));
        assert!(gw.effective_base_url().is_ok());
    }

    #[test]
    fn opencode_go_present_in_production_order_without_displacing_sovereign() {
        let keys: Vec<&str> = PRODUCTION_GATEWAYS.iter().map(|g| g.key()).collect();
        assert_eq!(keys, vec!["omniroute", "sovereign", "openrouter-direct", "opencode-go"]);
    }

'''.replace("\n", nl)
raw = raw.replace(anchor, tests + anchor, 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)

# secrets.rs: shape test for new fields
q = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri\src\secrets.rs"
raw = io.open(q, encoding="utf-8", newline="").read()
anchor2 = "    fn seir_gate_requires_marker_and_env()"
t2 = '''    #[test]
    #[cfg(test)]
    fn opencode_go_fields_default_closed_and_serializable() {
        let cfg = GatewayConfig::default();
        assert!(!cfg.opencode_go_in_auto);
        assert!(cfg.opencode_go_key_protected.is_none());
        let text = serde_json::to_string(&cfg).unwrap();
        assert!(!text.contains("opencode_go_in_auto"), "false must not serialize");
        assert!(!text.contains("opencode_go_key_protected"), "none must not serialize");
        let back: GatewayConfig = serde_json::from_str(r#"{"opencode_go_in_auto":true,"opencode_go_key_protected":"AAA"}"#).unwrap();
        assert!(back.opencode_go_in_auto);
    }

'''.replace("\n", nl)
i = raw.find(anchor2)
raw = raw[:i] + t2 + raw[i:]
io.open(q, "w", encoding="utf-8", newline="").write(raw)
print("tests staged in verify tree")
