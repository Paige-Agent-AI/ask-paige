import io, re, os, sys

# Enumerate failing tests (from the completed run output file) and patch their
# #[test] fn bodies with the canonical scoping guard.
log = sys.argv[1]
data = io.open(log, encoding="utf-8", errors="replace").read()
fails = sorted(set(re.findall(r"test (\w+)::tests::([\w]+) \.\.\. FAILED", data)))
print("failed:", fails)

by_mod = {}
for mod, name in fails:
    by_mod.setdefault(mod, []).append(name)

for mod, names in by_mod.items():
    p = os.path.join("src", mod + ".rs")
    if not os.path.exists(p):
        print("missing", p); continue
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    lines = [l.rstrip("\r") for l in raw.split("\n")]
    for name in names:
        for i, l in enumerate(lines):
            if re.search(r"\bfn %s\(" % re.escape(name), l):
                # insert guard at fn start (next line with '{' is same line or next)
                if "{" in l:
                    lines[i + 1:i + 1] = ["        let _scope = crate::secrets::scope_test_config_dir(\"%s\");" % name]
                else:
                    j = i + 1
                    while j < len(lines) and "{" not in lines[j]:
                        j += 1
                    lines[j + 1:j + 1] = ["        let _scope = crate::secrets::scope_test_config_dir(\"%s\");" % name]
                break
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
    print("patched", mod, len(names))
