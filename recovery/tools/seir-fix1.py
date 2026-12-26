import io

def load(p):
    raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return raw, nl

# --- secrets.rs: add non-locking variant for callers that ALREADY hold the lock
p = r"src\secrets.rs"
raw, nl = load(p)
anchor = "    pub fn scope_test_config_dir(tag: &str) -> std::sync::MutexGuard<'static, ()> {"
assert anchor in raw, "helper missing"
add = (
    "    /// Variant for callers that ALREADY hold TEST_CONFIG_LOCK on this" + nl +
    "    /// thread (scoped() helpers in test modules): std Mutex is NOT" + nl +
    "    /// reentrant, so re-acquiring would stall the suite (Codex review" + nl +
    "    /// 2026-12-26). Marks the thread and points the env; caller keeps its" + nl +
    "    /// existing guard responsible for mutual exclusion." + nl +
    "    pub fn scope_test_config_dir_held(tag: &str) {" + nl +
    "        mark_scoped_tests();" + nl +
    "        unsafe { std::env::set_var(" + nl +
    "            \"PAIGE_TEST_CONFIG_DIR\"," + nl +
    "            std::env::temp_dir().join(format!(\"paige-scope-{tag}\")).to_string_lossy().to_string()," + nl +
    "        ); }" + nl +
    "    }" + nl + nl
)
i = raw.find(anchor)
raw = raw[:i] + add + raw[i:]
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("secrets.rs: _held variant")

# --- convert the three double-lock call sites to the non-locking variant
for f in (r"src\account_identity.rs", r"src\mcp.rs", r"src\secrets.rs"):
    raw, nl = load(f)
    n = raw.count("let _scope = crate::secrets::scope_test_config_dir(")
    raw = raw.replace("let _scope = crate::secrets::scope_test_config_dir(",
                      "crate::secrets::scope_test_config_dir_held(")
    # fix dangling guard-call syntax: "X(\"tag\"); // guard held by caller" already ends with );
    io.open(f, "w", encoding="utf-8", newline="").write(raw)
    print(f, "converted", n)
