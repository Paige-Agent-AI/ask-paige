import io

p = r"src\provider_oauth.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]
fixed = 0
for k, l in enumerate(lines):
    s = l.strip()
    if s.startswith('"(identifiers'):
        lines[k] = "    // (identifiers are not secrets; secrets stay DPAPI-sealed)."
        fixed += 1
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("fixed", fixed)
