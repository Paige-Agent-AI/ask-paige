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

# 1) struct def: replace bogus value lines with declarations
i = find("    resource: &'static str,")
j = find("    static_client: false,", i)
k = find("    extra_authorize: &[],", j)
lines[j:k + 1] = [
    "    static_client: bool,",
    "    // RFC 8707 resource indicator: required by the preset MCP issuers that",
    "    // understand it; Google's servers do not, so it is omitted for them.",
    "    send_resource: bool,",
    "    extra_authorize: &'static [(&'static str, &'static str)],",
]

# 2) authorization_url(): repair the chain break
i = find('        .append_pair("scope", profile.scopes);')
j = find("    if profile.send_resource {", i)
k = find("    for (key, value) in profile.extra_authorize {", j)
m = find("    }", k)
# current broken span: scope line ends chain; re-close properly after extras loop
# original chain was: url.query_pairs_mut()....append_pair(resource);
# find the resource append inside the if-block
r = find('url.query_pairs_mut().append_pair("resource", profile.resource);', j)
lines[r] = "        url.query_pairs_mut().append_pair(\"resource\", profile.resource);"
# the extras loop needs its own query_pairs_mut
e = find("        url.query_pairs_mut().append_pair(key, value);", k)
lines[e] = "        url.query_pairs_mut().append_pair(key, value);"
# ensure scope line keeps chain terminator
lines[i] = "        .append_pair(\"scope\", profile.scopes);"
# and remove duplicated resource append pair line from the original chain if still present
try:
    d = find('        .append_pair("resource", profile.resource);', i)
    if d < j:
        del lines[d]
except AssertionError:
    pass

# 3) check region visually later via cargo; write
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("struct + authorization_url repaired")
