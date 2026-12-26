import io

p = r"src\ask.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

i = next(k for k, l in enumerate(lines) if l.strip() == "vision_supported: false," and k > 300 and k < 325)
# currently AFTER the map close (line 319). Remove it.
del lines[i]
# and insert vision + vec fix inside the literal: find the else-line (was 316)
j = next(k for k, l in enumerate(lines) if "} else { Vec::new() }," in l and k < 325)
lines[j] = lines[j] + nl + "            vision_supported: false,"
# fix array -> vec (two physical lines)
k = next(x for x, l in enumerate(lines) if '["off".into()' in l)
cont = '                    "medium".into(), "high".into()]'
assert cont.strip() in lines[k + 1].strip(), lines[k + 1]
lines[k:k + 2] = ['                vec!["off".to_string(), "minimal".to_string(), "low".to_string(),'
                  + nl + '                    "medium".to_string(), "high".to_string()]']
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("repaired")
