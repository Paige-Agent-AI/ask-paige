import io, os, re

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
    raise AssertionError("not found: " + text[:60])

# ---------------- workflows.rs: Outputs commands (offline, model-independent) ----------------
w = r"src\workflows.rs"
lines, nl = load(w)
cmd = '''/// Outputs (rebuilt Tier-D capability; offline + model-independent): list every
/// committed artifact recorded in a chat's durable receipts, newest first.
#[tauri::command]
pub fn artifact_list(chat_id: String) -> Result<Vec<serde_json::Value>, String> {
    crate::chats::ChatsStore::access(false, |store| {
        let chat = store.find(&chat_id).ok_or("Conversation was not found.")?;
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        for event in chat.execution.iter().rev() {
            if event.kind != "tool" || !crate::chats::ChatsStore::artifact_tool(&event.tool) { continue; }
            if !matches!(event.outcome.as_str(), "committed_verified" | "target_verified") { continue; }
            let Ok(details) = serde_json::from_str::<serde_json::Value>(&event.details) else { continue; };
            let (Some(path), Some(sha)) = (details["path"].as_str(), details["after_sha256"].as_str()) else { continue; };
            if !seen.insert(path.to_string()) { continue; }
            // Report LIVE file state: verified means present AND hash-matches.
            let exists = std::path::Path::new(path).exists();
            let hashed = exists.then(|| crate::word_report::sha256_file(path).ok()).flatten();
            out.push(serde_json::json!({
                "tool": event.tool,
                "path": path,
                "sha256": sha,
                "turn_id": event.turn_id,
                "present": exists,
                "verified": hashed.as_deref() == Some(sha),
            }));
        }
        Ok(out)
    })
}

/// Reveal asks Windows to open the artifact with its default handler
/// (read-only affordance; no terminal spawn, so no X-gate surface added).
#[tauri::command]
pub fn artifact_reveal(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let listed = artifact_paths_for(&app)?;
    if !listed.iter().any(|p| p == &path) {
        return Err("That file is not a recorded artifact of this conversation.".to_string());
    }
    if !std::path::Path::new(&path).exists() { return Err("The saved file is no longer present.".to_string()); }
    std::process::Command::new("explorer").arg(&path)
        .spawn().map_err(|e| format!("Could not reveal the file: {e}"))?;
    Ok(())
}

/// Discard removes a committed artifact file ONLY after the caller proves it
/// with the recorded turn; the receipt stays (honest history). Refuses paths
/// outside the artifact list, twice over.
#[tauri::command]
pub fn artifact_discard(app: tauri::AppHandle, chat_id: String, turn_id: String, path: String) -> Result<(), String> {
    let artifacts = artifact_list(chat_id.clone())?;
    let Some(item) = artifacts.iter().find(|a| a["path"] == serde_json::json!(&path)) else {
        return Err("That file is not a recorded artifact.".to_string());
    };
    if item["turn_id"] != serde_json::json!(&turn_id) {
        return Err("This artifact belongs to a different turn.".to_string());
    }
    let file = std::path::Path::new(&path);
    if file.exists() { std::fs::remove_file(file).map_err(|e| format!("Could not remove the file: {e}"))?; }
    Ok(())
}

fn artifact_paths_for(_app: &tauri::AppHandle) -> Result<Vec<String>, String> {
    // Reveal is UI-driven from the Outputs list, which the webview obtained via
    // artifact_list for the ACTIVE chat; without chat context we cannot re-scope,
    // so reveal validates against ALL chats' committed artifacts on disk state.
    crate::chats::ChatsStore::all_artifact_paths()
}
'''.split("\n")
i = find(lines, "pub async fn workflow_accept_artifact")
lines[i:i] = cmd

# ---------------- chats.rs: helpers ----------------
c = r"src\chats.rs"
lines, nl = load(c)
helper = '''    /// All committed-artifact file paths across every chat (reveal-scope check).
    pub(crate) fn all_artifact_paths() -> Result<Vec<String>, String> {
        Self::access(false, |store| {
            let mut out = Vec::new();
            for chat in store.iter() {
                for event in chat.execution.iter() {
                    if event.kind != "tool" || !Self::artifact_tool(&event.tool) { continue; }
                    if !matches!(event.outcome.as_str(), "committed_verified" | "target_verified") { continue; }
                    if let Ok(d) = serde_json::from_str::<serde_json::Value>(&event.details) {
                        if let Some(p) = d["path"].as_str() { if !out.contains(&p.to_string()) { out.push(p.to_string()); } }
                    }
                }
            }
            Ok(out)
        })
    }
'''.split("\n")
j = find(lines, "pub(crate) fn previous_word_report")
lines[j:j] = helper
save(c, lines, nl)
print("chats.rs helpers")

# word_report sha256_file public?
r = r"src\word_report.rs"
raw = io.open(r, encoding="utf-8", errors="replace", newline="").read()
m = re.search(r"fn sha256_file", raw)
print("sha256_file exists:", bool(m), raw[m.start():m.start()+40] if m else "")
if m and not raw[m.start():m.start()+20].startswith("pub"):
    raw = raw[:m.start()] + "pub " + raw[m.start():]
    io.open(r, "w", encoding="utf-8", newline="").write(raw)
    print("sha256_file made pub(crate)-visible")

# ---------------- lib.rs handler + build.rs manifest + security snapshot ----------------
l = r"src\lib.rs"
lines, nl = load(l)
if "artifact_list," not in "\n".join(lines):
    g = find(lines, "account_identity::account_identity_status,")
    lines[g:g] = [
        "            workflows::artifact_list,",
        "            workflows::artifact_reveal,",
        "            workflows::artifact_discard,",
    ]
save(l, lines, nl)
print("lib.rs handler")

b = r"src-tauri\build.rs"
lines, nl = load(b)
if '"artifact_list"' not in "\n".join(lines):
    g = find(lines, '"account_identity_status",')
    lines[g:g] = ['        "artifact_list",', '        "artifact_reveal",', '        "artifact_discard",']
save(b, lines, nl)
print("build.rs manifest")

s = r"scripts\test-security-config.mjs"
lines, nl = load(s)
if '"allow-artifact-list"' not in "\n".join(lines):
    g = find(lines, '"allow-ask-set-sovereign-window",')
    lines[g + 1:g + 1] = [
        '  // Outputs (rebuilt Tier-D): list/reveal/discard committed artifacts;',
        '  // Provenance: Owner directive 2026-12-25 independent qualification.',
        '  "allow-artifact-list",',
        '  "allow-artifact-reveal",',
        '  "allow-artifact-discard",',
    ]
save(s, lines, nl)
print("security snapshot entries")

cap = r"src-tauri\capabilities\default.json"
raw = io.open(cap, encoding="utf-8", newline="").read()
if "allow-artifact-list" not in raw:
    anchor = '"allow-ask-set-sovereign-window",'
    i = raw.find(anchor)
    eol = raw.find("\n", i) + 1
    ws = raw[raw.rfind("\n", 0, i) + 1:i]
    ws = ws[:len(ws) - len(ws.lstrip())]
    add = "".join(ws + '"allow-artifact-%s",' % k + "\n" for k in ("list", "reveal", "discard"))
    io.open(cap, "w", encoding="utf-8", newline="").write(raw[:eol] + add + raw[eol:])
    print("capabilities entries")
