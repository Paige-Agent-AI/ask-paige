import io

p = r"src\secrets.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

helper = '''    /// Incident guard (2026-12-25: a mis-scoped unit test clobbered the live
    /// config): every successful read snapshots a MEANINGFUL config to
    /// gateways.json.bak (at most once per minute), and a defaulted/corrupt
    /// primary is reloaded FROM the backup instead of silently becoming
    /// defaults. Best-effort: never blocks startup.
    fn backup_and_recover(p: &std::path::Path) -> GatewayConfig {
        let Ok(text) = std::fs::read_to_string(p) else {
            return GatewayConfig::default();
        };
        let Ok(cfg) = serde_json::from_str::<GatewayConfig>(&text) else {
            return GatewayConfig::default();
        };
        let meaningful = cfg.sovereign_base_url.is_some()
            || cfg.openrouter_key_protected.is_some()
            || cfg.omniroute_key_protected.is_some()
            || cfg.manual_pin.is_some();
        let bak = format!("{}.bak", p.display());
        if meaningful {
            let stale = std::fs::metadata(&bak)
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.elapsed().ok())
                .map(|d| d.as_secs() > 60)
                .unwrap_or(true);
            if stale { let _ = std::fs::write(&bak, text.as_bytes()); }
            return cfg;
        }
        // Primary looks defaulted/corrupt; trust the backup if it is real.
        if let Ok(backup) = std::fs::read_to_string(&bak) {
            if let Ok(from_bak) = serde_json::from_str::<GatewayConfig>(&backup) {
                let bak_meaningful = from_bak.sovereign_base_url.is_some()
                    || from_bak.openrouter_key_protected.is_some()
                    || from_bak.omniroute_key_protected.is_some()
                    || from_bak.manual_pin.is_some();
                if bak_meaningful { return from_bak; }
            }
        }
        cfg
    }
'''.split("\n")

i = find("    pub fn load() -> GatewayConfig {")
j = find("    pub fn save(&self) -> Result<(), String> {")
lines[i:j] = (["    pub fn load() -> GatewayConfig {"]
              + ["        match Self::path() {"]
              + ["            Ok(p) => Self::backup_and_recover(&p),"]
              + ["            Err(_) => GatewayConfig::default(),"]
              + ["        }"]
              + ["    }"]
              + [""]
              + helper
              + [""]).split("\n") if False else (["    pub fn load() -> GatewayConfig {",
    "        match Self::path() {",
    "            Ok(p) => Self::backup_and_recover(&p),",
    "            Err(_) => GatewayConfig::default(),",
    "        }",
    "    }",
    ""] + helper + [""])
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("load rewired with backup/recover")
