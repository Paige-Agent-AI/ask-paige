import io, subprocess, os

repo = r"C:\Users\tonig\paige\work\desktop-recovery\src-tauri"
ver = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri"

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
    raise AssertionError("not found: " + text[:70])

p = os.path.join(ver, r"src\ask.rs")
lines, nl = load(p)

# 1) key extraction
i = find(lines, "GatewayId::Omniroute => cfg.omniroute_key().ok().flatten(),")
lines[i + 1:i + 1] = ["GatewayId::OpencodeGo => cfg.opencode_go_key().ok().flatten(),"]

# 2) key_verified
i = find(lines, "(Some(k), GatewayId::OpenrouterDirect) => verify_openrouter_key(k).unwrap_or(false),")
lines[i + 1:i + 1] = [
    "            (Some(k), GatewayId::OpencodeGo) => verify_opencode_go_key(k).unwrap_or(false),",
]

# 3) authenticated arm
i = find(lines, "GatewayId::OpenrouterDirect => key_verified,")
lines[i + 1:i + 1] = ["GatewayId::OpencodeGo => key_verified,"]

# 4) detail arm
i = find(lines, '                            "public catalog reachable; connect an owner key to enable inference".to_string()')
j = find(lines, "                    }", i)
lines[j + 1:j + 1] = [
    "                    GatewayId::OpencodeGo => {",
    "                        if authenticated {",
    '                            format!("owner key verified; {} models in catalog", ids.len())',
    "                        } else {",
    '                            "Go catalog reachable; connect an OpenCode key to enable inference".to_string()',
    "                        }",
    "                    }",
]

# 5) known_catalog arm
i = find(lines, "GatewayId::Sovereign => &[],")
lines[i:i] = [
    "        // OpenCode Go has no static table: the live Go catalog is the",
    "        // single source (verified 2026-12-26: 42 models + capabilities).",
    "        GatewayId::OpencodeGo => &[],",
]

# 6) verify helper + commands: insert before ask_connect_sovereign's attribute block
anchor = None
for k, l in enumerate(lines):
    if "pub fn ask_connect_sovereign" in l:
        anchor = k
        while not lines[anchor].strip().startswith("///") and not lines[anchor].strip() == "#[tauri::command]":
            anchor -= 1
        break
assert anchor, "connect_sovereign anchor"
block = '''/// Verify an OpenCode Go key BEFORE storing it (same doctrine as OpenRouter):
/// the console models endpoint is 401 for missing/invalid keys and lists the
/// `opencode-go` provider only when the workspace actually holds a Go
/// subscription (verified 2026-12-26: unauthenticated + bogus-key -> 401).
fn verify_opencode_go_key(key: &str) -> Result<bool, String> {
    let resp = ureq::get("https://opencode.ai/console/api/v1/models")
        .timeout(std::time::Duration::from_secs(15))
        .set("Authorization", &format!("Bearer {key}"))
        .call();
    match resp {
        Ok(r) if (200..300).contains(&r.status()) => {
            let body = r.into_string().unwrap_or_default();
            Ok(body.contains("opencode-go"))
        }
        Ok(_) => Ok(false),
        Err(ureq::Error::Status(401, _)) | Err(ureq::Error::Status(403, _)) => Ok(false),
        Err(e) => Err(format!("provider unreachable: {e}")),
    }
}

/// Connect OpenCode Go: key is verified against the owner's console first;
/// a rejection stores NOTHING. The key enters DPAPI custody only.
#[tauri::command]
pub fn ask_connect_opencode_go(key: String) -> Result<AskStatus, String> {
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err("Paste the API key from your OpenCode console.".to_string());
    }
    let verified = verify_opencode_go_key(&key)?;
    if !verified {
        return Err(
            "OpenCode rejected that key, or the account has no Go subscription; nothing was stored."
                .to_string(),
        );
    }
    let mut cfg = GatewayConfig::load();
    cfg.set_opencode_go_key(&key)?;
    Ok(ask_status())
}

/// Disconnect removes the sealed key but never touches the routing
/// preference, so reconnecting restores the previous posture.
#[tauri::command]
pub fn ask_disconnect_opencode_go() -> Result<AskStatus, String> {
    let mut cfg = GatewayConfig::load();
    cfg.clear_opencode_go_key()?;
    Ok(ask_status())
}

/// Sovereignty gate: OpenCode Go joins PAIGE Auto only by explicit opt-in.
#[tauri::command]
pub fn ask_set_opencode_go_auto(enabled: bool) -> Result<serde_json::Value, String> {
    let mut cfg = GatewayConfig::load();
    cfg.set_opencode_go_in_auto(enabled)?;
    Ok(serde_json::json!({"opencode_go_in_auto": cfg.opencode_go_in_auto}))
}

'''.split("\n")
lines[anchor:anchor] = block
save(p, lines, nl)
print("verify tree: ask.rs patched")

# lib.rs handler registrations (verify tree + notes for handback)
l2 = os.path.join(ver, r"src\lib.rs")
lines, nl = load(l2)
g = find(lines, "ask::ask_connect_openrouter,") if any("ask::ask_connect_openrouter," in x for x in lines) else None
if g is None:
    g = find(lines, "ask::ask_send,")
lines[g:g] = [
    "            ask::ask_connect_opencode_go,",
    "            ask::ask_disconnect_opencode_go,",
    "            ask::ask_set_opencode_go_auto,",
]
save(l2, lines, nl)
print("verify tree: lib.rs wired")

b = os.path.join(ver, "build.rs")
lines, nl = load(b)
g = find(lines, '"ask_connect_openrouter",')
lines[g:g] = ['        "ask_connect_opencode_go",', '        "ask_disconnect_opencode_go",', '        "ask_set_opencode_go_auto",']
save(b, lines, nl)
print("verify tree: build.rs manifest")
