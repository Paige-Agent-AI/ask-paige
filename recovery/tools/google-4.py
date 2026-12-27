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

# Rebuild the Profile struct block exactly once (lines 51..74 area):
i = find("    token: &'static str,")
j = find("}", i)  # struct close
lines[i:j + 1] = [
    "    token: &'static str,",
    "    register: &'static str,",
    "    scopes: &'static str,",
    "    token_auth: &'static str,",
    "    resource: &'static str,",
    "    // Google has no dynamic registration endpoint; the owner provisions",
    "    // one native client and its id is stored plain (ids are not secrets).",
    "    static_client: bool,",
    "    // RFC 8707 resource indicator: sent only to issuers that use it.",
    "    send_resource: bool,",
    "    // Provider-specific extra authorize params (Google needs the offline",
    "    // consent fields to receive a refresh token at all).",
    "    extra_authorize: &'static [(&'static str, &'static str)],",
    "}",
]

# Fix the Gmail arm indentation artifact
k = find("Self::Gmail => Profile {")
lines[k] = "            Self::Gmail => Profile {"

io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("Profile struct rebuilt")
