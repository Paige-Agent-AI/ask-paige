import io, os, re

def load_lines(p):
    raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save_lines(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

# 1) canonical helper in secrets.rs (after mark_scoped_tests block)
p = r"src\secrets.rs"
lines, nl = load_lines(p)
i = find(lines, "    pub fn mark_scoped_tests() {")
j = find(lines, "    }", i)
helper = [
    "",
    "    /// Canonical test scoping: acquires the config lock, marks this thread,",
    "    // and points PAIGE_TEST_CONFIG_DIR at a private temp root.",
    "    /// ALL config-touching tests must use this (SEIR, Owner directive",
    "    /// 2026-12-25): an unscoped test build panics in config_dir instead",
    "    /// of touching live state. Returns the lock guard - keep it alive.",
    "    pub fn scope_test_config_dir(tag: &str) -> std::sync::MutexGuard<'static, ()> {",
    "        let guard = TEST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());",
    "        mark_scoped_tests();",
    "        unsafe { std::env::set_var(",
    "            \"PAIGE_TEST_CONFIG_DIR\",",
    "            std::env::temp_dir().join(format!(\"paige-scope-{tag}\")).to_string_lossy().to_string(),",
    "        ); }",
    "        guard",
    "    }",
]
lines[j + 1:j + 1] = helper
save_lines(p, lines, nl)
print("canonical helper")

# 2) fix the AND name
raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
raw = raw.replace("seir_gate_requires_marker_AND_env", "seir_gate_requires_marker_and_env", 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)

# 3) rewrite the two multi-line set_var scopers to the helper
for f in ("account_identity.rs", "mcp.rs"):
    path = os.path.join("src", f)
    lines, nl = load_lines(path)
    try:
        i = find(lines, "std::env::set_var(")
    except AssertionError:
        print(f, "no set_var, skip"); continue
    # find end of the set_var statement (line with ");" or ") }" etc.)
    j = i
    depth = 0
    while True:
        depth += lines[j].count("(") - lines[j].count(")")
        if depth <= 0 and j >= i:
            break
        j += 1
    # detect "unsafe { ... }" wrapper single-line vs multiline - replace whole span
    seg_start = i
    seg_end = j
    # include trailing "};" or "}" on same/next line if the unsafe brace opened earlier on this line
    tail = lines[seg_end]
    replacement = "        crate::secrets::scope_test_config_dir(\"%s\"); // guard held by caller" % (
        "acct" if "account" in f else "mcp")
    # find enclosing unsafe block start
    u = seg_start
    while u >= 0 and "unsafe" not in lines[u]:
        u -= 1
    if u >= 0 and seg_start - u <= 2:
        # check if the unsafe block is exactly this set_var (line ends with } after)
        close = seg_end
        while close < len(lines) and "}" not in lines[close]:
            close += 1
        lines[u:close + 1] = [replacement]
    else:
        lines[seg_start:seg_end + 1] = [replacement]
    save_lines(path, lines, nl)
    print(f, "rewritten to helper")
