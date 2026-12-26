import io

p = r"src\ask.rs"
lines = io.open(p, encoding="utf-8", newline="").read().split("\n")
assert lines[318].strip() == "vision_supported: false,", lines[318]
assert lines[315].strip() == "} else { Vec::new() },", lines[315]
assert '"medium".into(), "high".into()]' in lines[314], lines[314]
del lines[318]
lines[315] = lines[315].rstrip("\r") + ",\r" if False else lines[315].rstrip("\r") + "\r\n            vision_supported: false,"
lines[314:315] = [
    '                vec!["off".to_string(), "minimal".to_string(), "low".to_string(),',
    '                    "medium".to_string(), "high".to_string()]',
]
io.open(p, "w", encoding="utf-8", newline="").write("\n".join(lines))
print("repaired2")
