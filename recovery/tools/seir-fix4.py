import io

# 1) account_identity.rs: scoped() already holds the lock -> use _held; align wipe path
p = r"src\account_identity.rs"
raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
old = ("        let guard = crate::secrets::TEST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());" + nl +
       '        crate::secrets::scope_test_config_dir("acct"); // guard held by caller' + nl +
       '        let _ = std::fs::remove_dir_all(std::env::temp_dir().join(format!("paige-acct-{tag}")));')
new = ("        let guard = crate::secrets::TEST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());" + nl +
       "        crate::secrets::scope_test_config_dir_held(tag); // lock already held (non-reentrant)" + nl +
       '        let _ = std::fs::remove_dir_all(std::env::temp_dir().join(format!("paige-scope-{tag}")));')
assert raw.count(old) == 1, "acct anchor"
io.open(p, "w", encoding="utf-8", newline="").write(raw.replace(old, new, 1))
print("account_identity fixed")

# 2) mcp.rs: guard held -> _held
p = r"src\mcp.rs"
raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
old = 'crate::secrets::scope_test_config_dir("mcp"); // guard held by caller'
new = 'crate::secrets::scope_test_config_dir_held("mcp"); // lock already held (non-reentrant)'
assert raw.count(old) == 1, "mcp anchor"
io.open(p, "w", encoding="utf-8", newline="").write(raw.replace(old, new, 1))
print("mcp fixed")
