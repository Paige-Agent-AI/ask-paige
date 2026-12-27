import io

def load(p):
    raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:70])

p = r"src\screens\ModelsConnections.tsx"
lines, nl = load(p)

# 1) import the bundled OpenCode mark
i = find(lines, 'import omniMark from "../assets/providers/omniroute.png";')
lines[i + 1:i + 1] = ['import opencodeMark from "../assets/providers/opencode.png";']

# 2) OpenCode Go row uses it
j = find(lines, '<ConnectionRow name="OpenCode Go" mark={routerLightMark} darkMark={routerDarkMark}')
lines[j] = lines[j].replace('mark={routerLightMark} darkMark={routerDarkMark}', 'mark={opencodeMark}')

# 3) ServerDetails: fetch + show the discovered icon when connected
k = find(lines, "function ServerDetails({ server, mcp }")
m = find(lines, "  const [busy, setBusy] = useState(false);", k)
lines[m + 1:m + 1] = [
    "  const [brand, setBrand] = useState<string | null>(null);",
    "  const [tried, setTried] = useState(false);",
]
# load on expand when connected
n = find(lines, "  async function change(operation: () => Promise<unknown>) {", k)
lines[n:n] = [
    "  useEffect(() => {",
    "    if (tried || server.state !== \"ready\" || !server.oauth_provider) return;",
    "    setTried(true);",
    "    invoke<string | null>(\"mcp_server_icon\", { id: server.id }).then(setBrand).catch(() => undefined);",
    "  }, [server.state, server.id, server.oauth_provider, tried]);",
    "",
]
# render next to the endpoint line
o = find(lines, '      <p className="provider-endpoint">{server.display}</p>', k)
lines[o + 1:o + 1] = [
    "      {brand && <p className=\"connection-help\"><img className=\"connector-brand\" src={brand}",
    "        alt=\"\" width={20} height={20} /> This is the company\'s own connector mark, discovered on connect.</p>}",
]
save(p, lines, nl)
print("ModelsConnections brand wiring")

# 4) useEffect import present?
raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
if "useEffect" not in raw.split("\n")[0]:
    raw = raw.replace('import { useState, type FormEvent, type ReactNode } from "react";',
        'import { useEffect, useState, type FormEvent, type ReactNode } from "react";', 1)
    io.open(p, "w", encoding="utf-8", newline="").write(raw)
    print("useEffect import")

# 5) CSS for the connector brand mark
with io.open(r"src\screens\ModelsConnections.css", "a", encoding="utf-8", newline="") as f:
    f.write(("\r\n" if "\r\n" in io.open(r"src\screens\ModelsConnections.css", encoding="utf-8", errors="replace").readline() else "\n")
            + ".connector-brand {\n  vertical-align: middle;\n  border-radius: 5px;\n  margin-right: 6px;\n}\n")
print("css appended")
