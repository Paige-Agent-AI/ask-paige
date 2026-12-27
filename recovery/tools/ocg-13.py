import io

cap = r"src-tauri\capabilities\default.json"
raw = io.open(cap, encoding="utf-8", newline="").read()
if "allow-ask-connect-opencode-go" not in raw:
    anchor = '"allow-ask-set-sovereign-window",'
    i = raw.find(anchor)
    assert i > 0, "cap anchor"
    eol = raw.find("\n", i) + 1
    ws = raw[raw.rfind("\n", 0, i) + 1:i]
    ws = ws[:len(ws) - len(ws.lstrip())]
    add = ""
    for perm in ("allow-ask-connect-opencode-go", "allow-ask-disconnect-opencode-go", "allow-ask-set-opencode-go-auto"):
        add += ws + '"' + perm + '",' + "\n"
    io.open(cap, "w", encoding="utf-8", newline="").write(raw[:eol] + add + raw[eol:])
    print("capabilities added")
else:
    print("capabilities already present")

s = r"scripts\test-security-config.mjs"
raw = io.open(s, encoding="utf-8", errors="replace", newline="").read()
if "allow-ask-connect-opencode-go" not in raw:
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    anchor = '"allow-ask-set-sovereign-window",'
    i = raw.find(anchor)
    assert i > 0, "snapshot anchor"
    eol = raw.find("\n", i) + 1
    add = (nl.join([
        "  // OpenCode Go provider (Owner assignment 2026-12-26): connect/disconnect +",
        "  // sovereignty-gated Auto opt-in (default off). No other new grants.",
        '  "allow-ask-connect-opencode-go",',
        '  "allow-ask-disconnect-opencode-go",',
        '  "allow-ask-set-opencode-go-auto",',
    ]) + nl)
    io.open(s, "w", encoding="utf-8", newline="").write(raw[:eol] + add + raw[eol:])
    print("snapshot added")
else:
    print("snapshot already present")
