import io

p = r"src\ask.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
anchor = "    #[test]" + nl
i = raw.find("mod tests {")
j = raw.find(anchor, i)
test = """    #[test]
    fn sovereign_reasoning_verification_starts_false_and_clears_on_disconnect() {
        // Pure-state guard (no config writes): the flag defaults false and
        // disconnect clears it - advertisement can only ever follow a live
        // verification performed during the connect flow.
        let mut cfg = crate::secrets::GatewayConfig::default();
        assert!(!cfg.sovereign_reasoning_verified);
        cfg.sovereign_reasoning_verified = true;
        cfg.clear_sovereign_endpoint();
        assert!(!cfg.sovereign_reasoning_verified, "disconnect clears the flag");
    }
""".replace("\n", nl)
raw = raw[:j] + test + raw[j:]
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("test added (pure)")
