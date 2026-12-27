import io

p = r"src\screens\ModelsConnections.tsx"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

new_end = ("      </div>" + nl + "    </form>" + nl + "  );" + nl + "}")
a = raw.find(new_end)
assert a > 0
b = raw.find(leftover := nl + "}) {", a)
assert b > a, "leftover header"
next_anchor = nl + "function GatewayKey"
c = raw.find(next_anchor, b)
assert c > b
removed = raw[b + len(nl):c]
assert "Connection ID" in removed and removed.rstrip().endswith("}"), "sanity: not the old form body"
raw = raw[:b + len(nl)] + raw[c + len(nl):]
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("old form body removed:", len(removed), "chars")
