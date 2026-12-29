//! Model-facing project discovery. Use the same grant and read authority as read_file.
//! Never send file bodies in bulk or count a search as inspection for an edit.
use super::*;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};

const MAX_PATHS: usize = 32_768;
const MAX_PAGE: usize = 100;
const MAX_PAGE_BYTES: usize = 20_000;
const MAX_SCAN_BYTES: u64 = 4 * 1024 * 1024;

/// Contiguous coverage for one actor and one bound task. Retain only the
/// cursor across checkpoints. EOF on a suffix alone proves nothing about
/// earlier bytes. Call only after a successful broker read.
#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
pub(crate) struct ReadProgress {
    root: String,
    path: String,
    hash: String,
    next: u64,
    total: u64,
}

pub(crate) fn observe_window(
    progress: &mut Option<ReadProgress>,
    root: &str,
    value: &Value,
) -> bool {
    let (Some(path), Some(hash), Some(start), Some(n), Some(total), Some(text)) = (
        value["path"].as_str(), value["sha256"].as_str(), value["offset_bytes"].as_u64(),
        value["delivered_bytes"].as_u64(), value["total_bytes"].as_u64(), value["content"].as_str()
    ) else { return false };
    if root.is_empty() || path.is_empty() || hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        || n != text.len() as u64 || (n == 0 && total != 0)
        || value.get("truncated").is_some_and(|t| t != false) || value["size"].as_u64() != Some(total) {
        return false;
    }
    let Some(end) = start.checked_add(n).filter(|n| *n <= total) else { return false };
    if start != 0 && !progress.as_ref().is_some_and(|p| p.root == root && p.path == path
        && p.hash == hash && p.next == start && p.total == total) {
        return false;
    }
    if end < total && value["complete"] == false && value["next_offset_bytes"] == end {
        *progress = Some(ReadProgress {
            root: root.into(), path: path.into(), hash: hash.into(), next: end, total,
        });
        return false;
    }
    if end != total || value["complete"] != true || value.get("next_offset_bytes") != Some(&Value::Null) {
        return false;
    }
    *progress = None;
    true
}

/// Convert a last-page signal into an honest whole-read signal before
/// downstream consumers see a window. Only native broker results enter here.
pub(crate) fn record_coverage(progress: &mut Option<ReadProgress>, root: &str, value: &mut Value) {
    if !observe_window(progress, root, value) && value["complete"] == true {
        value["complete"] = json!(false);
        value["next_offset_bytes"] = json!(0);
        value["notice"] = json!("This is only a suffix or the earlier pages could not be confirmed. Read from byte zero and follow each next offset with the same file hash.");
    }
}

// Local evidence only. Never run package scripts, consult a registry, or include
// dependency URLs, tokens or package names in this aggregate. The enclosing
// read receipt binds it to the exact file and retains its own paging contract.
pub(crate) fn dependency_review(path: &str, content: &str) -> Option<Value> {
    if path.rsplit(['/', '\\']).next()? != "package-lock.json" { return None; }
    let unavailable = || json!({"status":"unassessed","reason":"Expected an npm v2/v3 packages map",
        "advisory_lookup":false});
    let Ok(lock) = serde_json::from_str::<Value>(content.trim_start_matches('\u{feff}')) else {
        return Some(unavailable());
    };
    let Some(packages) = lock["packages"].as_object().filter(|_|matches!(lock["lockfileVersion"].as_u64(), Some(2|3))) else {
        return Some(unavailable());
    };
    let (mut links, mut scripts, mut missing, mut http, mut git, mut unknown) = (0,0,0,0,0,0);
    let mut entries = 0;
    for (name, item) in packages {
        if name.is_empty() { continue; }
        if !item.is_object() { return Some(unavailable()); }
        entries += 1;
        if item["link"] == true { links += 1; continue; }
        if item["hasInstallScript"] == true { scripts += 1; }
        let resolved = item["resolved"].as_str().unwrap_or_default();
        let scheme = resolved.split_once(':').map(|p|p.0.to_ascii_lowercase()).unwrap_or_default();
        match scheme.as_str() {
            "http" | "https" => {
                if scheme == "http" { http += 1; }
                if item["integrity"].as_str().is_none_or(|s|s.trim().is_empty()) { missing += 1; }
            }
            "git" | "github" | "git+https" | "git+ssh" | "git+http" => git += 1,
            _ => unknown += 1,
        }
    }
    Some(json!({"status":"inventory_only","scope":"whole npm lockfile, excluding root",
        "entries":entries,"links":links,"has_install_script":scripts,"http_sources":http,
        "web_sources_missing_integrity":missing,"git_sources":git,"other_or_unspecified":unknown,
        "advisory_lookup":false,"artifact_integrity_verified":false}))
}

#[test]
fn dependency_review_is_aggregate_only_and_not_an_advisory_scan() {
    let input = json!({"lockfileVersion":3,"packages":{"":{},"local":{"link":true},
        "dep":{"resolved":"http://example.invalid/private?token=fictional","hasInstallScript":true},
        "private":{"resolved":"git+ssh://example.invalid/private"},
        "normal":{"resolved":"https://example.invalid","integrity":"unchecked"}}});
    let summary = dependency_review("app/package-lock.json",&input.to_string()).unwrap();
    assert_eq!(summary["entries"],4);
    for key in ["links","http_sources","web_sources_missing_integrity","has_install_script","git_sources"] {
        assert_eq!(summary[key],1);
    }
    assert!(!summary.to_string().contains("private"));
    assert!(!summary.to_string().contains("fictional"));
    assert_eq!(summary["artifact_integrity_verified"],false);
    assert_eq!(summary["advisory_lookup"],false);
    for invalid in ["{", "{}", r#"{"lockfileVersion":1,"packages":{}}"#] {
        assert_eq!(dependency_review("package-lock.json",invalid).unwrap()["status"],"unassessed");
    }
    assert!(dependency_review("other-package-lock.json",&input.to_string()).is_none());
}

pub(crate) fn parameters(search: bool) -> Value {
    let mut schema = json!({"type":"object","additionalProperties":false,"properties":{
        "prefix":{"type":"string","description":"Optional relative folder or file."},
        "limit":{"type":"integer","minimum":1,"maximum":MAX_PAGE},
        "cursor":{"type":"string"}
    }});
    if search {
        schema["properties"]["query"] = json!({"type":"string","description":"One line of literal text, up to 256 UTF-8 bytes."});
        schema["required"] = json!(["query"]);
    }
    schema
}

fn visible(path: &str) -> bool {
    path.split('/').all(|part| {
        let lower = part.to_ascii_lowercase();
        !part.is_empty()
            && !lower.starts_with("credentials")
            && !lower.starts_with("id_rsa")
            && !lower.starts_with("id_ed25519")
            && !lower.ends_with(".local")
            && !part.starts_with('.')
            && !part.ends_with([' ', '.'])
            && !part.contains([':', '\\'])
            && !part.chars().any(char::is_control)
            && !matches!(
                lower.as_str(),
                "node_modules"
                    | "target"
                    | "target-test"
                    | "dist"
                    | "dist-ssr"
                    | "__pycache__"
                    | "vendor"
                    | "secrets.json"
            )
            && !matches!(
                part.rsplit('.')
                    .next()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .as_str(),
                "pem" | "pfx" | "p12" | "key" | "jks" | "kdbx"
            )
    })
}

fn check(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::Acquire) {
        Err("cancelled".into())
    } else {
        Ok(())
    }
}

// Non-repository folders use the broker's native filesystem path, never a shell.
// A nested repository or ignore boundary requires a narrower, explicitly pinned root.
fn walk(
    root: &Path,
    dir: &Path,
    paths: &mut Vec<String>,
    left: &mut usize,
    depth: usize,
    cancel: &AtomicBool,
) -> Result<(), String> {
    if depth > 32 {
        return Err("Folder tree too deep. Narrow the prefix.".into());
    }
    let _hold = hold_project_directory(dir)?;
    if [".git", ".gitignore"]
        .iter()
        .any(|name| dir.join(name).exists())
    {
        return Err("Select the Git project directly to respect its exclusions.".into());
    }
    for entry in fs::read_dir(dir).map_err(|_| "Cannot enumerate the selected folder.")? {
        check(cancel)?;
        *left = left
            .checked_sub(1)
            .ok_or("Folder too large. Narrow the prefix.")?;
        let entry = entry.map_err(|_| "Cannot read a directory entry.")?;
        let path = entry.path();
        let rel = path
            .strip_prefix(root)
            .map_err(|_| "Folder changed.")?
            .to_str()
            .ok_or("Unsupported path encoding.")?
            .replace('\\', "/");
        if !visible(&rel) || is_reparse_point(&path) || crate::scope::is_protected_path(&path) {
            continue;
        }
        let kind = entry
            .file_type()
            .map_err(|_| "Cannot check a directory entry.")?;
        if kind.is_dir() {
            walk(root, &path, paths, left, depth + 1, cancel)?;
        } else if kind.is_file() {
            paths.push(rel);
        }
    }
    Ok(())
}

fn inventory(root: &Path, prefix: &str, cancel: &AtomicBool) -> Result<Vec<String>, String> {
    check(cancel)?;
    let git = root
        .join(".git")
        .try_exists()
        .map_err(|_| "Cannot verify repository boundaries.")?;
    if !git && root.join(".gitignore").exists() {
        return Err("Select the repository root to respect its exclusions.".into());
    }
    let mut paths = Vec::new();
    let mut folder = root.to_path_buf();
    let mut held = Vec::new();
    if !prefix.is_empty() {
        if !visible(prefix) {
            return Err("Use a visible project-relative folder.".into());
        }
        folder = validate_target(root, prefix, true)
            .map_err(|_| "Invalid or inaccessible project prefix.")?;
        if !folder.exists() {
            return Err("Project prefix not found.".into());
        }
        let mut at = root.to_path_buf();
        for component in prefix.split('/') {
            at.push(component);
            if at.is_dir() {
                held.push(hold_project_directory(&at)?);
                if crate::scope::is_protected_path(&at)
                    || at.join(".git").exists()
                    || (!git && at.join(".gitignore").exists())
                {
                    return Err("The requested prefix crosses a project boundary.".into());
                }
            }
        }
    }
    if git {
        if is_reparse_point(&root.join(".git")) {
            return Err("The repository is redirected.".into());
        }
        let names = crate::project::git_sync::source_paths(root, prefix, cancel)?;
        for rel in names.split_terminator('\0') {
            if visible(rel)
                && (prefix.is_empty()
                    || rel == prefix
                    || rel.strip_prefix(prefix).is_some_and(|s| s.starts_with('/')))
            {
                paths.push(rel.to_owned());
                if paths.len() > MAX_PATHS {
                    return Err("Too many paths. Narrow the prefix.".into());
                }
            }
        }
    } else {
        let mut left = MAX_PATHS;
        if folder.is_file() {
            paths.push(prefix.to_owned())
        } else {
            walk(root, &folder, &mut paths, &mut left, 0, cancel)?
        }
    }
    paths.sort_unstable();
    paths.dedup();
    Ok(paths)
}

// Cursor binds only the ordered names, root and search parameters. Matches carry
// their own whole-file revision. No cursor authorizes a future page.
fn page(
    root: &Path,
    args: &Value,
    search: bool,
    cancel: &AtomicBool,
    authorize: impl Fn(&Path) -> Result<(), String>,
) -> Result<Value, String> {
    let obj = args.as_object().ok_or("Expected a discovery request.")?;
    if obj.keys().any(|key| {
        !matches!(key.as_str(), "prefix" | "cursor" | "limit") && !(search && key == "query")
    }) {
        return Err("Unexpected discovery option.".into());
    }
    let prefix = match args.get("prefix") {
        None => String::new(),
        Some(value) => value
            .as_str()
            .ok_or("Invalid project prefix.")?
            .replace('\\', "/"),
    };
    if prefix.starts_with('/') || prefix.len() > 1024 {
        return Err("Use a relative project prefix.".into());
    }
    let prefix = prefix.trim_end_matches('/');
    let limit = match args.get("limit") {
        None => MAX_PAGE,
        Some(v) => v
            .as_u64()
            .filter(|n| (1..=MAX_PAGE as u64).contains(n))
            .ok_or("Choose a limit from 1 to 100.")? as usize,
    };
    let query = if search {
        Some(
            args["query"]
                .as_str()
                .filter(|q| {
                    !q.trim().is_empty() && q.len() <= 256 && !q.chars().any(char::is_control)
                })
                .ok_or("Supply a single literal search string up to 256 bytes.")?,
        )
    } else {
        None
    };
    check(cancel)?;
    authorize(root)?;
    let paths = inventory(root, prefix, cancel)?;
    let snapshot =
        sha256_hex(&serde_json::to_vec(&(display_path(root), prefix, query, &paths)).unwrap());
    let start = match args.get("cursor") {
        None => 0,
        Some(v) => v
            .as_str()
            .and_then(|c| c.split_once(':'))
            .filter(|(s, _)| *s == snapshot)
            .and_then(|(_, n)| n.parse::<usize>().ok())
            .filter(|&n| n < paths.len())
            .ok_or("Project paths or request changed. Restart discovery without a cursor.")?,
    };
    let mut rows = Vec::new();
    let mut used = 0;
    let mut bytes = 0;
    let mut skipped = 0;
    let mut next = start;
    for rel in paths.iter().skip(start).take(256) {
        check(cancel)?;
        if rows.len() == limit {
            break;
        }
        let Ok(path) = validate_path(root, rel) else {
            skipped += 1;
            next += 1;
            continue;
        };
        if !path.is_file() || crate::scope::is_protected_path(&path) {
            skipped += 1;
            next += 1;
            continue;
        }
        let mut parents = Vec::new();
        let mut at = root.to_path_buf();
        for part in path
            .parent()
            .ok_or("Invalid file path.")?
            .strip_prefix(root)
            .map_err(|_| "File left the project.")?
            .components()
        {
            at.push(part);
            parents.push(hold_project_directory(&at)?);
        }
        authorize(&path)?;
        check(cancel)?;
        let size = fs::metadata(&path)
            .map_err(|_| "File changed. Restart discovery.")?
            .len();
        let row = if let Some(needle) = query {
            if size > MAX_PROJECT_TEXT_BYTES as u64 {
                skipped += 1;
                next += 1;
                continue;
            }
            if bytes + size > MAX_SCAN_BYTES {
                break;
            }
            let Ok(file) = open_unredirected(&path)
                .and_then(|handle| {
                    read_sized_bytes(
                        handle,
                        MAX_PROJECT_TEXT_BYTES.min((MAX_SCAN_BYTES - bytes) as usize),
                    )
                })
                .and_then(|data| {
                    bytes += data.len() as u64;
                    decode_text_file(data, &path)
                })
            else {
                skipped += 1;
                next += 1;
                continue;
            };
            let mut lines = file
                .content
                .lines()
                .enumerate()
                .filter_map(|(i, line)| line.contains(needle).then_some(i + 1));
            let hits = lines.by_ref().take(16).collect::<Vec<_>>();
            if hits.is_empty() {
                next += 1;
                continue;
            }
            json!({"rel_path":rel,"size":file.size,"sha256":file.sha256,"lines":hits,"more_lines":lines.next().is_some()})
        } else {
            json!({"rel_path":rel,"size":size})
        };
        let cost = row.to_string().len() + 1;
        if used + cost > MAX_PAGE_BYTES {
            if rows.is_empty() {
                return Err("One path exceeds the response budget.".into());
            }
            break;
        }
        rows.push(row);
        used += cost;
        next += 1;
    }
    check(cancel)?;
    authorize(root)?;
    let more = next < paths.len();
    let mut result = json!({"files":rows,"truncated":more,"next_cursor":more.then(||format!("{snapshot}:{next}")),
        "examined":next-start,"skipped":skipped,"last_page":!more,"membership_sha256":snapshot});
    if search {
        result["bytes_scanned"] = json!(bytes)
    }
    if more {
        result["note"] = json!(
            "Continue with next_cursor as cursor and the same prefix and query, even for an empty page."
        );
    }
    if skipped > 0 {
        result["coverage"] =
            json!("Some entries could not be read. Do not claim an exhaustive result.");
    }
    Ok(result)
}

pub(crate) fn discover(
    state: &Mutex<BrokerState>,
    expected: &str,
    workflow: bool,
    args: &Value,
    search: bool,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let (root, _hold) = workflow_root(&state.lock().unwrap(), expected, workflow)?;
    let result = page(&root, args, search, cancel, |path| {
        crate::scope::verify_attachment_scope(path, Some(expected))
    })?;
    // Do not hold the global broker mutex across disk I/O. Recheck before delivery.
    workflow_root(&state.lock().unwrap(), expected, workflow)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{fs, sync::atomic::AtomicBool};

    struct Fixture(std::path::PathBuf);
    impl Fixture {
        fn new() -> Self {
            static SEQUENCE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
            let dir = std::env::temp_dir().join(format!(
                "paige-discovery-{}-{:?}-{}",
                std::process::id(),
                std::thread::current().id(),
                SEQUENCE.fetch_add(1,Ordering::Relaxed)
            ));
            fs::create_dir(&dir).unwrap();
            Self(dir.canonicalize().unwrap())
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[test]
    fn sparse_matches_and_incomplete_files_are_honest() {
        let _scope = crate::secrets::scope_test_config_dir("sparse_search");
        let p = Fixture::new();
        let cancel = AtomicBool::new(false);
        for n in 0..257 {
            fs::write(p.0.join(format!("{n:04}.txt")), "none").unwrap();
        }
        fs::write(p.0.join("binary.bin"), b"\0needle").unwrap();
        fs::write(
            p.0.join("large.txt"),
            vec![b'a'; MAX_PROJECT_TEXT_BYTES + 1],
        )
        .unwrap();
        fs::write(p.0.join("tail.txt"), "needle\n".repeat(20)).unwrap();
        let a = page(&p.0, &json!({"query":"needle"}), true, &cancel, |_| Ok(())).unwrap();
        assert!(a["files"] == json!([]) && a["truncated"] == true);
        let b = page(
            &p.0,
            &json!({"query":"needle","cursor":a["next_cursor"]}),
            true,
            &cancel,
            |_| Ok(()),
        )
        .unwrap();
        assert_eq!(b["skipped"], 2);
        assert_eq!(b["files"][0]["rel_path"], "tail.txt");
        assert_eq!(b["files"][0]["lines"].as_array().unwrap().len(), 16);
        assert!(b["files"][0]["more_lines"] == true && b["last_page"] == true);
        fs::write(p.0.join(".gitignore"), "tail.txt").unwrap();
        assert!(
            page(
                &p.0,
                &json!({"prefix":"tail.txt","query":"needle"}),
                true,
                &cancel,
                |_| Ok(())
            )
            .is_err()
        );
    }

    #[test]
    fn search_real_git_and_validate_recovery() {
        let _scope = crate::secrets::scope_test_config_dir("git_search");
        let project = Fixture::new();
        let root = &project.0;
        assert!(
            std::process::Command::new("git")
                .current_dir(root)
                .args(["init", "-q"])
                .status()
                .unwrap()
                .success()
        );
        fs::create_dir(root.join("src")).unwrap();
        fs::write(root.join(".gitignore"), "private.rs\n").unwrap();
        for file in [
            "private.rs",
            ".env",
            "src/token.key",
            "src/a.rs",
            "src/b.rs",
        ] {
            fs::write(root.join(file), "Header\r\nπ[a] private text\r\n").unwrap();
        }
        let cancel = AtomicBool::new(false);
        let mut ask = json!({"query":"π[a]","limit":1});
        let run = |args: &Value| page(root, args, true, &cancel, |_| Ok(()));
        let first = run(&ask).unwrap();
        assert_eq!(first["files"][0]["rel_path"], "src/a.rs");
        assert_eq!(first["files"][0]["lines"], json!([2]));
        assert!(!first.to_string().contains("private text"));
        assert_eq!(
            first["files"][0]["sha256"],
            read_file_at(root, "src/a.rs").unwrap().sha256
        );
        ask["cursor"] = first["next_cursor"].clone();
        let last = run(&ask).unwrap();
        assert_eq!(last["files"][0]["rel_path"], "src/b.rs");
        assert!(last["next_cursor"].is_null());
        assert!(run(&json!({"prefix":"src/","query":"π[a]","cursor":ask["cursor"]})).is_err());
        assert!(run(&json!({"query":"other","cursor":ask["cursor"]})).is_err());
        fs::write(root.join("new.rs"), "new").unwrap();
        assert!(run(&ask).is_err());
        assert_eq!(
            run(&json!({"prefix":"src/","query":"π[a]"})).unwrap()["files"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        assert_eq!(
            run(&json!({"prefix":"private.rs","query":"π[a]"})).unwrap()["files"],
            json!([])
        );
    }

    #[test]
    fn reject_invalid_scope_and_do_not_return_partial_results_after_cancel() {
        let _scope = crate::secrets::scope_test_config_dir("search_cancel");
        let p = Fixture::new();
        fs::write(p.0.join("src.rs"), "hello").unwrap();
        let cancel = AtomicBool::new(false);
        for path in [
            "../",
            r"C:\secrets",
            "//host/share",
            ".git",
            "node_modules",
            "x:secret",
            "target",
            "./",
        ] {
            assert!(
                page(&p.0, &json!({"prefix":path}), false, &cancel, |_| Ok(())).is_err(),
                "{path}"
            );
        }
        for args in [
            json!({}),
            json!({"query":""}),
            json!({"query":"a","limit":0}),
            json!({"query":"a","cursor":"bad"}),
            json!({"query":"a","root":"elsewhere"}),
        ] {
            assert!(page(&p.0, &args, true, &cancel, |_| Ok(())).is_err());
        }
        let req = json!({"query":"hello"});
        assert!(
            page(&p.0, &req, true, &cancel, |path| if path == p.0 {
                Ok(())
            } else {
                Err("revoked".into())
            })
            .is_err()
        );
        let cancelled = page(&p.0, &req, true, &cancel, |path| {
            if path != p.0 {
                cancel.store(true, Ordering::Release);
            }
            Ok(())
        });
        assert_eq!(cancelled.unwrap_err(), "cancelled");
    }

    #[test]
    fn scope_registry_roundtrip_and_revocation() {
        // Isolate the process-global registry from every other test.
        if std::env::var_os("PAIGE_DISCOVERY_FIXTURE").is_none() {
            let result = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "broker::discovery::tests::scope_registry_roundtrip_and_revocation",
                ])
                .env("PAIGE_DISCOVERY_FIXTURE", "yes")
                .output()
                .unwrap();
            let stdout = String::from_utf8_lossy(&result.stdout);
            assert!(
                result.status.success() && stdout.contains("1 passed"),
                "{stdout}"
            );
            return;
        }
        let _scope = crate::secrets::scope_test_config_dir("scoped_discovery");
        let p = Fixture::new();
        let root = display_path(&p.0);
        let registry = crate::secrets::config_dir().unwrap().join("scope.json");
        let handle = hold_project_directory(&p.0).unwrap();
        let identity = FolderIdentity::read(&handle).unwrap();
        fs::write(p.0.join("changed.rs"), "fn target() {}\n").unwrap();
        let grant = json!({"id":"fixture","root":root,"identity":identity,"entity_id":"fixture",
            "entity_name":"Fixture","read":true,"write":false,"granted_at":1,"confirmed_via":"test"});
        let set = |grants: Value| {
            fs::write(
                &registry,
                json!({"version":1,"mode":"selected","next_id":2,"grants":grants}).to_string(),
            )
            .unwrap();
            crate::scope::init();
        };
        set(json!([grant]));
        let mut state = BrokerState::new();
        state.grant = Some(Grant {
            root: p.0.clone(),
            _directory: Some(handle),
            remembered: None,
            read: true,
            write: false,
        });
        let lock = Mutex::new(state);
        let run = |path: &str, flow| {
            discover(
                &lock,
                path,
                flow,
                &json!({"query":"target"}),
                true,
                &AtomicBool::new(false),
            )
        };
        assert_eq!(run(&root, false).unwrap()["files"][0]["lines"], json!([1]));
        let inspect = |name:&str,args:Value| crate::ask::source_lookup(
            &lock,&root,name,&args,None,&AtomicBool::new(false));
        let list=inspect("list_files",json!({})).unwrap();
        assert_eq!(list["files"][0]["rel_path"],"changed.rs");
        let hit=inspect("search_files",json!({"query":"target"})).unwrap();
        let file=&hit["files"][0];
        let read=inspect("read_file",json!({"path":file["rel_path"],"expected_sha256":file["sha256"]})).unwrap();
        assert_eq!(read["content"],"fn target() {}\n");
        assert_eq!(read["complete"],true);
        fs::write(p.0.join("package-lock.json"),include_bytes!("../../../package-lock.json")).unwrap();
        let inventory=inspect("read_file",json!({"path":"package-lock.json"})).unwrap();
        assert_eq!(inventory["complete"],false);
        let evidence = &inventory["dependency_review"];
        assert!(evidence["entries"].as_u64().unwrap() > 0);
        assert_eq!(evidence["advisory_lookup"],false);
        println!("Project lock {} {}", inventory["sha256"], evidence);
        assert!(inspect("read_file",json!({"path":"package-lock.json","expected_sha256":"stale"})).is_err());
        assert!(inspect("write_file",json!({"path":"changed.rs"})).is_err());
        fs::write(p.0.join("changed.rs"),"fn updated() {}\n").unwrap();
        assert!(inspect("read_file",json!({"path":"changed.rs","expected_sha256":file["sha256"]})).is_err());
        fs::write(p.0.join("long.rs"),"a".repeat(70_000)).unwrap();
        let window=inspect("read_file",json!({"path":"long.rs"})).unwrap();
        assert_eq!(window["complete"],false);
        assert_eq!(window["total_bytes"],70_000);
        let resumed=inspect("read_file",json!({"path":"long.rs","offset_bytes":window["next_offset_bytes"],
            "expected_sha256":window["sha256"]})).unwrap();
        assert_eq!(resumed["offset_bytes"],window["delivered_bytes"]);
        let mut cursor = None;
        assert!(observe_window(&mut cursor,&root,&read));
        assert!(!observe_window(&mut cursor,&root,&window));
        let mut page = resumed;
        for _ in 0..100 {
            let mut restored = serde_json::from_value(serde_json::to_value(&cursor).unwrap()).unwrap();
            assert!(!observe_window(&mut restored,"other project",&page));
            if page["complete"] == true {
                assert!(!observe_window(&mut None,&root,&page));
                let mut suffix=page.clone();
                record_coverage(&mut None,&root,&mut suffix);
                assert_eq!(suffix["complete"],false);
                assert_eq!(suffix["next_offset_bytes"],0);
                record_coverage(&mut restored,&root,&mut page);
                assert_eq!(page["complete"],true);
                assert!(!observe_window(&mut restored,&root,&page));
                cursor = restored;
                break;
            }
            assert!(!observe_window(&mut restored,&root,&page));
            cursor = restored;
            page=inspect("read_file",json!({"path":"long.rs","offset_bytes":page["next_offset_bytes"],
                "expected_sha256":window["sha256"]})).unwrap();
        }
        assert!(cursor.is_none());
        fs::hard_link(p.0.join("long.rs"),p.0.join("alias.rs")).unwrap();
        assert!(inspect("read_file",json!({"path":"alias.rs"})).is_err());
        fs::remove_file(p.0.join("alias.rs")).unwrap();
        assert!(run("another project", false).is_err());
        assert!(run(&root, true).is_err());
        let other_project=Fixture::new();
        let git=|args:&[&str]| {
            let output=std::process::Command::new("git").current_dir(&root)
                .args(["-c","user.name=Fixture","-c","user.email=fixture@example.invalid",
                    "-c","commit.gpgSign=false","-c","core.hooksPath=NUL"])
                .args(args).output().unwrap();
            assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
        };
        git(&["init","-q","-b","fixture"]);
        git(&["add","changed.rs"]);
        git(&["commit","-q","-m","local fixture"]);
        git(&["worktree","add","-q","-b","other-client",&display_path(&other_project.0)]);
        let state=crate::project::inspection_fixture(&root);
        let worktrees=|stop| crate::project::scoped_worktrees(&state,&root,&AtomicBool::new(stop));
        let rows=worktrees(false).unwrap();
        assert_eq!(rows.len(),1);
        assert_eq!((&rows[0].path[..],&rows[0].branch[..],rows[0].is_current),(".","fixture",true));
        assert_eq!(rows[0].head.len(),40);
        assert!(worktrees(true).is_err());
        let old=rows[0].head.clone();
        fs::write(p.0.join("changed.rs"),"fn target2() {}\n").unwrap();
        assert_eq!(crate::project::git_status(&state,&root).unwrap().iter().filter(|v|v.path=="changed.rs").count(),1);
        let delta=crate::project::git_diff(&state,&root,false).unwrap();
        assert!(delta.iter().any(|d|d.patch.contains("+fn target2")));
        assert_eq!(crate::project::git_log(&state,&root,1).unwrap()[0].hash,old);
        let child = p.0.join("client");
        fs::create_dir(&child).unwrap();
        fs::write(child.join("private.rs"), "target").unwrap();
        let other_handle = hold_project_directory(&child).unwrap();
        let mut other = grant.clone();
        other["id"] = json!("another");
        other["entity_id"] = json!("other_company");
        other["root"] = json!(display_path(&child));
        other["identity"] = json!(FolderIdentity::read(&other_handle).unwrap());
        set(json!([grant, other]));
        assert!(inspect("read_file",json!({"path":"client/private.rs"})).is_err());
        assert!(
            run(&root, false)
                .unwrap_err()
                .contains("another project or company")
        );
        set(json!([]));
        assert!(worktrees(false).is_err());
        assert!(inspect("read_file",json!({"path":"changed.rs"})).is_err());
        assert!(run(&root, false).is_err());
    }

    #[test]
    fn requested_folder_is_scoped_before_the_global_listing_cap() {
        let _scope = crate::secrets::scope_test_config_dir("discovery");
        let project = Fixture::new();
        for dir in ["aaa", "zzz"] {
            fs::create_dir(project.0.join(dir)).unwrap();
            for n in 0..1001 {
                fs::write(project.0.join(format!("{dir}/{n:04}.rs")), "source").unwrap();
            }
        }
        for dir in ["aaa", "zzz"] {
            let mut request = json!({"prefix":format!("{dir}/")});
            let mut seen = HashSet::new();
            loop {
                let result = page(&project.0, &request, false, &AtomicBool::new(false), |_| {
                    Ok(())
                })
                .unwrap();
                for file in result["files"].as_array().unwrap() {
                    let path = file["rel_path"].as_str().unwrap();
                    assert!(path.starts_with(dir) && seen.insert(path.to_string()));
                }
                if result["next_cursor"].is_null() {
                    break;
                }
                request["cursor"] = result["next_cursor"].clone();
            }
            assert_eq!(seen.len(), 1001);
        }
    }
}
