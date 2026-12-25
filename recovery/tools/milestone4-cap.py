import io
p = r"capabilities\default.json"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:500] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]
hits = [n for n, l in enumerate(lines) if "allow-ask-disconnect-openrouter" in l]
assert len(hits) == 1, hits
i = hits[0]
comma = "," if lines[i].rstrip().endswith(",") else ""
lines[i + 1:i + 1] = [
    "    \"allow-ask-connect-sovereign\"," ,
    "    \"allow-ask-disconnect-sovereign\",",
]
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("capabilities patched")
