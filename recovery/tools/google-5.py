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
    raise AssertionError("not found: " + text[:70])

# --- 1) provider_oauth.rs: drop orphan chain line ---
p = r"src\provider_oauth.rs"
lines, nl = load(p)
i = find(lines, "        .append_pair(\"resource\", profile.resource);", find(lines, "    for (key, value) in profile.extra_authorize {"))
del lines[i]
save(p, lines, nl)
print("orphan chain line removed")

# --- 2) secrets.rs: google_client_id field + default + setter ---
p = r"src\secrets.rs"
lines, nl = load(p)
i = find(lines, "pub sovereign_window: Option<SovereignWindow>,")
lines[i + 1:i + 1] = [
    "    /// Google OAuth NATIVE app client id (public identifier - NOT a",
    "    /// secret; owner-created per the in-app instructions). Required for",
    "    /// Gmail/Drive connections; tokens themselves are DPAPI-sealed",
    "    /// inside the MCP grant stores, never here.",
    '    #[serde(default, skip_serializing_if = "Option::is_none")]',
    "    pub google_client_id: Option<String>,",
]
j = find(lines, "sovereign_window: Some(SovereignWindow { enabled: true, start_hour: 10, end_hour: 22 }),")
lines[j + 1:j + 1] = ["            google_client_id: None,"]
k = find(lines, "    pub fn set_sovereign_window")
lines[k:k] = [
    "    pub fn set_google_client_id(&mut self, value: &str) -> Result<(), String> {",
    "        let v = value.trim();",
    "        if v.is_empty() || v.len() > 128 || !v.chars().all(|c| c.is_ascii_alphanumeric() || \"-_.\".contains(c)) {",
    '            return Err("Enter the OAuth client id exactly as shown in Google Cloud Console.".to_string());',
    "        }",
    "        self.google_client_id = Some(v.to_string());",
    "        self.save()",
    "    }",
    "",
]
save(p, lines, nl)
print("secrets.rs: google_client_id added")

# --- 3) mcp.rs: google_oauth transport field, arm, and grant selection ---
p = r"src\mcp.rs"
lines, nl = load(p)
# 3a struct field
i = find(lines, "notion_oauth: Option<String>,")
lines[i + 1:i + 1] = [
    "        #[serde(default, skip_serializing_if = \"Option::is_none\")]",
    "        google_oauth: Option<String>,",
]
count_struct = 1
# 3b construction at sign-in (the tuple site ~1707)
j = find(lines, "let (linear_oauth, supabase_oauth, notion_oauth, paige_oauth) = match provider {")
lines[j] = "        let (linear_oauth, supabase_oauth, notion_oauth, paige_oauth, google_oauth) = match provider {"
k = find(lines, "Provider::Paige => (None, None, None, Some(sealed)),", j)
lines[k] = "            Provider::Paige => (None, None, None, Some(sealed), None),"
lines[k + 1:k + 1] = [
    "            Provider::Gmail | Provider::Drive => (None, None, None, None, Some(sealed)),",
]
# construction literal
m = find(lines, "url, auth_header: None, auth_token: None, linear_oauth, supabase_oauth, notion_oauth")
lines[m] = lines[m].rstrip().rstrip(",") + ", paige_oauth" if "paige_oauth" not in lines[m] else lines[m]
# find the continuation line that sets paige_oauth: ...
for x in range(m, m + 4):
    if "paige_oauth" in lines[x]:
        if not lines[x].rstrip().endswith(","):
            lines[x] = lines[x].rstrip() + ","
        lines[x + 1:x + 1] = ["            google_oauth,"]
        break
save(p, lines, nl)
print("mcp.rs: google_oauth field wired (construction + sign-in arm)")
