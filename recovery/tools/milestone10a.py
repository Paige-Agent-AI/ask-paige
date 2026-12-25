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

i = find("fn auto_select(")
ledger = '''/// PAIGE Auto qualification roster (Tier D-R rebuild of the recorded ledger):
/// availability resolves ONLY from live catalogs; ids are matched on
/// family+size tokens, never on packaging noise (gguf/ud/q4/xl/fp8...).
/// primary: qwen 3.8 @ 27b; fallbacks: qwen 3.5 @ 9b / 4b.
pub fn normalize_model_tokens(id: &str) -> (Option<String>, Option<String>) {
    const NOISE: &[&str] = &["gguf", "ud", "xl", "fp8", "instruct", "models", "it", "sl", "chat", "base"];
    let mut family = String::new();
    let mut size: Option<String> = None;
    for token in id.to_lowercase().split(|c: char| !c.is_ascii_alphanumeric()) {
        if token.is_empty() || NOISE.contains(&token.as_str()) { continue; }
        let all_digits = token.chars().all(|c| c.is_ascii_digit());
        let ends_b = token.ends_with('b') && token[..token.len() - 1].chars().all(|c| c.is_ascii_digit())
            && token.len() > 1;
        if size.is_none() && ends_b {
            size = Some(token.clone());
            continue;
        }
        if family.is_empty() && token.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) {
            family = token;
            continue;
        }
        if !family.is_empty() && size.is_none() && all_digits {
            // version continuation: "qwen3" + "8" -> "qwen38"
            family.push_str(&token);
        }
    }
    (if family.is_empty() { None } else { Some(family) }, size)
}

pub fn is_sovereign_qualified(id: &str) -> bool {
    let (family, size) = normalize_model_tokens(id);
    match (family.as_deref(), size.as_deref()) {
        (Some(f), Some(s)) => (f == "qwen38" && s == "27b") || (f == "qwen35" && (s == "9b" || s == "4b")),
        _ => false,
    }
}

'''
lines[i:i] = ledger.split("\n")

# gate sovereign candidates in auto_select
j = find("candidates.retain(|c| c.tools);")
# after the tools retain block, add roster gate - find the candidates filter line first
k = find("let mut candidates: Vec<&ModelCandidate> = catalog.iter().filter(|c| c.gateway == gw.gatew")
cont = k + 1
lines[cont:cont] = ["        if gw.gateway == \"sovereign\" {", "            candidates.retain(|c| is_sovereign_qualified(&c.id));", "        }"]

# tests
t = find("mod tests {")
tests = '''
    #[test]
    fn ledger_normalization_matches_family_and_size_only() {
        assert_eq!(normalize_model_tokens("/models/qwen3.8-gguf/Qwen3.8-27B-UD-Q4_K_XL.gguf"),
            (Some("qwen38".into()), Some("27b".into())));
        assert_eq!(normalize_model_tokens("/models/qwen3.8-27b-fp8"),
            (Some("qwen38".into()), Some("27b".into())));
        assert_eq!(normalize_model_tokens("Qwen3.5-9B-Instruct"),
            (Some("qwen35".into()), Some("9b".into())));
        assert!(is_sovereign_qualified("/models/qwen3.8-gguf/Qwen3.8-27B-UD-Q4_K_XL.gguf"));
        assert!(is_sovereign_qualified("/models/qwen3.8-27b-fp8"));
        assert!(!is_sovereign_qualified("someother/LLaMA-3-70B"));
        assert!(!is_sovereign_qualified("qwen39-120b"));
    }

    #[test]
    fn sovereign_roster_membership_is_families_and_sizes_only() {
        assert!(is_sovereign_qualified("/models/qwen3.8-gguf/Qwen3.8-27B-UD-Q4_K_XL.gguf"));
        assert!(is_sovereign_qualified("/models/qwen3.8-27b-fp8"));
        assert!(is_sovereign_qualified("Qwen3.5-9B-Instruct"));
        assert!(!is_sovereign_qualified("someother/LLaMA-3-70B"));
        assert!(!is_sovereign_qualified("qwen39-120b"));
        assert!(!is_sovereign_qualified("qwen3.8-70b"), "wrong size for family is not on roster");
    }'''
lines[t + 1:t + 1] = tests.split("\n")
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("ledger added")
