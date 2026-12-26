import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def idx_of(lines, pred, start=0):
    for i in range(start, len(lines)):
        if pred(lines[i]):
            return i
    raise AssertionError("anchor not found from " + str(start))

# ---------------- gateway.rs: PRODUCTION_GATEWAYS + sovereign ----------------
g = r"src\gateway.rs"
lines, nl = load(g)
i = idx_of(lines, lambda l: "pub const PRODUCTION_GATEWAYS" in l)
lines[i] = lines[i].replace("&[GatewayId::Omniroute, GatewayId::OpenrouterD",
                            "&[GatewayId::Omniroute, GatewayId::Sovereign, GatewayId::OpenrouterD") if "GatewayId::Sovereign" not in lines[i] else lines[i]
# ensure complete line replacement robustly
if "Sovereign" not in lines[i]:
    lines[i] = "pub const PRODUCTION_GATEWAYS: &[GatewayId] = &[GatewayId::Omniroute, GatewayId::Sovereign, GatewayId::OpenrouterDirect];"
save(g, lines, nl)
print("gateway.rs production list:", lines[i].strip()[:90])

# ---------------- ask.rs ----------------
a = r"src\ask.rs"
lines, nl = load(a)

# 1) run_turn api_key match: sovereign arm
i = idx_of(lines, lambda l: l.strip() == "let api_key = match gateway {")
assert "omniroute_key" in lines[i + 2]
lines[i + 1:i + 1] = ["        GatewayId::Sovereign => GatewayConfig::load().sovereign_key().ok().flatten(),"]

# 2) catalog/probe key match: sovereign arm
i = idx_of(lines, lambda l: l.strip() == "let key = match gw {")
lines[i + 1:i + 1] = ["            GatewayId::Sovereign => cfg.sovereign_key().ok().flatten(),"]
# authenticated: sovereign catalog with key => honest authenticated when catalog returned ids
i = idx_of(lines, lambda l: l.strip() == "GatewayId::Omniroute => catalog_auth && !ids.is_empty(),")
lines[i:i] = ["GatewayId::Sovereign => catalog_auth && !ids.is_empty(),".rjust(0)]
lines[i] = "                    GatewayId::Sovereign => catalog_auth && !ids.is_empty(),"

# 3) stream_chat: effective URL + context-fit guard param
i = idx_of(lines, lambda l: l.strip() == 'let url = format!("{}/chat/completions", gateway.base_url());')
lines[i] = '    let url = format!("{}/chat/completions", gateway.effective_base_url()?);'
i = idx_of(lines, lambda l: l.strip() == "started: std::time::Instant,")
# insert new param before evidence param line that follows
assert "evidence" in lines[i + 1]
lines[i + 1:i + 1] = ["    context_bytes: u64,"]
# guard after request_bytes line
i = idx_of(lines, lambda l: l.strip() == "evidence.request_bytes = body.len();")
guard = '''    // Context-fit guard (Owner directive 42fcbcf, re-applied): when the model's
    // served window is known, refuse BEFORE sending a request the endpoint can
    // only reject with an opaque 400. Honest, actionable, and receipt-visible.
    if context_bytes > 0 && (body.len() as u64) > context_bytes {
        return Err(format!(
            "context-overflow: this request needs ~{} KB of context but the connected route serves {} KB. Choose a wider-window intelligence in the model picker, or ask PAIGE to work in smaller pieces.",
            (body.len() as u64).div_ceil(1024),
            (context_bytes as usize).div_ceil(1024)
        ));
    }'''
lines[i + 1:i + 1] = guard.split("\n")

# 4) call sites: main round passes model window; screenshot observer passes 0 (window unknown there)
i = idx_of(lines, lambda l: "let result = stream_chat(&gateway, api_key.as_deref(), &model.id, prompt, tools," in l)
assert "required_tool, cancel, on_delta, started, &mut evidence);" in lines[i + 1]
lines[i + 1] = "                    required_tool, cancel, on_delta, started, &mut evidence, model.context_bytes);"
i = idx_of(lines, lambda l: "let response = stream_chat(&gateway, Some(key), &model.id, &messages, &[], None, cancel," in l)
assert "&mut |_| {}, started, &mut evidence);" in lines[i + 1]
lines[i + 1] = "        &mut |_| {}, started, &mut evidence, 0);"

# 5) tests: add the new trailing argument (0 = window unknown in fixtures)
n = 0
for k, l in enumerate(lines):
    s = l.strip()
    if s.startswith("stream_chat(") and ("started," in l or "&mut evidence" in lines[k + 1] if k + 1 < len(lines) else False):
        pass
k = 0
while True:
    try:
        k = idx_of(lines, lambda l: l.strip().startswith("stream_chat("), k)
    except AssertionError:
        break
    # find the closing line containing "evidence" arg end ");"
    end = k
    depth = 0
    while True:
        depth += lines[end].count("(") - lines[end].count(")")
        if depth == 0:
            break
        end += 1
    if "context_bytes" not in "\n".join(lines[k:end + 1]) and "0);" not in lines[end]:
        lines[end] = lines[end].replace(");", ", 0);", 1)
        n += 1
    k = end + 1
print("test call sites patched:", n)

save(a, lines, nl)
print("ask.rs patched")
