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

# ---------------- gateway.rs ----------------
g = r"src\gateway.rs"
lines, nl = load(g)
i = idx(lines, "Omniroute,")
lines[i:i] = ["Sovereign"]
i = idx(lines, 'GatewayId::Omniroute => "omniroute",')
lines[i:i] = ['GatewayId::Sovereign => "sovereign",']
i = idx(lines, 'GatewayId::Omniroute => "OmniRoute (preferred)",')
lines[i:i] = ['GatewayId::Sovereign => "PAIGE Sovereign",']
i = idx(lines, 'GatewayId::Omniroute => "http://127.0.0.1:20128/v1",')
lines[i:i] = ['// Sovereign has NO compile-time URL: it is owner-configured at runtime\n// (never hardcoded). base_url() must never be called for it; use\n// effective_base_url() which reads the sealed runtime config.\nGatewayId::Sovereign => "",']
i = idx(lines, 'GatewayId::Omniroute => Some("auto/best-free"),')
lines[i:i] = ['// Manual-pin only: sovereign is never auto-selected (Owner routing decision).', 'GatewayId::Sovereign => None,']
# effective_base_url + is_sovereign helper after is_test_only
i = idx(lines, "pub fn is_test_only(&self) -> bool {")
end = idx(lines, "}", i)
block = """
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
                .sovereign_endpoint
                .ok_or_else(|| "The sovereign gateway is not configured.".to_string()),
            other => Ok(other.base_url().to_string()),
        }
    }
"""
lines[end + 1:end + 1] = block.split("\n")
# from_key arm
i = idx(lines, '"test-harness" => Some(GatewayId::TestHarness),')
lines[i:i] = ['"sovereign" => Some(GatewayId::Sovereign),']
save(g, lines, nl)
print("gateway.rs patched")

# ---------------- secrets.rs ----------------
s = r"src\secrets.rs"
lines, nl = load(s)
i = idx(lines, "pub struct GatewayConfig {")
lines[i + 1:i + 1] = [
    "/// Owner-configured sovereign inference endpoint (OpenAI-compatible base",
    "/// URL, runtime-configured, never hardcoded). http is permitted only for",
    "/// loopback (the SSM tunnel case); https anywhere.",
    "#[serde(default, skip_serializing_if = \"Option::is_none\")]",
    "pub sovereign_endpoint: Option<String>,",
    "/// DPAPI-protected sovereign API key (base64 of ciphertext). Keyless",
    "/// endpoints are legal (None).",
    "#[serde(default, skip_serializing_if = \"Option::is_none\")]",
    "pub sovereign_key_protected: Option<String>,",
]
i = idx(lines, "openrouter_key_protected: None,")
lines[i:i] = ["sovereign_endpoint: None,", "sovereign_key_protected: None,"]
# methods after clear_openrouter_key closing
i = idx(lines, "pub fn clear_openrouter_key(&mut self) -> Result<(), String> {")
end = idx(lines, "}", i + 1)
methods = """
    /// Strict, provider-independent validation (Owner routing decision 2026-12-24):
    /// https anywhere; http only for 127.0.0.1/localhost/::1 (SSM tunnel); no
    /// credentials, whitespace or control characters; sane length.
    pub fn validate_sovereign_endpoint(value: &str) -> Result<(), String> {
        let url = value.trim();
        if url.is_empty() || url.len() > 2048 || url.chars().any(char::is_control) || url.split_whitespace().count() != 1 {
            return Err("Enter one sovereign endpoint URL (https, or http only for loopback).".into());
        }
        let rest = if let Some(r) = url.strip_prefix("https://") {
            r
        } else if let Some(r) = url.strip_prefix("http://") {
            let host = r.split(['/', '?', '#']).next().unwrap_or("");
            let host = host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host);
            if !matches!(host, "127.0.0.1" | "localhost" | "[::1]" | "::1") {
                return Err("Plain http is allowed only for a loopback sovereign address (use https otherwise).".into());
            }
            r
        } else {
            return Err("The sovereign endpoint must be an http(s) URL.".into());
        };
        let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
        if authority.is_empty() || authority.contains('@') {
            return Err("The sovereign endpoint needs a host and no credentials.".into());
        }
        Ok(())
    }

    pub fn set_sovereign_endpoint(&mut self, url: &str, key: Option<&str>) -> Result<(), String> {
        Self::validate_sovereign_endpoint(url)?;
        self.sovereign_endpoint = Some(url.trim().trim_end_matches('/').to_string());
        match key.map(str::trim).filter(|k| !k.is_empty()) {
            Some(k) => {
                let cipher = dpapi_protect(k.as_bytes())?;
                self.sovereign_key_protected = Some(base64_encode(&cipher));
            }
            None => self.sovereign_key_protected = None,
        }
        self.save()
    }

    pub fn sovereign_key(&self) -> Result<Option<String>, String> {
        match &self.sovereign_key_protected {
            None => Ok(None),
            Some(b64) => {
                let cipher = base64_decode(b64)?;
                let plain = dpapi_unprotect(&cipher)?;
                let s = String::from_utf8(plain).map_err(|_| "stored key is not valid UTF-8".to_string())?;
                Ok(Some(s))
            }
        }
    }

    pub fn clear_sovereign_endpoint(&mut self) -> Result<(), String> {
        self.sovereign_endpoint = None;
        self.sovereign_key_protected = None;
        self.save()
    }
"""
lines[end + 1:end + 1] = methods.split("\n")
save(s, lines, nl)
print("secrets.rs patched")
