import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

# ask.rs test literal + two test calls
a = r"src\ask.rs"
lines, nl = load(a)

i = 4681  # 0-based for line 4682
assert "ModelCandidate {" in lines[i - 2] or "ModelCandidate {" in lines[i - 1] or "context_bytes" in lines[i + 3], lines[i]
# find the context_bytes line right after
k = i
while "context_bytes" not in lines[k]:
    k += 1
ind = " " * (len(lines[k]) - len(lines[k].lstrip()))
lines[k + 1:k + 1] = [ind + "reasoning_supported: false, reasoning_levels: Vec::new(), vision_supported: false,"]

count = 0
for k, l in enumerate(lines):
    if "stream_chat(" in l and k > 4900:
        # find closing of this call
        depth = l.count("(") - l.count(")")
        e = k
        while depth > 0:
            e += 1
            depth += lines[e].count("(") - lines[e].count(")")
        seg = "\n".join(lines[k:e + 1])
        if "context_bytes" not in seg and "None, false" not in seg:
            import re
            m = re.search(r"(&mut evidence\w*,\s*)(\d+)\);", seg)
            if m:
                lines[e] = lines[e].replace(m.group(0), m.group(0)[:-2] + ", None, false);")
                count += 1
print("test calls fixed:", count)
save(a, lines, nl)

for path in (r"src\continuation.rs", r"src\chats.rs"):
    lines, nl = load(path)
    fixed = 0
    for k, l in enumerate(lines):
        if "context_bytes:" in l and "ModelCandidate" in "\n".join(lines[max(0, k - 4):k]):
            ind = " " * (len(l) - len(l.lstrip()))
            if fixed == 0:
                lines[k + 1:k + 1] = [ind + "reasoning_supported: false, reasoning_levels: Vec::new(), vision_supported: false,"]
                fixed += 1
    save(path, lines, nl)
    print(path, "fields added:", fixed)
