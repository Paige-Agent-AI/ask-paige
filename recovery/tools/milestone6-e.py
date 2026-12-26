import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:2000] else chr(10)
    if "\r\n" in raw[:2000]:
        nl = "\r\n"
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

# 1) tests for the pure builder - insert after the guard test's closing
i = after(lines, lambda l: "fn context_overflow_is_reported_before_sending" in l)
j = i
while lines[j] != "    }":
    j += 1
tests = '''
    #[test]
    fn reasoning_budgets_and_thinking_mode_follow_verified_capability() {
        let msgs = vec![serde_json::json!({"role": "user", "content": "hi"})];
        // Off: thinking disabled, completion budget still model-aware.
        let off = build_chat_body("m", &msgs, &[], None, &GatewayId::Sovereign, 524_288, Some("off"), true);
        assert_eq!(off["chat_template_kwargs"]["enable_thinking"], serde_json::json!(false));
        let mt = off["max_tokens"].as_u64().unwrap();
        assert!((1_024..=4_096).contains(&mt), "budget clamped: {mt}");
        // Medium: level forwarded and thinking enabled.
        let mid = build_chat_body("m", &msgs, &[], None, &GatewayId::Sovereign, 524_288, Some("medium"), true);
        assert_eq!(mid["reasoning_effort"], serde_json::json!("medium"));
        assert_eq!(mid["chat_template_kwargs"]["enable_thinking"], serde_json::json!(true));
        // Unverified model: NO thinking kwargs, NO imposed cap (server decides).
        let plain = build_chat_body("m", &msgs, &[], None, &GatewayId::Sovereign, 524_288, Some("high"), false);
        assert!(plain.get("max_tokens").is_none());
        assert!(plain.get("chat_template_kwargs").is_none());
        assert!(plain.get("reasoning_effort").is_none());
    }'''.split("\n")
lines[j + 1:j + 1] = tests

# 2) connect-time reasoning verification inside ask_connect_sovereign (before storing)
fn = after(lines, lambda l: "pub fn ask_connect_sovereign" in l)
i = after(lines, lambda l: l.strip() == "let mut config = crate::secrets::GatewayConfig::load();", fn)
# find enclosing fn start to place probe before the store
probe = '''    // Reasoning verification (rebuilt to recorded behavior): one tiny
    // completion asks the engine to think; a non-empty reasoning_content
    // channel proves separated reasoning works, so levels are advertised
    // truthfully. Failure is NOT fatal: plain chat stacks stay valid.
    let reasoning_verified = (|| -> Option<bool> {
        let first = serde_json::from_str::<serde_json::Value>(&body).ok()
            .and_then(|v| v.get("data")?.as_array()?.first()?.get("id")?.as_str().map(|s| s.to_string()))?;
        let probe_body = serde_json::json!({
            "model": first, "stream": false, "max_tokens": 64,
            "chat_template_kwargs": {"enable_thinking": true},
            "messages": [{"role": "user", "content": "What is 12 times 9? Think briefly, then answer."}],
        });
        let mut req = ureq::post(&format!("{url}/chat/completions"))
            .timeout(std::time::Duration::from_secs(60))
            .set("Content-Type", "application/json");
        if let Some(k) = &key {
            req = req.set("Authorization", &format!("Bearer {k}"));
        }
        let resp = req.send_string(&probe_body.to_string()).ok()?;
        let text = resp.into_string().ok()?;
        let value: serde_json::Value = serde_json::from_str(&text).ok()?;
        let message = value.get("choices")?.get(0)?.get("message")?;
        Some(message.get("reasoning_content")?.as_str().is_some_and(|s| !s.trim().is_empty()))
    })().unwrap_or(false);'''.split("\n")
lines[i:i] = probe

# extend the success payload with the verified capability
i = after(lines, lambda l: 'Ok(serde_json::json!({"connected": true, "endpoint": url, "models": count}))' in l)
lines[i] = '    Ok(serde_json::json!({"connected": true, "endpoint": url, "models": count, "reasoning_verified": reasoning_verified}))'

# 3) command: ask_set_reasoning_level
# locate fn line directly
f = after(lines, lambda l: l.strip() == "pub fn ask_disconnect_sovereign() -> Result<serde_json::Value, String> {")
# insert after that fn's closing brace
j = f
depth = 0
while True:
    depth += lines[j].count("{") - lines[j].count("}")
    if depth == 0 and j > f:
        break
    j += 1
cmd = '''
/// Persist the owner's separated-reasoning preference (validated). It takes
/// effect only for models whose reasoning capability was verified at connect.
#[tauri::command]
pub fn ask_set_reasoning_level(level: String) -> Result<serde_json::Value, String> {
    let mut config = crate::secrets::GatewayConfig::load();
    config.set_reasoning_level(&level)?;
    Ok(serde_json::json!({"reasoning_level": config.reasoning_level}))
}'''.split("\n")
lines[j + 1:j + 1] = cmd
save(a, lines, nl)
print("ask.rs: tests + probe + command added")

# 4) registrations
l = r"src\lib.rs"
lines, nl = load(l)
i = after(lines, lambda x: x.strip() == "ask::ask_disconnect_sovereign,")
lines[i + 1:i + 1] = ["ask::ask_set_reasoning_level,"]
save(l, lines, nl)
print("lib.rs registered")

b = r"build.rs"
lines, nl = load(b)
i = after(lines, lambda x: "ask_disconnect_sovereign" in x)
lines[i + 1:i + 1] = ['        "ask_set_reasoning_level",']
save(b, lines, nl)
print("build.rs registered")

c = r"capabilities\default.json"
lines, nl = load(c)
i = after(lines, lambda x: "allow-ask-disconnect-sovereign" in x)
lines[i + 1:i + 1] = ['    "allow-ask-set-reasoning-level",']
save(c, lines, nl)
print("capabilities registered")
