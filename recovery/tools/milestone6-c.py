import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def after(lines, pred, start=0):
    for i in range(start, len(lines)):
        if pred(lines[i]):
            return i
    raise AssertionError("anchor not found")

a = r"src\ask.rs"
lines, nl = load(a)

# 1) signature: two new params after context_bytes
i = after(lines, lambda l: l.strip() == "context_bytes: u64,")
lines[i:i] = ["    reasoning_effort: Option<&str>,", "    reasoning_supported: bool,"]

# 2) replace the body-construction block with a call to the pure builder.
b0 = after(lines, lambda l: l.strip() == "let mut body = serde_json::json!({")
b1 = after(lines, lambda l: l.strip() == "if matches!(gateway, GatewayId::OpenrouterDirect) {")
b2 = b1
depth = 0
while True:
    depth += lines[b2].count("{") - lines[b2].count("}")
    if depth <= 0:
        break
    b2 += 1
# body block spans b0..=b2 ; replace with builder call (keep "let mut body = build_chat_body(...)")
new = ['    let mut body = build_chat_body(model, messages, tools, required_tool, gateway,',
       '        reasoning_effort, reasoning_supported, context_bytes);']
lines[b0:b2 + 1] = new
print("body construction extracted at", b0 + 1)

# 3) insert the pure builder + resolve helper right before fn stream_chat
sc = after(lines, lambda l: l.strip() == "fn stream_chat(")
# step back over the #[allow] attr
attr = sc - 1
if "#[allow" in lines[attr]:
    sc = attr
builder = '''/// Chat-completions request body, built as pure logic so budget and thinking
/// rules are unit-testable without a network. (Rebuilt to the recorded 12-25
/// model-aware semantics.)
fn build_chat_body(
    model: &str,
    messages: &[serde_json::Value],
    tools: &[serde_json::Value],
    required_tool: Option<&str>,
    gateway: &GatewayId,
    reasoning_effort: Option<&str>,
    reasoning_supported: bool,
    context_bytes: u64,
) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": true,
    });
    if !tools.is_empty() {
        body["tools"] = serde_json::json!(tools);
    }
    if let Some(name) = required_tool {
        body["tool_choice"] = serde_json::json!({"type":"function", "function":{"name":name}});
    }
    if matches!(gateway, GatewayId::OpenrouterDirect) {
        body["stream_options"] = serde_json::json!({"include_usage": true});
    }
    if reasoning_supported {
        // Model-aware completion budget: a quarter of the served token window,
        // clamped so neither tiny windows nor huge windows produce silly caps.
        let ctx_tokens = if context_bytes > 0 { context_bytes / 4 } else { 32_768 };
        body["max_tokens"] = serde_json::json!((ctx_tokens / 4).clamp(1_024, 4_096));
        match reasoning_effort {
            Some("off") => body["chat_template_kwargs"] = serde_json::json!({"enable_thinking": false}),
            Some(level @ ("minimal" | "low" | "medium" | "high")) => {
                body["reasoning_effort"] = serde_json::json!(level);
                body["chat_template_kwargs"] = serde_json::json!({"enable_thinking": true});
            }
            _ => {}
        }
    }
    // Non-reasoning models keep server defaults (no max_tokens cap imposed).
    body
}

/// The owner's persisted reasoning preference applies ONLY to models whose
/// capability was verified; unverified models never receive thinking kwargs.
fn resolve_reasoning(model: &crate::gateway::ModelCandidate) -> (Option<String>, bool) {
    if !model.reasoning_supported {
        return (None, false);
    }
    let stored = crate::secrets::GatewayConfig::load().reasoning_level;
    (stored, true)
}

'''
lines[sc:sc] = builder.split("\n")

# 4) call sites pass the new args
i = after(lines, lambda l: "&mut evidence, model.context_bytes);" in l)
lines[i] = l2 = lines[i].replace("&mut evidence, model.context_bytes);",
    "&mut evidence, model.context_bytes, {\n                        let (level, supported) = resolve_reasoning(model);\n                        (level.as_deref(), supported)\n                    }.0, { let (lvl, sup) = resolve_reasoning(model); sup });")
# too convoluted; rewrite cleanly:
lines[i] = "                    required_tool, cancel, on_delta, started, &mut evidence, model.context_bytes, resolve_reasoning(model).0.as_deref(), resolve_reasoning(model).1);"
j = after(lines, lambda l: "&mut evidence, 0);" in l, i)
lines[j] = lines[j].replace("&mut evidence, 0);", "&mut evidence, 0, None, false);")

save(a, lines, nl)
print("stream_chat wired; builder extracted; resolve added")
