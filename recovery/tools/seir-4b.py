import io, re, os

fails = []
for l in io.open(r"..\recovery\seir-failures.txt", encoding="utf-8-sig", errors="replace"):
    if "FAILED" in l:
        fails.append(l.split(" ...")[0].strip())
fails = [f for f in fails if "dpapi_round_trip" not in f]

by = {}
for f in fails:
    mod, name = f.split("::tests::")
    by.setdefault(mod, []).append(name)

guard = 'let _scope = crate::secrets::scope_test_config_dir("{name}");'
for mod, names in by.items():
    p = os.path.join("src", mod + ".rs")
    raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    lines = [l.rstrip("\r") for l in raw.split("\n")]
    n = 0
    for name in names:
        pat = re.compile(r"\bfn " + re.escape(name) + r"\(")
        for i, l in enumerate(lines):
            if pat.search(l):
                prev = lines[i - 1].strip() if i > 0 else ""
                if prev != "#[test]":
                    print("skip (not direct #[test]):", mod, name, "| prev:", prev[:40])
                    break
                if l.count("{") > 0:
                    tgt = i + 1
                else:
                    tgt = i + 1
                    while tgt < len(lines) and "{" not in lines[tgt]:
                        tgt += 1
                lines[tgt:tgt] = [guard.replace("{name}", name)]
                n += 1
                break
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
    print("scoped", mod, n, "of", len(names))
