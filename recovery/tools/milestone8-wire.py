import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

l = r"src\lib.rs"
lines, nl = load(l)
i = find(lines, "mod route_evidence;") or 0
k = find(lines, "mod account_identity;") if any("mod account_identity;" in x for x in lines) else None
if k is None:
    j = find(lines, "mod ask;")
    lines[j + 1:j + 1] = ["mod account_identity;"]
j = find(lines, ".manage(Mutex::new(AskState::new()))")
lines[j + 1:j + 1] = [".manage(account_identity::AccountIdentityState::new())"
                      if lines[j].rstrip().endswith(")") and not lines[j].rstrip().endswith("),") else "    .manage(account_identity::AccountIdentityState::new()),"]
# safer: ensure comma handling - insert as its own statement line matching neighbors
j = find(lines, ".manage(account_identity::AccountIdentityState::new())")
if not lines[j].rstrip().endswith(",") and lines[j + 1].strip().startswith("."):
    lines[j] = lines[j] + ","
h = find(lines, "account_identity_status,") if any("account_identity_status" in x for x in lines) else None
if h is None:
    g = find(lines, "ask::ask_send,")
    lines[g + 1:g + 1] = [
        "            account_identity::account_identity_status,",
        "            account_identity::account_identity_register,",
        "            account_identity::account_identity_switch,",
        "            account_identity::account_identity_remove,",
        "            account_identity::account_identity_active_dir,",
    ]
save(l, lines, nl)
print("lib.rs wired")

b = r"build.rs"
lines, nl = load(b)
if "account_identity_status" not in "\n".join(lines):
    j = find(lines, '"ask_set_reasoning_level",')
    lines[j + 1:j + 1] = [
        '        "account_identity_status",',
        '        "account_identity_register",',
        '        "account_identity_switch",',
        '        "account_identity_remove",',
        '        "account_identity_active_dir",',
    ]
save(b, lines, nl)
print("build.rs manifest updated (NO capabilities entries - deliberate ACL denial)")
