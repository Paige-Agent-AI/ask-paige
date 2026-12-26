import io

p = r"src\secrets.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

anchor = "    #[test]" + nl + "    fn owner_config_shape_roundtrips()"
assert raw.count(anchor) == 1
test = '''    #[test]
    fn defaulted_primary_recovers_from_the_backup(tmp) { let _ = tmp; }
'''.replace("\n", nl)
# hand-written real version:
test = (
    "    #[test]" + nl +
    "    fn clobbered_primary_recovers_from_backup() {" + nl +
    "        let _guard = crate::secrets::TEST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());" + nl +
    "        let dir = std::env::temp_dir().join(\"paige-gw-backup-test\");" + nl +
    "        let _ = std::fs::remove_dir_all(&dir);" + nl +
    "        std::fs::create_dir_all(&dir).unwrap();" + nl +
    "        unsafe { std::env::set_var(\"PAIGE_TEST_CONFIG_DIR\", &dir); }" + nl +
    "        let p = dir.join(\"gateways.json\");" + nl +
    "        let real = r#\"{\"sovereign_base_url\":\"http://127.0.0.1:8000/v1\"}\"#;" + nl +
    "        std::fs::write(&p, real).unwrap();" + nl +
    "        let _ = GatewayConfig::load(); // snapshots .bak" + nl +
    "        std::fs::write(&p, \"{\\n  \\\"selection\\\": \\\"auto\\\"\\n}\").unwrap(); // the clobber shape" + nl +
    "        let cfg = GatewayConfig::load();" + nl +
    "        assert_eq!(cfg.sovereign_base_url.as_deref(), Some(\"http://127.0.0.1:8000/v1\")," + nl +
    "            \"defaulted primary must reload from backup\");" + nl +
    "        std::fs::remove_dir_all(&dir).ok();" + nl +
    "    }" + nl + nl
)
i = raw.find(anchor)
raw = raw[:i] + test + raw[i:]
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("recovery test added")
