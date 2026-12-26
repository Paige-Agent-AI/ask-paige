import io

raw = io.open(r"src\screens\AskPaige.tsx", encoding="utf-8", errors="replace").read()
lines = raw.split("\n")
for k, l in enumerate(lines):
    s = l.strip()
    if "workbenchTab" in s and ("useState" in s or "as const" in s):
        print(k + 1, "|", s[:110])
    if '"Plan"' in s and '"Versions"' in s:
        print(k + 1, "|", s[:110])
