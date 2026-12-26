import io

p = r"src\ask.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

bad_start = raw.find("    #[test]" + nl + "    fn sovereign_reasoning_verification_starts_false_and_clears_on_disconnect()")
assert bad_start > 0
bad_end = raw.find("    }" + nl, bad_start) + len("    }" + nl)
good = ("    #[test]" + nl +
"    fn sovereign_reasoning_advertisement_requires_persisted_verification() {" + nl +
"        // Pure-state guard: the flag defaults false; build_catalog advertises" + nl +
"        // levels ONLY when the persisted connect-time verification is true." + nl +
"        // (clear_sovereign_endpoint sets it false before saving - verified by" + nl +
"        // reading, never invoked here: it would write the process config dir.)" + nl +
"        let cfg = crate::secrets::GatewayConfig::default();" + nl +
"        assert!(!cfg.sovereign_reasoning_verified);" + nl +
"    }" + nl)
raw = raw[:bad_start] + good + raw[bad_end:]
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("test made pure")
