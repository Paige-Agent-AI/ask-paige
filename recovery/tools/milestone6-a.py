import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def after(lines, pred, start=0):
    for i in range(start, len(lines)):
        if pred(lines[i]):
            return i
    raise AssertionError("anchor not found")

# ---------------- gateway.rs: capability fields ----------------
g = r"src\gateway.rs"
lines, nl = load(g)
i = after(lines, lambda l: l.strip() == "pub context_bytes: u64,")
lines[i + 1:i + 1] = [
    "/// Separated-reasoning support VERIFIED at connect/probe time (never inferred",
    "/// from the model name). Levels are advertised only when verified.",
    "#[serde(default)]",
    "pub reasoning_supported: bool,",
    "#[serde(default)]",
    "pub reasoning_levels: Vec<String>,",
    "/// Image input support verified from the catalog's input modalities.",
    "#[serde(default)]",
    "pub vision_supported: bool,",
]
d = after(lines, lambda l: l.strip().startswith("#[derive(") and "pub struct ModelCandidate" in lines[lines.index(l) + 1] if lines.index(l) + 1 < len(lines) else False)
# find derive line directly above the struct
s = after(lines, lambda l: "pub struct ModelCandidate" in l)
if "Default" not in lines[s - 1]:
    lines[s - 1] = lines[s - 1].replace(")]", ", Default)]")
save(g, lines, nl)
print("gateway.rs fields added, derive:", lines[s - 1].strip())

# ---------------- candidate() helper in gateway.rs ----------------
lines, nl = load(g)
c = after(lines, lambda l: l.strip().startswith("fn candidate("))
body_start = c + 1
j = after(lines, lambda l: "context_bytes: ctx," in l, body_start)
lines[j + 1:j + 1] = [
    "        reasoning_supported: false, reasoning_levels: Vec::new(), vision_supported: false,"
]
save(g, lines, nl)
print("candidate helper extended")

# ---------------- ask.rs ----------------
a = r"src\ask.rs"
lines, nl = load(a)

# construction literals: add fields after context_bytes lines inside ModelCandidate maps
count = 0
k = 0
while True:
    try:
        k = after(lines, lambda l: "context_bytes: ctx," in l or "context_bytes: 128_000," in l or "context_bytes: bytes," in l, k)
    except AssertionError:
        break
    prev = "\n".join(lines[max(0, k - 6):k])
    if "ModelCandidate {" in prev and "reasoning_supported" not in lines[k + 1]:
        lines[k + 1:k + 1] = ["reasoning_supported: false, reasoning_levels: Vec::new(), vision_supported: false,".rjust(len(lines[k]) - len(lines[k].lstrip()))]
        count += 1
    k += 1
print("ModelCandidate literals extended:", count)

save(a, lines, nl)
