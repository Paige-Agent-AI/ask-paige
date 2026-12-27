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

# ============ provider_oauth.rs: shared resource consts ============
p = r"src\provider_oauth.rs"
lines, nl = load(p)
i = find(lines, 'pub(crate) const PAIGE_RESOURCE')
lines[i + 1:i + 1] = [
    'pub(crate) const GMAIL_RESOURCE: &str = "https://gmailmcp.googleapis.com/mcp/v1";',
    'pub(crate) const DRIVE_RESOURCE: &str = "https://drivemcp.googleapis.com/mcp/v1";',
]
# profiles use the consts
for a, b in (('resource: "https://gmailmcp.googleapis.com/mcp/v1",', "resource: GMAIL_RESOURCE,"),
             ('resource: "https://drivemcp.googleapis.com/mcp/v1",', "resource: DRIVE_RESOURCE,")):
    k = find(lines, a)
    lines[k] = lines[k].replace(a, b)
save(p, lines, nl)
print("provider_oauth consts ok")

# ============ connected_tools.rs: Service::Gmail/Drive + policies ============
p = r"src\connected_tools.rs"
lines, nl = load(p)
i = find(lines, "    Paige,")
lines[i + 1:i + 1] = ["    Gmail,", "    Drive,"]
j = find(lines, "            Self::Paige => Some(Provider::Paige),")
lines[j + 1:j + 1] = [
    "            Self::Gmail => Some(Provider::Gmail),",
    "            Self::Drive => Some(Provider::Drive),",
]
k = find(lines, "const LINEAR: &[Tool] = &[")
gmail_block = '''// Google Workspace official MCP servers (Owner green light 2026-12-27).
// Tool names come from Google's published MCP references; both prefixed and
// bare forms are listed because servers may normalize names. Anything not
// here is refused ("not supported by PAIGE"). Drafts/sends are WRITE tools:
// they require Build mode + the native confirmation dialog + receipt, and
// email SEND additionally requires an owner-verified recipient rule below.
const GMAIL: &[Tool] = &[
    Tool::read("gmail.search_threads", "Search Gmail threads."),
    Tool::read("search_threads", "Search Gmail threads."),
    Tool::read("gmail.get_thread", "Read a Gmail thread."),
    Tool::read("get_thread", "Read a Gmail thread."),
    Tool::read("gmail.list_labels", "List Gmail labels."),
    Tool::read("list_labels", "List Gmail labels."),
    Tool::write("gmail.create_draft", "Save an email draft (never sends)."),
    Tool::write("create_draft", "Save an email draft (never sends)."),
    Tool::write("gmail.send_draft", "Send an existing draft."),
    Tool::write("send_draft", "Send an existing draft."),
];
const DRIVE: &[Tool] = &[
    Tool::read("drive.search_files", "Search files in Google Drive."),
    Tool::read("search_files", "Search files in Google Drive."),
    Tool::read("drive.read_file_content", "Read Drive document content."),
    Tool::read("read_file_content", "Read Drive document content."),
    Tool::read("drive.get_file_metadata", "Read a Drive file's metadata."),
    Tool::read("get_file_metadata", "Read a Drive file's metadata."),
    Tool::read("list_shared_drives", "List shared drives."),
    Tool::read("get_shared_drive_metadata", "Read shared-drive metadata."),
    Tool::read("download_file_content", "Download a file's content."),
];

'''.split("\n")
lines[k:k] = gmail_block
# tools() match arms
t = find(lines, "fn tools(self) -> &'static [Tool] {")
a = find(lines, "Self::Paige =>", t)
lines[a + 1:a + 1] = [
    "            Self::Gmail => GMAIL,",
    "            Self::Drive => DRIVE,",
]
save(p, lines, nl)
print("connected_tools: Gmail/Drive policy lists ok")

# ============ mcp.rs ============
p = r"src\mcp.rs"
lines, nl = load(p)
# tuple arms -> 5 elements
for old in ("Provider::Linear => (Some(sealed), None, None, None),",
            "Provider::Supabase => (None, Some(sealed), None, None),",
            "Provider::Notion => (None, None, Some(sealed), None),"):
    i = find(lines, old)
    lines[i] = old[:-2] + ", None),"
# service() exact patterns: add google_oauth: None
for probe in ("Self::Remote { url, linear_oauth: Some(_), supabase_oauth: None, notion_oauth: N",
              "Self::Remote { url, linear_oauth: None, supabase_oauth: Some(_), notion_oauth: N",
              "Self::Remote { url, linear_oauth: None, supabase_oauth: None, notion_oauth: Some",
              "Self::Remote { url, linear_oauth: None, supabase_oauth: None, notion_oauth: None"):
    i = find(lines, probe)
    lines[i] = lines[i].replace("notion_oauth: N", "google_oauth: None, notion_oauth: N") \
                      .replace("notion_oauth: Some", "google_oauth: None, notion_oauth: Some")
# new service() arms for gmail/drive before the Stdio arm
i = find(lines, "Self::Stdio { github_repository: Some(repository), .. }")
lines[i:i] = [
    "            Self::Remote { url, google_oauth: Some(_), .. }",
    "                if url == provider_oauth::GMAIL_RESOURCE => Some(Service::Gmail),",
    "            Self::Remote { url, google_oauth: Some(_), .. }",
    "                if url == provider_oauth::DRIVE_RESOURCE => Some(Service::Drive),",
]
# mcp_add_remote initializer
i = find(lines, "            paige_oauth: None,", find(lines, "let mut server = McpServerConfig {"))
lines[i + 1:i + 1] = ["            google_oauth: None,"]
# sign_in_remote url match arms
i = find(lines, "Service::Paige => provider_oauth::PAIGE_RESOURCE.into(),")
lines[i + 1:i + 1] = [
    "            Service::Gmail => provider_oauth::GMAIL_RESOURCE.into(),",
    "            Service::Drive => provider_oauth::DRIVE_RESOURCE.into(),",
]
# oauth_header sealed selection arm
i = find(lines, "McpTransport::Remote { paige_oauth: Some(sealed), .. } if provider == Provider::Paige")
lines[i + 1:i + 1] = [
    "        McpTransport::Remote { google_oauth: Some(sealed), .. }",
    "            if matches!(provider, Provider::Gmail | Provider::Drive) => sealed,",
]
# commands
i = find(lines, "pub(crate) async fn mcp_linear_oauth(app: AppHandle, id: Option<String>) -> Result<McpServerStatus, String> {")
lines[i:i] = '''#[tauri::command]
pub(crate) async fn mcp_gmail_oauth(app: AppHandle, id: Option<String>) -> Result<McpServerStatus, String> {
    sign_in_remote(app, Service::Gmail, id, None).await
}

#[tauri::command]
pub(crate) async fn mcp_drive_oauth(app: AppHandle, id: Option<String>) -> Result<McpServerStatus, String> {
    sign_in_remote(app, Service::Drive, id, None).await
}

#[tauri::command]
pub(crate) fn mcp_google_client(client_id: String) -> Result<serde_json::Value, String> {
    let mut config = crate::secrets::GatewayConfig::load();
    config.set_google_client_id(&client_id)?;
    Ok(serde_json::json!({"google_client_id_set": true}))
}

'''.split("\n")
save(p, lines, nl)
print("mcp.rs fully wired")

# ============ lib.rs + build.rs + capabilities + snapshot ============
l = r"src\lib.rs"
lines, nl = load(l)
if "mcp::mcp_gmail_oauth," not in "\n".join(lines):
    i = find(lines, "mcp::mcp_linear_oauth,")
    lines[i:i] = ["            mcp::mcp_gmail_oauth,", "            mcp::mcp_drive_oauth,", "            mcp::mcp_google_client,"]
save(l, lines, nl)
b = r"build.rs"
lines, nl = load(b)
if '"mcp_gmail_oauth"' not in "\n".join(lines):
    i = find(lines, '"mcp_linear_oauth",')
    lines[i:i] = ['        "mcp_gmail_oauth",', '        "mcp_drive_oauth",', '        "mcp_google_client",']
save(b, lines, nl)
c = r"capabilities\default.json"
raw = io.open(c, encoding="utf-8", newline="").read()
if "allow-mcp-gmail-oauth" not in raw:
    i = raw.find('"allow-mcp-linear-oauth",')
    eol = raw.find("\n", i) + 1
    ws = raw[raw.rfind("\n", 0, i) + 1:i]
    ws = ws[:len(ws) - len(ws.lstrip())]
    add = "".join(ws + '"allow-mcp-%s",' % k + "\n" for k in
                  ("gmail-oauth", "drive-oauth", "google-client"))
    io.open(c, "w", encoding="utf-8", newline="").write(raw[:eol] + add + raw[eol:])
s = r"..\scripts\test-security-config.mjs"
raw = io.open(s, encoding="utf-8", errors="replace", newline="").read()
if "allow-mcp-gmail-oauth" not in raw:
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    i = raw.find('"allow-mcp-linear-oauth",')
    eol = raw.find("\n", i) + 1
    add = nl.join([
        '  // Google Workspace MCP (Gmail/Drive) - Owner green light 2026-12-27.',
        '  "allow-mcp-gmail-oauth",',
        '  "allow-mcp-drive-oauth",',
        '  "allow-mcp-google-client",',
    ]) + nl
    io.open(s, "w", encoding="utf-8", newline="").write(raw[:eol] + add + raw[eol:])
print("registrations done")
