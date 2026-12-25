import io
p = r"src\ask.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

# 1) bind + guard after web_query
i = find("let web_query = crate::web_search::command(command_message)?.map(str::to_owned);")
lines[i + 1:i + 1] = '''    let read_url = crate::web_search::read_command(command_message)?.map(str::to_owned);
    if read_url.is_some() && (!direct_command || request.skill_id.is_some()
        || !request.attachments.is_empty() || !request.context_refs.is_empty()) {
        return Err("Send /read as a single public https:// URL without attachments, a skill, or a workflow.".into());
    }'''.split("\n")

# 2) selection route arm after the web_query arm block (find "} else if web_query.is_some() {" then its closing pair)
i = find("} else if web_query.is_some() {")
assert "Searching the public web" in lines[i + 2]
lines[i + 5:i + 5] = '''    } else if read_url.is_some() {
        (Vec::new(), ModelSelection {
            selected: None, rationale: "Reading one public page directly (no model gateway required)...".into(),
            manual_pin_honored: false, considered: 0,
        })'''.split("\n")

# 3) run route tuple
i = find("(crate::web_search::ROUTE.into(), String::new())")
lines[i + 1:i + 1] = ['        } else if read_url.is_some() {', '            (crate::web_search::READ_ROUTE.into(), String::new())']

# 4) dispatch
i = find("crate::web_search::run(&app2, chat_id.as_deref(), &turn_id2, &query, &cancel_flag)")
lines[i + 1:i + 1] = ['        } else if let Some(url) = read_url {',
                      '            crate::web_search::run_read_command(&app2, chat_id.as_deref(), &turn_id2, &url, &cancel_flag)']

io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("/read routing wired")
