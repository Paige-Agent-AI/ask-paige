import io

def load(p):
    raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

p = r"src\secrets.rs"
lines, nl = load(p)

i = find(lines, "pub sovereign_window: Option<SovereignWindow>,")
lines[i + 1:i + 1] = [
    "    /// PAIGE Auto may route to OpenCode Go (external cloud). OFF by",
    "    /// default per intelligence-sovereignty policy; the owner enables it",
    "    /// explicitly in Models & Connections. Manual pin works regardless.",
    '    #[serde(default, skip_serializing_if = "std::ops::Not::not")]',
    "    pub opencode_go_in_auto: bool,",
]
j = find(lines, "sovereign_window: Some(SovereignWindow { enabled: true, start_hour: 10, end_hour: 22 }),")
lines[j + 1:j + 1] = ["            opencode_go_in_auto: false,"]
# DPAPI key field + accessors mirroring omniroute
k = find(lines, "pub omniroute_key_protected: Option<String>,")
lines[k + 1:k + 1] = [
    "    /// DPAPI-protected OpenCode Go API key (base64 ciphertext). None if",
    "    /// not connected. Key comes from the owner's OpenCode console",
    "    /// (opencode.ai/console), Bearer-auth against the Go endpoints.",
    '    #[serde(default, skip_serializing_if = "Option::is_none")]',
    "    pub opencode_go_key_protected: Option<String>,",
]
# accessors: find openrouter_key()/set_openrouter_key patterns
m = find(lines, "pub fn omniroute_key(")
# print region to mirror precisely
io.open("_ocg_ctx.txt", "w", encoding="utf-8", newline="").write(nl.join(lines[m:m + 60]))
save(p, lines, nl)
print("secrets.rs: flag + key field added")
