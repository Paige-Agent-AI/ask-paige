import io

p = r"src\gateway.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

# remove the SECOND duplicate state-field block (fe2 inserted 4 lines after configured)
idxs = [i for i, l in enumerate(lines) if l.strip() == "pub state: GatewayState,"]
assert len(idxs) == 2, idxs
drop = idxs[1]
# each declaration is preceded by 2 doc lines + serde attr = 3 lines above
for d in range(drop - 3, drop + 1):
    assert lines[d] == "" or lines[d].strip().startswith("///") or lines[d].strip().startswith("#[serde") or lines[d].strip() == "pub state: GatewayState,", lines[d]
del lines[drop - 3:drop + 1]

# helper: catalog_count literal
for i, l in enumerate(lines):
    if "GatewayState::derive(authenticated, reachable, authenticated, catalog_count)" in l:
        lines[i] = l.replace("authenticated, catalog_count)", "authenticated, 0)")

io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("gateway.rs deduped + helper fixed")

# ask.rs: fully-qualified paths, insert state after the two configured lines
a = r"src\ask.rs"
raw = io.open(a, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]
out, n = [], 0
for l in lines:
    out.append(l)
    if l.strip() == "configured: key.is_some(),":
        indent = l[:len(l) - len(l.lstrip())]
        prev = "\n".join(out[-8:])
        reach = "true" if "reachable: true" in prev else "false"
        cat = "ids.len()" if "catalog_count: ids.len()" in prev else "0"
        out.append(indent + "state: crate::gateway::GatewayState::derive(key.is_some(), %s, authenticated, %s)," % (reach, cat))
        n += 1
io.open(a, "w", encoding="utf-8", newline="").write(nl.join(out))
print("ask.rs: state at", n, "production sites")
