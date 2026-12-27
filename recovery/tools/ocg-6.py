import io

p = r"C:\Users\tonig\paige\work\verify-opencode-go\src-tauri\src\ask.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

# locate the wrongly-inserted arm
i = next(k for k, l in enumerate(lines) if "GatewayId::OpencodeGo => {" in l and k > 390)
# the block runs from i until its closing "                    }" (20-space indent)
depth = 0
j = i
while True:
    depth += lines[j].count("{") - lines[j].count("}")
    if depth == 0:
        break
    j += 1
block = lines[i:j + 1]
del lines[i:j + 1]

# block was inserted before the Openrouter arm closed (missing its closing brace
# at that point); re-close the OpenRouter arm properly: the line before i is
# the else-close "                        }" -> needs "                    }"
k = i - 1
assert lines[k].strip() == "}", lines[k]
lines[k + 1:k + 1] = ["                    }"]
# insert the arm AFTER that close
lines[k + 2:k + 2] = block
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("detail arm relocated")
