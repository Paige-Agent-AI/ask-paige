import io

def load(p):
    raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:70])

p = r"src-tauri\src\mcp.rs"
lines, nl = load(p)
i = find(lines, "fn mcp_receipts(")
# insert after the closing } of mcp_receipts
j = find(lines, "}", i + 1)
cmd = '''/// Brand marks (Owner prototype amendment 2026-12-27): when a connector is
/// added, PAIGE discovers the company's own icon from the server ITSELF -
/// fetched here, locally, never by the webview (no remote image loads, no CSP
/// or privacy drift). Cached under the app config dir per connection; falls
/// back honestly so the UI can show a derived monogram instead.
#[tauri::command]
pub fn mcp_server_icon(state: State<'_, Mutex<McpState>>, id: String) -> Option<String> {
    let url = {
        let guard = state.lock().ok()?;
        guard.servers.iter().find(|s| s.id == id).map(|s| s.display.clone())?
    };
    let cache_dir = crate::secrets::config_dir().ok()?.join("connector-icons");
    let safe: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    let file = cache_dir.join(format!("{}.bin", safe));
    if let Ok(bytes) = std::fs::read(&file) {
        return Some(data_url(&bytes));
    }
    let origin = server_origin(&url)?;
    let client = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(std::time::Duration::from_secs(10))
        .build();
    for path in ["/apple-touch-icon.png", "/favicon.ico", "/favicon.png", "/icon.png"] {
        let attempt = client.get(&(origin + path)).set("User-Agent", "PAIGE-Desktop-connector-icon").call();
        let resp = match attempt { Ok(r) => r, Err(_) => continue };
        if !(200..300).contains(&resp.status()) { continue; }
        let ctype = resp.header("content-type").unwrap_or("");
        if !(ctype.contains("image") || ctype.contains("octet-stream")) { continue; }
        let mut bytes = Vec::new();
        use std::io::Read;
        if resp.into_reader().take(65_537).read_to_end(&mut bytes).is_err() { continue; }
        if bytes.len() < 256 || bytes.len() > 65_536 || !plausible_image(&bytes) { continue; }
        let _ = std::fs::create_dir_all(&cache_dir);
        let _ = std::fs::write(&file, &bytes);
        return Some(data_url(&bytes));
    }
    None
}

fn server_origin(url: &str) -> Option<String> {
    let rest = url.split_once("://")?.1;
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() { return None; }
    Some(format!("{}://{}", url.split_once("://")?.0, host))
}

fn plausible_image(b: &[u8]) -> bool {
    b.starts_with(&[0x89, b'P', b'N', b'G']) || b.starts_with(&[0xFF, 0xD8]) || b.starts_with(b"GIF8")
        || b.starts_with(b"BM") || (b.len() > 4 && b[0] == 0x00 && b[1] == 0x00 && b[3] == 0x00) // ico
}

fn data_url(bytes: &[u8]) -> String {
    let mime = if bytes.starts_with(&[0x89, b'P', b'N', b'G']) { "image/png" }
        else if bytes.starts_with(&[0xFF, 0xD8]) { "image/jpeg" }
        else if bytes.starts_with(b"GIF8") { "image/gif" }
        else { "image/x-icon" };
    format!("data:{};base64,{}", mime, base64_encode(bytes))
}
'''.split("\n")
lines[j + 1:j + 1] = cmd
save(p, lines, nl)
print("mcp.rs: mcp_server_icon added")

# manifest + capabilities + security snapshot
b = r"build.rs"
lines, nl = load(b)
if '"mcp_server_icon"' not in "\n".join(lines):
    g = find(lines, '"mcp_receipts",')
    lines[g + 1:g + 1] = ['        "mcp_server_icon",']
save(b, lines, nl)
print("build.rs manifest")

cap = r"capabilities\default.json"
raw = io.open(cap, encoding="utf-8", newline="").read()
if "allow-mcp-server-icon" not in raw:
    anchor = '"allow-mcp-receipts",'
    i = raw.find(anchor)
    if i < 0:
        anchor = '"allow-mcp-connect",'; i = raw.find(anchor)
    eol = raw.find("\n", i) + 1
    ws = raw[raw.rfind("\n", 0, i) + 1:i]
    ws = ws[:len(ws) - len(ws.lstrip())]
    raw = raw[:eol] + ws + '"allow-mcp-server-icon",' + "\n" + raw[eol:]
    io.open(cap, "w", encoding="utf-8", newline="").write(raw)
    print("capabilities entry")

s = r"..\scripts\test-security-config.mjs"
raw = io.open(s, encoding="utf-8", errors="replace", newline="").read()
if "allow-mcp-server-icon" not in raw:
    i = raw.find('"allow-mcp-receipts",')
    if i < 0: i = raw.find('"allow-mcp-connect",')
    eol = raw.find("\n", i) + 1
    raw = raw[:eol] + '  "allow-mcp-server-icon",' + ("\r\n" if "\r\n" in raw[:4000] else "\n") + raw[eol:]
    io.open(s, "w", encoding="utf-8", newline="").write(raw)
    print("security snapshot entry")
