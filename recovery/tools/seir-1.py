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

# ---------------- secrets.rs ----------------
p = r"src\secrets.rs"
lines, nl = load(p)

i = find(lines, "pub fn config_dir() -> Result<PathBuf, String> {")
block = '''    // SEIR (Owner directive 2026-12-25, after the live-config incident): test
    // code MUST NOT reach the real owner config directory, even by accident.
    // A test that wants persistent state must declare a scoped directory via
    // mark_scoped_tests() (thread-local) AND the PAIGE_TEST_CONFIG_DIR env -
    // production behavior is unchanged.
    thread_local! {
        static TESTS_SCOPED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    /// Call while holding TEST_CONFIG_LOCK from any test that touches config;
    /// marks THIS thread as scoped. Combined with the env var it satisfies
    /// the test-build isolation gate (see config_dir).
    pub fn mark_scoped_tests() {
        TESTS_SCOPED.with(|c| c.set(true));
    }

    /// Pure rule (deterministically testable): a test build may resolve the
    /// config dir only when BOTH the thread marker and the env scoping are set.
    pub fn test_access_allowed(marker: bool, env_set: bool) -> bool {
        marker && env_set
    }

    fn assert_test_isolation(env_set: bool) {
        TESTS_SCOPED.with(|m| {
            if !test_access_allowed(m.get(), env_set) {
                panic!("SEIR: unscoped config access in test build - acquire TEST_CONFIG_LOCK, call mark_scoped_tests(), and set PAIGE_TEST_CONFIG_DIR first (custody: ENVIRONMENT-ISOLATION-REQUIREMENT-2026-12-25.md)");
            }
        });
    }
'''.split("\n")
lines[i:i] = block

j = find(lines, "    let dir = match std::env::var(\"PAIGE_TEST_CONFIG_DIR\") {")
lines[j:j] = [
    "    #[cfg(test)]",
    "    assert_test_isolation(std::env::var(\"PAIGE_TEST_CONFIG_DIR\").map(|v| !v.is_empty()).unwrap_or(false));",
]
save(p, lines, nl)
print("config_dir gate installed")

# dpapi_unprotect test-boundary
raw = io.open(p, encoding="utf-8", newline="").read()
anchor = "pub fn dpapi_unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> {"
i = raw.find(anchor)
assert i > 0
j = raw.find("{", i) + 1
guard = (nl + "    // SEIR (Vault boundary): DPAPI UNPROTECTION is unreachable from"
         + nl + "    // test builds - live owner secrets can never be decrypted by an"
         + nl + "    // ordinary unit test. Credential round-trip qualification runs"
         + nl + "    // out-of-process in the acceptance harness instead." + nl
         + "    #[cfg(test)]" + nl
         + "    { return Err(\"SEIR: credential unprotection is not available in test builds\".to_string()); }" + nl)
raw = raw[:j] + guard + raw[j:]
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("dpapi_unprotect boundary")

# predicate tests (pure, race-free)
lines, nl = load(p)
t = find(lines, "mod tests {")
tests = '''    #[test]
    fn seir_gate_requires_marker_AND_env() {
        assert!(!test_access_allowed(false, false));
        assert!(!test_access_allowed(true, false), "marker alone must not unlock live state");
        assert!(!test_access_allowed(false, true), "env alone must not unlock live state");
        assert!(test_access_allowed(true, true));
    }'''
lines[t + 1:t + 1] = tests.split("\n")
save(p, lines, nl)
print("predicate test added")
