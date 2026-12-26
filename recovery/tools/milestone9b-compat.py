import io

p = r"src\secrets.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

i = find("pub sovereign_endpoint: Option<String>,")
lines[i - 1] = '#[serde(default, skip_serializing_if = "Option::is_none", alias = "sovereign_endpoint")]'
lines[i] = "    pub sovereign_base_url: Option<String>,"
j = find("sovereign_endpoint: None,")
lines[j] = lines[j].replace("sovereign_endpoint: None,", "sovereign_base_url: None,")
for k, l in enumerate(lines):
    if "self.sovereign_endpoint" in l:
        lines[k] = l.replace("self.sovereign_endpoint", "self.sovereign_base_url")
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("secrets.rs: field renamed + alias")

p2 = r"src\gateway.rs"
raw = io.open(p2, encoding="utf-8", newline="").read()
assert ".sovereign_endpoint" in raw
raw = raw.replace(".sovereign_endpoint", ".sovereign_base_url", 1)
io.open(p2, "w", encoding="utf-8", newline="").write(raw)
print("gateway.rs: accessor updated")

# compat test: exact shape the ORIGINAL 12-25 binary wrote (live %APPDATA% evidence,
# keys elided - they are DPAPI ciphertext and never parsed here).
p3 = r"src\secrets.rs"
raw = io.open(p3, encoding="utf-8", newline="").read()
anchor = "    fn default_selection"
assert raw.count("    fn default_selection") >= 1
test = '''/// Original-format compatibility (recorded live evidence 2026-12-25): the
/// installed binary's gateways.json used sovereign_base_url; a rebuilt app
/// MUST load it and must keep writing it. Unknown owner fields (e.g. the
/// schedule window) are ignored, never fatal.
#[cfg(test)]
fn owner_config_shape_roundtrips() {
    let original = r#"{"openrouter_key_protected":"AAAA","selection":"auto","sovereign_base_url":"http://127.0.0.1:8000/v1","sovereign_key_protected":"BBBB","sovereign_window":{"enabled":true,"start_hour":10,"end_hour":22},"sovereign_reasoning_verified":true}"#;
    let cfg: GatewayConfig = serde_json::from_str(original).expect("owner config must load");
    assert_eq!(cfg.sovereign_base_url.as_deref(), Some("http://127.0.0.1:8000/v1"));
    let out = serde_json::to_string(&cfg).unwrap();
    assert!(out.contains("sovereign_base_url"), "canonical key preserved on save");
}

'''
# find tests module and inject as #[test] fn inside it
i = raw.find("#[cfg(test)]\nmod tests {")
if i < 0:
    i = raw.find("#[cfg(test)]\r\nmod tests {")
assert i >= 0, "secrets.rs tests module not found"
j = raw.find("\n", i) + 1
test_fn = test.replace("fn owner_config_shape_roundtrips", "#[test]\n    fn owner_config_shape_roundtrips")
raw = raw[:j] + test_fn + raw[j:]
io.open(p3, "w", encoding="utf-8", newline="").write(raw)
print("compat test injected")
