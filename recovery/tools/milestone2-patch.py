import io
p = r"src\ask.rs"
s = io.open(p, encoding="utf-8", newline="").read()

# 1) gate + tests reference a local name constant until web_search is rebuilt (milestone 3)
s = s.replace('tool["function"]["name"].as_str() == Some(crate::web_search::READ_TOOL)',
              'tool["function"]["name"].as_str() == Some(WEB_READ_TOOL_NAME)')
s = s.replace('let read = serde_json::json!({"type":"function","function":{"name": crate::web_search::READ_TOOL}});',
              'let read = serde_json::json!({"type":"function","function":{"name": WEB_READ_TOOL_NAME}});')
s = s.replace('.as_str().unwrap(), crate::web_search::READ_TOOL);', '.as_str().unwrap(), WEB_READ_TOOL_NAME);')
s = s.replace("fn intent_gated_tools(",
              "/// Name of the public web-read tool (owned by web_search once rebuilt; the\n"
              "/// base predates that module - the string keeps the gate independent of it).\n"
              "const WEB_READ_TOOL_NAME: &str = \"read_public_url\";\n\n"
              "fn intent_gated_tools(")

# 2) call site: work_context computation for the tiered prompt
old = 'let mut messages = vec![serde_json::json!({ "role": "system", "content": system_prompt(mode) })]'
new = ('let work_context = request.workflow.is_some()\n'
       '        || (request.pinned_workspace.is_some() && conversational_class(&request.message).is_none());\n'
       '    let mut messages = vec![serde_json::json!({ "role": "system", "content": system_prompt(mode, work_context) })]')
assert old in s, "call site not found"
s = s.replace(old, new, 1)

io.open(p, "w", encoding="utf-8", newline="").write(s)
print("patched ok")
