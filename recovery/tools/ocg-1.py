import io

p = r"src\gateway.rs"
raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

# 1) enum variant
i = find("    OpenrouterDirect,")
lines[i + 1:i + 1] = ["    OpencodeGo,"]

# 2) key()
i = find('GatewayId::OpenrouterDirect => "openrouter-direct",')
lines[i + 1:i + 1] = ['GatewayId::OpencodeGo => "opencode-go",']

# 3) label()
i = find('GatewayId::OpenrouterDirect => "OpenRouter (direct alternate)",')
lines[i + 1:i +1] = ['GatewayId::OpencodeGo => "OpenCode Go",']

# 4) base_url()
i = find('GatewayId::OpenrouterDirect => "https://openrouter.ai/api/v1",')
lines[i + 1:i + 1] = [
    '            // OpenCode Go: official Go inference base (verified 2026-12-26).',
    '            // Catalog + keyless listing at /models; usage requires the Go key.',
    'GatewayId::OpencodeGo => "https://opencode.ai/inference/go/openai/v1",',
]

# 5) effective_base_url: non-sovereign arm already returns base_url - no change needed.
# 6) auto_model: participation is sovereignty-gated (opt-in, default off).
i = find('GatewayId::OpenrouterDirect => Some("openrouter/auto"),')
lines[i + 1:i + 1] = [
    "            // PAIGE Auto participation requires the owner's explicit",
    "            // opt-in (external cloud); manual pin always available.",
    "            GatewayId::OpencodeGo => {",
    "                if crate::secrets::GatewayConfig::load().opencode_go_in_auto {",
    '                    Some("auto")',
    "                } else {",
    "                    None",
    "                }",
    "            }",
]

# 7) PRODUCTION_GATEWAYS order: Omniroute, Sovereign, OpenRouter, then OpenCode Go
i = find("pub const PRODUCTION_GATEWAYS:")
lines[i] = ("pub const PRODUCTION_GATEWAYS: &[GatewayId] = &[GatewayId::Omniroute, GatewayId::Sovereign,"
            + nl + "    GatewayId::OpenrouterDirect, GatewayId::OpencodeGo];")

io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("gateway.rs: OpencodeGo wired")
