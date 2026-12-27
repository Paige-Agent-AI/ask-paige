import io

cap = r"src-tauri\capabilities\default.json"
raw = io.open(cap, encoding="utf-8", newline="").read()
for perm in ("allow-ask-connect-opencode-go", "allow-ask-disconnect-opencode-go", "allow-ask-set-opencode-go-auto"):
    line = '    "' + perm + '",\n'
    if line in raw:
        raw = raw.replace(line, "", 1)
io.open(cap, "w", encoding="utf-8", newline="").write(raw)
print("premature capabilities removed (ordered after handback)")
