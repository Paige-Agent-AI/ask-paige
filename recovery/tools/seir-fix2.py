import io, re

def load(p):
    raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return raw, nl

# 1) reference the module-level static correctly inside impl
p = r"src\secrets.rs"
raw, nl = load(p)
raw = raw.replace("        let guard = TEST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());",
                  "        let guard = crate::secrets::TEST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());", 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("static path fixed")

# 2) convert call sites (regex over both spellings), keeping pure callers on the locking variant
pat = re.compile(r"let _scope = crate::secrets::scope_test_config_dir\((\"[^\"]+\")\);")
for f in (r"src\account_identity.rs", r"src\mcp.rs", r"src\secrets.rs"):
    raw, nl = load(f)
    n = len(pat.findall(raw))
    raw = pat.sub(lambda m: "crate::secrets::scope_test_config_dir_held(%s);" % m.group(1), raw)
    io.open(f, "w", encoding="utf-8", newline="").write(raw)
    print(f, "converted", n)
