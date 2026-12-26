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

# lib.rs handler
l = r"src-tauri\src\lib.rs"
lines, nl = load(l)
if "ask_set_sovereign_window" not in "\n".join(lines):
    i = find(lines, "ask::ask_set_reasoning_level,")
    lines[i + 1:i + 1] = ["            ask::ask_set_sovereign_window,"]
save(l, lines, nl)
print("lib.rs handler")

# build.rs manifest
b = r"src-tauri\build.rs"
lines, nl = load(b)
if "ask_set_sovereign_window" not in "\n".join(lines):
    i = find(lines, '"ask_set_reasoning_level",')
    lines[i + 1:i + 1] = ['        "ask_set_sovereign_window",']
save(b, lines, nl)
print("build.rs manifest")

# capability allowlist (owner-approved 12-24/25 schedule UX; snapshot provenance)
s = r"scripts\test-security-config.mjs"
lines, nl = load(s)
if "allow-ask-set-sovereign-window" not in "\n".join(lines):
    i = find(lines, '"allow-ask-set-reasoning-level",')
    lines[i + 1:i + 1] = ['  "allow-ask-set-sovereign-window",']
save(s, lines, nl)
print("security snapshot entry")

# capabilities/default.json (LF file - insert with literal newline)
c = r"src-tauri\capabilities\default.json"
raw = io.open(c, encoding="utf-8", newline="").read()
if "allow-ask-set-sovereign-window" not in raw:
    anchor = '"allow-ask-set-reasoning-level",'
    i = raw.find(anchor)
    assert i > 0
    eol = raw.find("\n", i)
    ws = raw[raw.rfind("\n", 0, i) + 1:i]
    ws = ws[:len(ws) - len(ws.lstrip())]
    raw = raw[:eol + 1] + ws + '"allow-ask-set-sovereign-window",' + raw[eol + 1:]
    io.open(c, "w", encoding="utf-8", newline="").write(raw)
    print("capability entry added")
else:
    print("capability already present")

# types/ask.ts
t = r"src\types\ask.ts"
raw = io.open(t, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
if "SovereignWindow" not in raw:
    old = "  reasoning_level?: string | null;" + nl + "}"
    assert raw.count(old) == 1
    raw = raw.replace(old,
        "  reasoning_level?: string | null;" + nl +
        "  sovereign_window?: SovereignWindow | null;" + nl + "}" + nl + nl +
        "export interface SovereignWindow {" + nl +
        "  enabled: boolean;" + nl + "  start_hour: number;" + nl + "  end_hour: number;" + nl + "}", 1)
    io.open(t, "w", encoding="utf-8", newline="").write(raw)
    print("types: window")
