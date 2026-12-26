import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

# ---------------- secrets.rs: persisted verification flag ----------------
p = r"src\secrets.rs"
lines, nl = load(p)
i = find(lines, "pub sovereign_key_protected: Option<String>,")
lines[i + 1:i + 1] = [
    "    /// Separated-reasoning VERIFIED live at the last sovereign connect",
    "    /// (non-empty reasoning_content on a probe). Controls catalog",
    "    /// advertisement: levels are only offered when this is true.",
    "    #[serde(default, skip_serializing_if = \"std::ops::Not::not\")]",
    "    pub sovereign_reasoning_verified: bool,",
]
j = find(lines, "sovereign_key_protected: None,")
lines[j + 1:j + 1] = ["            sovereign_reasoning_verified: false,"]
# clear on disconnect
k = find(lines, "pub fn clear_sovereign_endpoint")
m = find(lines, "self.sovereign_base_url = None;", k)
lines[m + 1:m + 1] = ["        self.sovereign_reasoning_verified = false;"]
# setter used by connect
n = find(lines, "pub fn clear_sovereign_endpoint")
lines[n:n] = ("    pub fn set_sovereign_reasoning_verified(&mut self, verified: bool) -> Result<(), String> {"
              + nl + "        self.sovereign_reasoning_verified = verified;"
              + nl + "        self.save()"
              + nl + "    }"
              + nl).split(nl)
save(p, lines, nl)
print("secrets.rs: verified flag persisted")

# ---------------- ask.rs: connect stores it; catalog advertises it ----------------
a = r"src\ask.rs"
lines, nl = load(a)
i = find(lines, "config.set_sovereign_endpoint(&url, key.as_deref())?;")
lines[i + 1:i + 1] = ["    config.set_sovereign_reasoning_verified(reasoning_verified)?;"]

# build_catalog: sovereign advertises verified reasoning (levels are the
# engine-supported set verified through the thinking channel).
j = find(lines, "fn build_catalog(")
k = find(lines, "    let mut out: Vec<ModelCandidate> = catalog_ids", j)
lines[k:k] = [
    "    // Sovereign models inherit the CONNECT-VERIFIED separated-reasoning",
    "    // fact (never name-inferred): only then are levels advertised.",
    "    let sov_reasoning_verified = matches!(gateway, GatewayId::Sovereign)",
    "        && crate::secrets::GatewayConfig::load().sovereign_reasoning_verified;",
]
m = find(lines, "reasoning_supported: false, reasoning_levels: Vec::new(), vision_supported: false,", k)
lines[m] = ("            reasoning_supported: sov_reasoning_verified,"
            + nl + "            reasoning_levels: if sov_reasoning_verified {"
            + nl + "                vec![\"off\".to_string(), \"minimal\".to_string(), \"low\".to_string(),"
            + nl + "                    \"medium\".to_string(), \"high\".to_string()]"
            + nl + "            } else { Vec::new() },"
            + nl + "            vision_supported: false,")
save(a, lines, nl)
print("ask.rs: connect persistence + catalog advertisement")
