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

a = r"src\screens\AskPaige.tsx"
lines, nl = load(a)

# 1) tab lists (native only; hosted stays honest)
i = find(lines, "const nativeWorkbenchTabs = ")
lines[i] = 'const nativeWorkbenchTabs = ["Plan", "Changes", "Versions", "Files", "Terminal", "Activity", "Outputs"] as const;'

# 2) tabpanel after the Files panel close (line 2591 pattern: Files panel ends with </div> before Terminal panel)
j = find(lines, 'id="workbench-view-Terminal"')
# the Terminal div line starts slightly above (class line); find the start line of that block
k = j
while "ask-workbench-view" not in lines[k]:
    k -= 1
panel = '''            <div className="ask-workbench-view" role="tabpanel" id="workbench-view-Outputs"
              aria-labelledby="workbench-tab-Outputs" hidden={workbenchTab !== "Outputs"}>
              <ArtifactOutputs chatId={activeChatId} />
            </div>'''.split("\n")
lines[k:k] = panel
save(a, lines, nl)
print("Outputs tab mounted")

# 3) Workflows.tsx honest copy -> real pointer
w = r"src\screens\Workflows.tsx"
lines, nl = load(w)
try:
    m = find(lines, "Use Outputs to reveal, discard or accept the saved file.")
    lines[m] = lines[m].replace("Use Outputs to reveal, discard or accept the saved file.",
                                "Reveal or discard the saved file in Workbench → Outputs.")
except AssertionError:
    m = find(lines, "Use Outputs to")
    lines[m] = lines[m].replace("Use Outputs to reveal, discard or accept the saved file.",
                                "Reveal or discard the saved file in Workbench → Outputs.")
save(w, lines, nl)
print("copy honest")
