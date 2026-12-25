import io
p = r"src\gateway.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

i = find("let mut size: Option<String> = None;")
lines[i + 1:i + 1] = ["    let mut absorb = false;"]
j = find("if token.is_empty() || NOISE.contains(&token) { continue; }")
lines[j] = "        if token.is_empty() || NOISE.contains(&token) { absorb = false; continue; }"
k = find("size = Some(token.to_string());")
lines[k + 1:k + 1] = ["            absorb = false;"]
m = find("family = token.to_string();")
lines[m + 1:m + 1] = ["            absorb = true;"]
n = find("if !family.is_empty() && size.is_none() && all_digits {")
lines[n] = "        if absorb && !family.is_empty() && size.is_none() && all_digits {"
# ensure the else-clear exists: find the push_str line, check next non-comment closers
q = find("family.push_str(&token);")
# replace the enclosing if/else block: line n..q+1 currently 'if ... {', comment?, push, } -> add else
if lines[q + 1].strip() == "}":
    lines[q + 1:q + 2] = ["        } else {", "            absorb = false;", "        }"]
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("absorb-window fix applied")
