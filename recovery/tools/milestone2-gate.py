import io
p = r"src\ask.rs"
s = io.open(p, encoding="utf-8", newline="").read()
anchor = "    let mut executed_calls = std::collections::HashSet::new();"
assert s.count(anchor) == 1, "anchor not unique: %d" % s.count(anchor)
gate = (
"    // Intent enforcement (Owner Customer Zero 2026-12-25): computed here, applied\n"
"    // AFTER every tool surface merged into this vector and BEFORE the round loop\n"
"    // binds round_tools and the specialist clone site - the installed-binary\n"
"    // behavioral run proved a gate placed earlier is bypassed (WEB-DISC FAILs).\n"
"    // Workflow runs, specialist sessions, and slash/recognized commands keep\n"
"    // their full authorized scope; conversation turns with work in flight keep\n"
"    // tools so a bare \"yes\" can still execute the offer it accepts.\n"
"    {\n"
"        let slash_or_command = request.message.trim_start().starts_with('/')\n"
"            || crate::conversation_commands::recognize(&request.message).is_some();\n"
"        let intent_class: Option<&'static str> = if request.workflow.is_some()\n"
"            || specialist.is_some() || slash_or_command || awaiting_confirmation(checkpoint.as_ref())\n"
"        { None } else { conversational_class(&request.message) };\n"
"        intent_gated_tools(&mut tools, intent_class, request.pinned_workspace.is_some());\n"
"    }\n"
)
s = s.replace(anchor, gate + anchor, 1)
io.open(p, "w", encoding="utf-8", newline="").write(s)
print("gate wired at merge point")
