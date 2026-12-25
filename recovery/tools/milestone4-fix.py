import io

def fix(path, pairs):
    raw = io.open(path, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:500] else "\n"
    lines = [l.rstrip("\r") for l in raw.split("\n")]
    for old, new in pairs:
        hit = [n for n, l in enumerate(lines) if l.strip() == old]
        assert len(hit) == 1, (path, old, hit)
        indent = "    "
        lines[hit[0]] = indent + new
    io.open(path, "w", encoding="utf-8", newline="").write(nl.join(lines))
    print("fixed", path)

fix(r"src\gateway.rs", [("Sovereign", "Sovereign,")])
fix(r"src\ask.rs", [("GatewayId::TestHarness => TEST_HARNESS_KNOWN_MODELS,",
                    "GatewayId::TestHarness => TEST_HARNESS_KNOWN_MODELS,\n        // Sovereign has no static table: its catalog comes from the live\n        // owner-configured endpoint (fetch/verify-before-store).\n        GatewayId::Sovereign => &[],")])
