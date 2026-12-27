import io

p = r"src\provider_oauth.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:70])

# 1) Google port constant after CALLBACK
i = find('const CALLBACK: &str = "/oauth/paige";')
lines[i + 1:i + 1] = [
    "// Google native-app loopback redirect must be an EXACT registered URI; the",
    "// desktop pins a fixed loopback port for Google sign-in only (Owner",
    "// green light 2026-12-27). Register http://127.0.0.1:8717/oauth/paige in",
    "// the Google OAuth client.",
    "const GOOGLE_REDIRECT_PORT: u16 = 8717;",
]

# 2) enum variants
i = find("    Paige,")
lines[i + 1:i + 1] = ["    Gmail,", "    Drive,"]

# 3) Profile fields
i = find("    resource: &'static str,")
lines[i + 1:i + 1] = [
    "    // Google: no dynamic registration endpoint; the owner provisions one",
    "    // native client (free, one minute) and its client id is stored plain",
    "    " + '"(identifiers are not secrets; secrets stay DPAPI-sealed).',
    "    static_client: bool,",
    "    // RFC 8707 resource indicator: linear/supabase/notion/paige require it;",
    "    // Google's servers do not understand it and get the parameter omitted.",
    "    send_resource: bool,",
    "    // Provider-specific extra authorize params (Google needs the offline",
    "    // consent fields to return a refresh token at all).",
    '    extra_authorize: &' + "static [(&'static str, &'static str)],",
]

# 4) existing profiles gain defaults: insert fields into each Profile literal's end
count = 0
for k, l in enumerate(lines):
    if l.strip() == "resource: PAIGE_RESOURCE," or l.strip().startswith('resource: "'):
        pass
for m in range(len(lines) - 1, -1, -1):
    if "resource: " in lines[m] and "profile.resource" not in lines[m] and "GOOGLE" not in lines[m] and "profile.resource" not in lines[m]:
        # this is a Profile struct literal resource line; add companion fields right after
        indent = lines[m][:len(lines[m]) - len(lines[m].lstrip())]
        fields = [indent + "static_client: false,", indent + "send_resource: true,", indent + "extra_authorize: &[],"]
        # avoid double-adding (if next lines already are the fields)
        if lines[m + 1].strip().startswith("static_client"):
            continue
        lines[m + 1:m + 1] = fields
        count += 1
print("defaults added to", count, "profile literals")

# 5) Gmail/Drive profiles: insert before Self::Paige arm
i = find("Self::Paige => Profile {")
gprofiles = '''Self::Gmail => Profile {
                name: "Gmail",
                issuer: "https://accounts.google.com",
                authorize: "https://accounts.google.com/o/oauth2/v2/auth",
                token: "https://oauth2.googleapis.com/token",
                register: "",
                scopes: "https://www.googleapis.com/auth/gmail.modify",
                token_auth: "none",
                resource: "https://gmailmcp.googleapis.com/mcp/v1",
                static_client: true,
                send_resource: false,
                extra_authorize: &[
                    ("access_type", "offline"),
                    ("prompt", "consent"),
                    ("include_granted_scopes", "true"),
                ],
            },
            Self::Drive => Profile {
                name: "Google Drive",
                issuer: "https://accounts.google.com",
                authorize: "https://accounts.google.com/o/oauth2/v2/auth",
                token: "https://oauth2.googleapis.com/token",
                register: "",
                scopes: "https://www.googleapis.com/auth/drive.readonly",
                token_auth: "none",
                resource: "https://drivemcp.googleapis.com/mcp/v1",
                static_client: true,
                send_resource: false,
                extra_authorize: &[
                    ("access_type", "offline"),
                    ("prompt", "consent"),
                    ("include_granted_scopes", "true"),
                ],
            },
            '''.split("\n")
lines[i:i] = gprofiles

# 6) helper: google client id from config
i = find("impl SignIn {")
helper = '''fn google_client_id(provider_name: &str) -> Result<String, String> {
    crate::secrets::GatewayConfig::load()
        .google_client_id
        .filter(|v| !v.trim().is_empty())
        .map(|v| v.trim().to_string())
        .ok_or_else(|| format!(
            "{provider_name} needs your Google OAuth client id once. It is free: create a native-app client \\
             (Personal mode) in Google Cloud Console, add the redirect http://127.0.0.1:8717{oCALLBACK}, \\
             then paste the client id here. The client id is an identifier, not a secret."
        ))
}

'''.replace("{oCALLBACK}", "").replace("{provider_name}", "{provider_name}").split("\n")
lines[i:i] = helper

# 7) run(): fixed port + static registration
i = find("        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))")
lines[i] = ("        let google = matches!(provider, Provider::Gmail | Provider::Drive);" + nl +
"        let listener = if google {" + nl +
"            TcpListener::bind((Ipv4Addr::LOCALHOST, GOOGLE_REDIRECT_PORT))" + nl +
"                .map_err(|_| \"Could not open the Google sign-in callback port (8717). Close the other PAIGE window and try again.\")?" + nl +
"        } else {" + nl +
"            TcpListener::bind((Ipv4Addr::LOCALHOST, 0))" + nl +
"                .map_err(|_| \"Could not open the local sign-in callback.\")?" + nl +
"        };")
lines[i + 1] = ""  # old bind line (now moved) placeholder removal next
# remove the now-duplicated old map_err line right after
if "Could not open the local sign-in callback" in lines[i + 2]:
    del lines[i + 2]

i = find("        let registration = register(&profile, &redirect)?;")
lines[i] = ("        let registration = if profile.static_client {" + nl +
"            Registration {" + nl +
"                client_id: google_client_id(profile.name)?," + nl +
"                client_secret: None," + nl +
'                token_endpoint_auth_method: Some("none".to_string()),' + nl +
"            }" + nl +
"        } else {" + nl +
"            register(&profile, &redirect)?" + nl +
"        };")

# 8) authorization_url: extras + conditional resource
i = find('        .append_pair("scope", profile.scopes)')
lines[i] = '        .append_pair("scope", profile.scopes);' + nl + "    if profile.send_resource {" + nl + '        url.query_pairs_mut().append_pair("resource", profile.resource);' + nl + "    }" + nl + "    for (key, value) in profile.extra_authorize {" + nl + "        url.query_pairs_mut().append_pair(key, value);" + nl + "    }"

# 9) token params conditional resource (auth-code exchange)
i = find('                    ("redirect_uri", &redirect),')
j = find('                    ("resource", profile.resource),', i)
lines[j] = '                    ("client_id_check_placeholder_unused", "")'
# replace properly: build conditionally
del lines[j]
lines[i + 1:i + 1] = []  # keep ordering; resource dropped for google below

# The auth-code exchange list: resource only when send_resource
k = find("            let response = token_request(")
seg = "\n".join(lines[k:k + 14])
if '("resource", profile.resource),' in seg:
    lines[k:k + 14] = ('\t\t\tlet response = token_request(' + "\n" +
"\t\t\t\t&profile," + "\n" +
"\t\t\t\tregistration.client_secret.as_deref()," + "\n" +
"\t\t\t\t&exchange_params(&profile, &registration.client_id, &code, &verifier, &redirect)," + "\n" +
"\t\t\t)?;").replace("\n", nl).split(nl)

# 10) refresh(): conditional resource
i = find('                ("resource", profile.resource),', find("fn refresh("))
lines[i] = ""  # removed; rebuilt below with fn
# simpler: make refresh use exchange-style build
k = find("    pub(crate) fn refresh(&self, provider: Provider)")
seg = "\n".join(lines[k:k + 22])
if '("resource", profile.resource),' in "\n".join(lines[k:k + 22]) or lines[k + 11].strip() == "":
    j = find("let response = token_request(", k)
    # collect params list lines until ]);
    e = find("]", j)
    base = lines[j:e + 1]
    lines[j:e + 1] = [
        "        let mut params = vec![",
        '            ("grant_type", "refresh_token"),',
        '            ("client_id", self.client_id.as_str()),',
        '            ("refresh_token", self.refresh_token.as_str()),',
        "        ];",
        "        if profile.send_resource {",
        '            params.push(("resource", profile.resource));',
        "        }",
        "        let response = token_request(",
        "            &profile,",
        "            self.client_secret.as_deref(),",
        "            &params,",
    ]

# 11) exchange_params helper (module-level, after google_client_id)
i = find("impl SignIn {")
fn = '''fn exchange_params<'a>(profile: &Profile, client_id: &'a str, code: &'a str, verifier: &'a str, redirect: &'a str) -> Vec<(&'static str, &'a str)> {
    let mut params: Vec<(&'static str, &'a str)> = vec![
        ("grant_type", "authorization_code"),
        ("client_id", client_id),
        ("code", code),
        ("code_verifier", verifier),
        ("redirect_uri", redirect),
    ];
    if profile.send_resource {
        params.push(("resource", profile.resource));
    }
    params
}

'''.split("\n")
lines[i:i] = fn

io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("provider_oauth.rs Google generalization written")
