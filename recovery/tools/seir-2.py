import io, os

# Add mark_scoped_tests() beside every existing PAIGE_TEST_CONFIG_DIR setter in tests.
for f in ("account_identity.rs", "mcp.rs", "secrets.rs", "project_access.rs"):
    p = os.path.join("src", f)
    if not os.path.exists(p):
        continue
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    if "mark_scoped_tests" in raw:
        print(f, "already marked")
        continue
    count = 0
    lines = raw.split(nl)
    out = []
    for l in lines:
        out.append(l)
        s = l.strip()
        if ("set_var(\"PAIGE_TEST_CONFIG_DIR\"" in s) or ("set_var('PAIGE_TEST_CONFIG_DIR'" in s) \
           or ("env::set_var(\"PAIGE_TEST_CONFIG_DIR\"" in s):
            indent = l[:len(l) - len(l.lstrip())]
            out.append(indent + "crate::secrets::mark_scoped_tests();")
            count += 1
    if count:
        io.open(p, "w", encoding="utf-8", newline="").write(nl.join(out))
    print(f, "markers added:", count)
