import io, os

p = r"src\ask.rs"
lines = None
nl = "\r\n"
raw = io.open(p, encoding="utf-8", newline="").read()
lines = [l.rstrip("\r") for l in raw.split("\n")]
if any("\r\n" in raw[:4000] for _ in [0]):
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:70])

# 1) go_catalog function inserted next to verify_opencode_go_key
i = find("fn verify_opencode_go_key(key: &str) -> Result<bool, String> {")
fn = '''/// Live Go catalog filtered to the transport this desktop build speaks:
/// models whose record exposes `api.chat-completions`. Anthropic-native-only
/// models are EXCLUDED (never mis-routed); embeddings/decisions filtered by
/// type. Authenticated listing reflects exactly what the owner's key can call.
fn opencode_go_catalog(key: &str) -> Result<Vec<String>, String> {
    let resp = ureq::get("https://opencode.ai/inference/go/v1/models")
        .timeout(std::time::Duration::from_secs(20))
        .set("Authorization", &format!("Bearer {key}"))
        .call()
        .map_err(|e| format!("Go catalog unreachable: {e}"))?;
    let body = resp.into_string().map_err(|e| format!("Go catalog unreadable: {e}"))?;
    let val: serde_json::Value = serde_json::from_str(&body).map_err(|_| "Go catalog malformed".to_string())?;
    let mut ids = Vec::new();
    if let Some(arr) = val.get("data").and_then(|d| d.as_array()) {
        for m in arr {
            if m.get("type").and_then(|t| t.as_str()).unwrap_or("chat") != "chat" { continue; }
            if m.get("api").and_then(|a| a.get("chat-completions")).is_some() {
                if let Some(id) = m.get("id").and_then(|i| i.as_str()) { ids.push(id.to_string()); }
            }
        }
    }
    Ok(ids)
}

'''.split("\n")
lines[i:i] = fn

# 2) route probe_gateways' catalog fetch for opencode-go through the filtered list
j = find("match fetch_catalog(gw, key.as_deref()) {")
lines[j:j] = [
    "        let fetched = if matches!(gw, GatewayId::OpencodeGo) {",
    "            // Authenticated, transport-filtered listing; key presence was",
    "            // established by verify_opencode_go_key above.",
    "            match (&key, authenticated_precheck_unused_placeholder) {",
    "                _ => unreachable!(),",
    "            }",
    "        } else { fetch_catalog(gw, key.as_deref()) };",
]
# simpler: replace the whole match line with a precomputed variable
del lines[j + 1:j + 7]
lines[j:j + 1] = [
    "        let fetched = if matches!(gw, GatewayId::OpencodeGo) {",
    "            match key.as_deref() {",
    "                Some(k) if key_verified => opencode_go_catalog(k).map(|ids| (ids, true, None)),",
    "                _ => Err(\"no verified Go key\".to_string()),",
    "            }",
    "        } else {",
    "            fetch_catalog(gw, key.as_deref())",
    "        };",
    "        match fetched {",
]
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("ask.rs: filtered Go catalog wired")
