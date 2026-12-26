import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def idx(lines, text, start=0):
    for i in range(start, len(lines)):
        if lines[i].strip() == text:
            return i
    raise AssertionError("not found: " + text)

# ---------------- ask.rs: connect/disconnect commands ----------------
a = r"src\ask.rs"
lines, nl = load(a)
i = idx(lines, "fn tool_definitions() -> Vec<serde_json::Value> {")
cmd = '''/// Configure the owner's sovereign inference endpoint (provider-independent,
/// runtime-configurable; no endpoint is hardcoded). Rebuilt onto the recovery
/// base to the recorded 12-24 acceptance behavior: verified against its live
/// /models catalog BEFORE storing anything (verify-before-store).
#[tauri::command]
pub fn ask_connect_sovereign(url: String, key: Option<String>) -> Result<serde_json::Value, String> {
    let url = url.trim().trim_end_matches('/').to_string();
    crate::secrets::GatewayConfig::validate_sovereign_endpoint(&url)?;
    let key = key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
    let probe = format!("{url}/models");
    let mut req = ureq::get(&probe).timeout(std::time::Duration::from_secs(15));
    if let Some(k) = &key {
        req = req.set("Authorization", &format!("Bearer {k}"));
    }
    let body = match req.call() {
        Ok(r) if (200..300).contains(&r.status()) => {
            let mut bytes = Vec::new();
            use std::io::Read;
            r.into_reader().take(1_000_001).read_to_end(&mut bytes)
                .map_err(|_| "The sovereign catalog could not be read.".to_string())?;
            if bytes.len() > 1_000_000 { return Err("The sovereign catalog response is too large.".into()); }
            String::from_utf8_lossy(&bytes).to_string()
        }
        Ok(r) if r.status() == 401 || r.status() == 403 =>
            return Err("The sovereign endpoint rejected the key; nothing was stored".to_string()),
        Ok(r) => return Err(format!("The sovereign endpoint returned HTTP {}", r.status())),
        Err(e) => return Err(format!("network: {e}")),
    };
    let count = serde_json::from_str::<serde_json::Value>(&body)
        .ok()
        .and_then(|v| v.get("data").and_then(|d| d.as_array()).map(|a| a.len()))
        .ok_or("The sovereign endpoint did not serve a usable model catalog; nothing was stored")?;
    if count == 0 {
        return Err("The sovereign catalog is empty; nothing was stored".to_string());
    }
    let mut config = crate::secrets::GatewayConfig::load();
    config.set_sovereign_endpoint(&url, key.as_deref())?;
    Ok(serde_json::json!({"connected": true, "endpoint": url, "models": count}))
}

/// Disconnect clears BOTH the endpoint and the sealed key (fail-closed reverse).
#[tauri::command]
pub fn ask_disconnect_sovereign() -> Result<serde_json::Value, String> {
    let mut config = crate::secrets::GatewayConfig::load();
    config.clear_sovereign_endpoint()?;
    Ok(serde_json::json!({"connected": false}))
}

'''
lines[i:i] = cmd.split("\n")
# tests: endpoint validation cases (append to existing tests mod)
t = idx(lines, "mod tests {", i)
end = idx(lines, "}", t)  # first closing (safe: first fn is small) — instead find LAST } of file
end = len(lines) - 1
while lines[end].strip() != "}":
    end -= 1
tests = '''
    #[test]
    fn sovereign_endpoint_validation_is_strict_and_provider_independent() {
        use crate::secrets::GatewayConfig as G;
        for url in ["https://inference.example.com/v1", "http://127.0.0.1:8000/v1",
            "http://localhost:8000/v1", "https://host.test:8443/base/v1"] {
            assert!(G::validate_sovereign_endpoint(url).is_ok(), "{url} must be accepted");
        }
        for url in ["http://example.com/v1", "https://user:pw@host.test/v1",
            "http://10.0.0.5:8000/v1", "ftp://host.test/x", "https:///no-host",
            "", "https://a b/v1"] {
            assert!(G::validate_sovereign_endpoint(url).is_err(), "{url} must be rejected");
        }
    }
'''
lines[end:end] = tests.split("\n")
save(a, lines, nl)
print("ask.rs patched")

# ---------------- lib.rs registration ----------------
l = r"src\lib.rs"
lines, nl = load(l)
i = idx(lines, "ask_send,") if any(x.strip().startswith("ask_send,") for x in lines) else idx(lines, "ask::ask_send,")
lines[i:i] = ["ask::ask_connect_sovereign,", "ask::ask_disconnect_sovereign,"]
save(l, lines, nl)
print("lib.rs patched")
