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

# ---------------- secrets.rs: schedule struct + field + setter ----------------
p = r"src\secrets.rs"
lines, nl = load(p)
i = find(lines, "pub struct GatewayConfig {")
lines[i:i] = [
    "/// Daily sovereign availability window (owner-configured; the node",
    "/// itself is also stopped by schedule server-side - this mirrors that",
    "/// truth in the UI and is preserved across config rewrites).",
    "#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]",
    "pub struct SovereignWindow {",
    "    pub enabled: bool,",
    "    pub start_hour: u8,",
    "    pub end_hour: u8,",
    "}",
    "",
]
j = find(lines, "pub sovereign_reasoning_verified: bool,")
lines[j + 1:j + 1] = [
    "    /// Daily availability window shown honestly in Connections (lost in the",
    "    /// 2026-12-25 config incident; rebuilt to the recorded live shape",
    "    /// {enabled:true, start_hour:10, end_hour:22}).",
    "    #[serde(default, skip_serializing_if = \"Option::is_none\")]",
    "    pub sovereign_window: Option<SovereignWindow>,",
]
k = find(lines, "sovereign_reasoning_verified: false,")
lines[k + 1:k + 1] = ["            sovereign_window: Some(SovereignWindow { enabled: true, start_hour: 10, end_hour: 22 }),"]
m = find(lines, "pub fn set_sovereign_reasoning_verified")
lines[m:m] = [
    "    pub fn set_sovereign_window(&mut self, window: Option<SovereignWindow>) -> Result<(), String> {",
    "        if let Some(w) = window {",
    "            if w.start_hour > 23 || w.end_hour > 23 || w.start_hour == w.end_hour {",
    "                return Err(\"A daily window needs distinct start and end hours (0-23).\".to_string());",
    "            }",
    "        }",
    "        self.sovereign_window = window;",
    "        self.save()",
    "    }",
    "",
]
# extend the original-shape test with the window assertion
t = find(lines, "assert!(out.contains(\"sovereign_base_url\"), \"canonical key preserved on save\");")
lines[t + 1:t + 1] = [
    "        assert!(out.contains(\"sovereign_window\"), \"owner schedule must survive a rewrite\");",
    "        let w = cfg.sovereign_window.unwrap();",
    "        assert!(w.enabled && w.start_hour == 10 && w.end_hour == 22);",
]
save(p, lines, nl)
print("secrets.rs: schedule field + setter + test")

# ---------------- ask.rs: expose in status + command ----------------
a = r"src\ask.rs"
lines, nl = load(a)
i = find(lines, "    pub reasoning_level: Option<String>,")
lines[i + 1:i + 1] = [
    "    /// Daily sovereign availability window (honest UI mirror of the",
    "    /// server-side schedule; None = always available).",
    "    #[serde(default)]",
    "    pub sovereign_window: Option<crate::secrets::SovereignWindow>,",
]
j = find(lines, "        reasoning_level: cfg.reasoning_level.clone(),")
lines[j + 1:j + 1] = ["        sovereign_window: cfg.sovereign_window,"]
# command
c = find(lines, "pub fn ask_set_reasoning_level")
cmd = [
    "#[tauri::command]",
    "pub fn ask_set_sovereign_window(enabled: bool, start_hour: u8, end_hour: u8) -> Result<serde_json::Value, String> {",
    "    let mut config = crate::secrets::GatewayConfig::load();",
    "    let window = if enabled { Some(crate::secrets::SovereignWindow { enabled: true, start_hour, end_hour }) } else { None };",
    "    config.set_sovereign_window(window)?;",
    "    Ok(serde_json::json!({\"sovereign_window\": config.sovereign_window}))",
    "}",
    "",
]
# insert before the attribute line of ask_set_reasoning_level
d = c
while d > 0 and lines[d].strip() != "#[tauri::command]":
    d -= 1
lines[d:d] = cmd
save(a, lines, nl)
print("ask.rs: status field + set command")
