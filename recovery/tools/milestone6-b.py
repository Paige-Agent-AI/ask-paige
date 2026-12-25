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

# --- fix the *ctx literal ---
a = r"src\ask.rs"
lines, nl = load(a)
i = after(lines, lambda l: l.strip() == "context_bytes: *ctx,")
lines[i + 1:i + 1] = ["            reasoning_supported: false, reasoning_levels: Vec::new(), vision_supported: false,"]
save(a, lines, nl)
print("*ctx literal fixed")

# --- secrets.rs: persisted reasoning level ---
s = r"src\secrets.rs"
lines, nl = load(s)
i = after(lines, lambda l: l.strip() == "pub sovereign_key_protected: Option<String>,")
lines[i + 1:i + 1] = [
    "/// Owner-selected separated-reasoning level for models that VERIFIED the",
    "/// capability: None = auto (engine default), or off/minimal/low/medium/high.",
    "#[serde(default, skip_serializing_if = \"Option::is_none\")]",
    "pub reasoning_level: Option<String>,",
]
j = after(lines, lambda l: l.strip() == "sovereign_key_protected: None,")
lines[j + 1:j + 1] = ["reasoning_level: None,"]
k = after(lines, lambda l: l.strip() == "pub fn clear_sovereign_endpoint(&mut self) -> Result<(), String> {")
ke = k
while lines[ke].strip() != "}":
    ke += 1
methods = '''
    pub const REASONING_LEVELS: &[&str] = &["off", "minimal", "low", "medium", "high"];

    pub fn set_reasoning_level(&mut self, level: &str) -> Result<(), String> {
        let level = level.trim().to_ascii_lowercase();
        if level == "auto" {
            self.reasoning_level = None;
            return self.save();
        }
        if !Self::REASONING_LEVELS.contains(&level.as_str()) {
            return Err("Reasoning level must be auto, off, minimal, low, medium or high.".into());
        }
        self.reasoning_level = Some(level);
        self.save()
    }
'''
lines[ke + 1:ke + 1] = methods.split("\n")
save(s, lines, nl)
print("secrets.rs reasoning level added")
