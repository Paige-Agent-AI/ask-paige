import io

p = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri\src\ask.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

# repair 1: orphan old match line after 'match fetched {'
old = "        match fetched {" + nl + "        match fetch_catalog(gw, key.as_deref()) {"
if old in raw:
    raw = raw.replace(old, "        match fetched {", 1)
    print("orphan removed")

lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:70])

# repair 2: duplicate closing brace after relocated detail arm
i = find("GatewayId::OpencodeGo => {")
j = find("Go catalog reachable", i)
k = find("}", j)          # else-close
m = find("}", k + 1)   # arm close
if m + 1 < len(lines) and lines[m + 1].strip() == "}" and lines[m + 2].strip().startswith("_ =>"):
    del lines[m + 1]
    print("dupe brace removed")
else:
    print("no dupe found - context:", lines[m + 1][:40] if m + 1 < len(lines) else "EOF")

io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
