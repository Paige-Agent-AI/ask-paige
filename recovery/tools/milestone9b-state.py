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

# ---------------- gateway.rs: configured flag + state model ----------------
g = r"src\gateway.rs"
lines, nl = load(g)

i = find(lines, "pub struct GatewayHealth {")
# add configured field (before closing brace)
j = find(lines, "    /// Preference rank (0 = preferred).", i)
lines[j:j] = [
    "    /// A stored credential/endpoint EXISTS for this gateway (may be invalid).",
    "    /// Distinct from `authenticated`, which requires live verification.",
    "    #[serde(default)]",
    "    pub configured: bool,",
]

# state enum + derivation, inserted before the OMNIROUTE_KNOWN_MODELS comment
k = find(lines, "// Proven-live model on this installation")
state_block = '''/// Honest gateway connection state (six-state vocabulary). Derived ONLY from
/// live probe facts - never inferred from config existence alone.
/// (String labels are set after verbatim extraction from the original
/// 12-25 binary; the enum semantics and mapping are the durable design.)
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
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
    /// Nothing stored for this gateway.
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

'''
lines[k:k] = state_block.split("\n")

# tests
t = find(lines, "mod tests {")
tests = '''    #[test]
    fn gateway_state_derivation_is_exhaustive_and_honest() {
        use GatewayState::*;
        assert_eq!(GatewayState::derive(false, false, false, 0), NotConfigured);
        assert_eq!(GatewayState::derive(false, true, false, 12), NotConfigured);
        assert_eq!(GatewayState::derive(true, false, false, 0), ConfiguredOffline);
        assert_eq!(GatewayState::derive(true, true, false, 0), NeedsSignIn);
        assert_eq!(GatewayState::derive(true, true, true, 0), NoModels);
        assert_eq!(GatewayState::derive(true, true, true, 7), Connected);
    }'''
lines[t + 1:t + 1] = tests.split("\n")
save(g, lines, nl)
print("gateway.rs: state model added")

# ---------------- ask.rs: set configured in probe paths ----------------
a = r"src\ask.rs"
lines, nl = load(a)

# main production push (line ~391): key was computed above
i = find(lines, "healths.push(GatewayHealth {")
j = find(lines, "                    rank,", i)
lines[j:j] = ["                    configured: key.is_some(),"]

# unreachable/Err push (~409): configured = key.is_some() too - key var is in scope
i2 = find(lines, "healths.push(GatewayHealth {", i + 2)
j2 = find(lines, "                    rank,", i2)
lines[j2:j2] = ["                    configured: key.is_some(),"]

# test-harness push blocks (feature-gated): configured is trivially true there
count = 0
start = i2 + 2
while True:
    try:
        i3 = find(lines, "healths.push(GatewayHealth {", start)
    except AssertionError:
        break
    j3 = find(lines, "rank:", i3)
    indent = "                    " if lines[j3].startswith("                    ") else "                        "
    lines[j3:j3] = [indent + "configured: true,"]
    count += 1
    start = j3 + 2
    if start > len(lines) - 1:
        break
print("ask.rs harness push blocks updated:", count)
save(a, lines, nl)
print("ask.rs: configured flag wired")
