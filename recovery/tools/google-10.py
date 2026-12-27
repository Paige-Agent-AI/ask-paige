import io, re

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

p = r"src\provider_oauth.rs"
lines, nl = load(p)
out = []
for l in lines:
    l = l.replace('|k == "access_type" && v == "offline"', '|*k == "access_type" && *v == "offline"')
    l = l.replace('|k == "prompt" && v == "consent"', '|*k == "prompt" && *v == "consent"')
    l = l.replace('|(k, _)| *k != "resource"', '|(k, _)| *k != "resource"')
    l = l.replace('|(k, _)| *k == "resource"', '|(k, _)| *k == "resource"')
    l = l.replace("q.as_str().contains", "q.contains")
    out.append(l)
save(p, out, nl)
print("provider_oauth test fixes")

p = r"src\mcp.rs"
lines, nl = load(p)
n = 0
for k, l in enumerate(lines):
    if "McpTransport::Remote {" in l and "notion_oauth:" in "".join(lines[k:k + 8]) and "google_oauth" not in "".join(lines[k:k + 9]):
        # insert google_oauth after the paige_oauth or notion_oauth field line within this literal
        for x in range(k, min(k + 10, len(lines))):
            if "paige_oauth" in lines[x]:
                indent = lines[x][:len(lines[x]) - len(lines[x].lstrip())]
                lines[x + 1:x + 1] = [indent + "google_oauth: None,"]
                n += 1
                break
save(p, lines, nl)
print("mcp.rs transport literals patched:", n)
