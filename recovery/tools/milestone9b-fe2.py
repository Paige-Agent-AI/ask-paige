import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

# 1) gateway.rs struct: add state field after configured field
g = r"src\gateway.rs"
lines, nl = load(g)
i = find(lines, "    pub configured: bool,")
lines[i + 1:i + 1] = [
    "    /// Derived honest state, serialized for the UI; computed via",
    "    /// GatewayState::derive at every construction site.",
    "    #[serde(default)]",
    "    pub state: GatewayState,",
]
# 2) helper literal fix
j = find(lines, "STATE_HELPER_PLACEHOLDER,")
lines[j] = "            state: GatewayState::derive(authenticated, reachable, authenticated, catalog_count),"
save(g, lines, nl)
print("gateway.rs fixed")

# 3) ask.rs push sites: add state after configured line
a = r"src\ask.rs"
lines, nl = load(a)
n = 0
out = []
for l in lines:
    out.append(l)
    if l.strip().startswith("configured:") and "state" not in l:
        indent = l[:len(l) - len(l.lstrip())]
        out.append(indent + "state: GatewayState::derive(key.is_some(), reachable_flag_placeholder, authenticated_flag_placeholder, catalog_count_placeholder),")
        n += 1
# replace placeholders per context: site 1 reachable: true authenticated var exists; simplify: compute AFTER push impossible (struct literal). Use local vars: push blocks have `reachable: true,` and `authenticated,` and `catalog_count: ids.len(),`.
for x, l in enumerate(out):
    if "reachable_flag_placeholder" in l:
        # find the enclosing literal upward to GatewayHealth {, then read fields
        start = x
        while "GatewayHealth {" not in out[start]:
            start -= 1
        block = out[start:x + 1]
        reach = "true" if any("reachable: true" in b for b in block) else "false"
        auth = "authenticated"
        cat = "ids.len()" if any("catalog_count: ids.len()" in b for b in block) else "0"
        indent = l[:len(l) - len(l.lstrip())]
        out[x] = indent + "state: GatewayState::derive(key.is_some(), %s, %s, %s)," % (reach, auth, cat)
lines = out
# import GatewayState
k = find(lines, "use gateway::") if any(l.strip().startswith("use gateway::") for l in lines[:60]) else None
for x in range(0, 80):
    if lines[x].strip().startswith("use crate::gateway::") and "GatewayHealth" in lines[x]:
        lines[x] = lines[x].replace("GatewayHealth", "GatewayHealth, GatewayState", 1) if "GatewayState" not in lines[x] else lines[x]
        break
else:
    raise AssertionError("gateway import not found")
save(a, lines, nl)
print("ask.rs: state at", n, "sites")
