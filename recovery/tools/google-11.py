import io

p = r"src\provider_oauth.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
pairs = [
    ("|(k, v)| k == \"access_type\" && v == \"offline\")",
     "|(k, v)| *k == \"access_type\" && *v == \"offline\")"),
    ("|(k, v)| k == \"prompt\" && v == \"consent\")",
     "|(k, v)| *k == \"prompt\" && *v == \"consent\")"),
]
for a, b in pairs:
    assert raw.count(a) == 1, a
    raw = raw.replace(a, b)
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("comparison fixes applied")
