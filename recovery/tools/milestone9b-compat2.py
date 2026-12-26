import io

p = r"src\secrets.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

if "owner_config_shape_roundtrips" in raw:
    print("already injected"); raise SystemExit

i = raw.find("mod tests {")
assert i > 0
j = raw.find("use super::*;", i)
assert j > 0
k = raw.find("\n", j) + 1

test = (
    nl + nl +
    "    /// Original-format compatibility (recorded live evidence 2026-12-25): the" + nl +
    "    /// installed binary's gateways.json used sovereign_base_url; a rebuilt app" + nl +
    "    /// MUST load it and must keep writing it. Unknown owner fields (e.g. the" + nl +
    "    /// schedule window) are ignored, never fatal." + nl +
    "    #[test]" + nl +
    "    fn owner_config_shape_roundtrips() {" + nl +
    '        let original = r#"{"openrouter_key_protected":"AAAA","selection":"auto","sovereign_base_url":"http://127.0.0.1:8000/v1","sovereign_key_protected":"BBBB","sovereign_window":{"enabled":true,"start_hour":10,"end_hour":22},"sovereign_reasoning_verified":true}"#;' + nl +
    "        let cfg: GatewayConfig = serde_json::from_str(original).expect(\"owner config must load\");" + nl +
    '        assert_eq!(cfg.sovereign_base_url.as_deref(), Some("http://127.0.0.1:8000/v1"));' + nl +
    "        let out = serde_json::to_string(&cfg).unwrap();" + nl +
    '        assert!(out.contains("sovereign_base_url"), "canonical key preserved on save");' + nl +
    "    }" + nl
)
raw = raw[:k] + test + raw[k:]
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("compat test injected at real anchor")
