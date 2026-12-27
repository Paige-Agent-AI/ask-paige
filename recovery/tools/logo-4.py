import io

p = r"src\mcp.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
old = 'let attempt = client.get(&(origin + path)).set("User-Agent", "PAIGE-Desktop-connector-icon").call();'
new = 'let attempt = client.get(&format!("{origin}{path}")).set("User-Agent", "PAIGE-Desktop-connector-icon").call();'
assert raw.count(old) == 1, "anchor"
io.open(p, "w", encoding="utf-8", newline="").write(raw.replace(old, new, 1))
print("moved-value fixed")
