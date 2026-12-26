import io

path = r"src\secrets.rs"
raw = io.open(path, encoding="utf-8", errors="replace", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

start = raw.find("    thread_local! {" + nl + "        static TESTS_SCOPED")
if start < 0:
    # tolerate a cfg(test) line preceding it
    i = raw.find("static TESTS_SCOPED")
    start = raw.rfind("#[cfg(test)]", 0, i)
    if start < 0 or i - start > 40:
        start = raw.rfind(nl, 0, raw.rfind(nl, 0, i)) + len(nl)
end_anchor = "    fn assert_test_isolation(env_set: bool) {"
end = raw.find(end_anchor)
assert start > 0 and end > start, "region anchors"
tail = raw.find(nl, raw.find("    }", end))  # keep assert_test_isolation intact: cut BEFORE it
region_new = (
"""    thread_local! {
        static TESTS_SCOPED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    #[cfg(test)]
    thread_local! {
        static TEST_UNPROTECT_ALLOWED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    /// Explicit, per-thread, test-only allowance for DPAPI unprotect (for
    /// round-trip tests on blobs the test itself created). Never call this
    /// against live owner secrets - qualification of those is out-of-process.
    #[cfg(test)]
    pub fn allow_test_unprotect() {
        TEST_UNPROTECT_ALLOWED.with(|c| c.set(true));
    }

    /// Call while holding TEST_CONFIG_LOCK from any test that touches config;
    /// marks THIS thread as scoped. Combined with the env var it satisfies
    /// the test-build isolation gate (see config_dir).
    pub fn mark_scoped_tests() {
        TESTS_SCOPED.with(|c| c.set(true));
    }

    /// Variant for callers that ALREADY hold TEST_CONFIG_LOCK on this
    /// thread (scoped() helpers in test modules): std Mutex is NOT
    /// reentrant, so re-acquiring would stall the suite (Codex review
    /// 2026-12-26). Marks the thread and points the env; caller keeps its
    /// existing guard responsible for mutual exclusion.
    #[cfg(test)]
    pub fn scope_test_config_dir_held(tag: &str) {
        mark_scoped_tests();
        unsafe { std::env::set_var(
            "PAIGE_TEST_CONFIG_DIR",
            std::env::temp_dir().join(format!("paige-scope-{tag}")).to_string_lossy().to_string(),
        ); }
    }

    /// Canonical test scoping: acquires the config lock, marks this thread,
    /// and points PAIGE_TEST_CONFIG_DIR at a private temp root.
    /// ALL config-touching tests must use this (SEIR, Owner directive
    /// 2026-12-25): an unscoped test build panics in config_dir instead
    /// of touching live state. Returns the lock guard - keep it alive.
    /// NEVER call while the same thread already holds the lock (non-reentrant) -
    /// use scope_test_config_dir_held instead.
    #[cfg(test)]
    pub fn scope_test_config_dir(tag: &str) -> std::sync::MutexGuard<'static, ()> {
        let guard = TEST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        mark_scoped_tests();
        unsafe { std::env::set_var(
            "PAIGE_TEST_CONFIG_DIR",
            std::env::temp_dir().join(format!("paige-scope-{tag}")).to_string_lossy().to_string(),
        ); }
        guard
    }

    /// Pure rule (deterministically testable): a test build may resolve the
    /// config dir only when BOTH the thread marker and the env scoping are set.
    pub fn test_access_allowed(marker: bool, env_set: bool) -> bool {
        marker && env_set
    }

""").replace("\n", nl)
raw = raw[:start] + region_new + raw[end:]
io.open(path, "w", encoding="utf-8", newline="").write(raw)
print("SEIR region rebuilt cleanly")
