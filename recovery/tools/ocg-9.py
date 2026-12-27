import io, subprocess, os, filecmp

ver = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri"
repo = r"C:\Users\tonig\paige\work\desktop-recovery\src-tauri"

p = os.path.join(ver, r"src\ask.rs")
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
old = "    pub sovereign_window: Option<crate::secrets::SovereignWindow>,"
assert raw.count(old) == 1
raw = raw.replace(old, old + nl +
    "    /// Whether OpenCode Go currently participates in PAIGE Auto" + nl +
    "    /// (owner opt-in; external cloud, off by default)." + nl +
    "    #[serde(default)]" + nl +
    "    pub opencode_go_in_auto: bool,", 1)
old2 = "        sovereign_window: cfg.sovereign_window,"
assert raw.count(old2) == 1
raw = raw.replace(old2, old2 + nl + "        opencode_go_in_auto: cfg.opencode_go_in_auto,", 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("AskStatus flag added (verify)")
