// QA only. Refuse startup before store initialization. This checks the launch
// contract, not host isolation. The Windows write-denial gate remains required.
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
};

fn unique(p: &Path, prefix: &str) -> bool {
    p.file_name()
        .and_then(|s| s.to_str())
        .and_then(|s| s.strip_prefix(prefix))
        .is_some_and(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_alphanumeric()))
}

fn folder(p: &Path) -> Option<PathBuf> {
    if !p.is_absolute() || !fs::symlink_metadata(p).ok()?.is_dir() {
        return None;
    }
    p.canonicalize().ok()
}

fn marked(dir: &Path, expected: &[u8]) -> Option<()> {
    let p = dir.join(".fixture");
    let m = fs::symlink_metadata(&p).ok()?;
    if !m.is_file() || m.len() != expected.len() as u64 {
        return None;
    }
    (fs::read(&p).ok()? == expected).then_some(())
}

fn paths(get: impl Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    let path = |k: &str| folder(Path::new(&get(k)?));
    if get("PAIGE_OFFLINE_FIXTURE").is_some() || get("PAIGE_TEST_GATEWAY")?.to_str()? != "1" {
        return None;
    }
    let base = path("APPDATA")?;
    let profile = base.parent()?;
    let container = profile.parent()?;
    if !profile.ends_with("profile") || !unique(container, "ask-founder-reopen-") {
        return None;
    }
    marked(profile, b"ask-founder-v1")?;
    for (key, leaf) in [
        ("APPDATA", "roaming"),
        ("LOCALAPPDATA", "local"),
        ("USERPROFILE", "user"),
        ("HOME", "user"),
        ("TEMP", "temp"),
        ("TMP", "temp"),
    ] {
        if path(key)? != profile.join(leaf) {
            return None;
        }
    }
    let view = path("WEBVIEW2_USER_DATA_FOLDER")?;
    let settings = path("PAIGE_TEST_CONFIG_DIR")?;
    match get("PAIGE_TEST_REMEMBER_FIXTURE") {
        None => {
            if view != profile.join("webview") || settings != profile.join("settings") {
                return None;
            }
        }
        Some(value) if value == "1" => {
            if view.parent()? != profile || !unique(&view, "continuation-view-") {
                return None;
            }
            let project = settings.parent()?;
            if !settings.ends_with("settings")
                || !unique(project, "continuation-")
                || !project.parent()?.ends_with("paige-desktop-lab")
            {
                return None;
            }
            marked(project, container.file_name()?.to_str()?.as_bytes())?;
        }
        _ => return None,
    }
    Some(settings)
}

pub(crate) fn settings() -> Option<PathBuf> {
    paths(|key| std::env::var_os(key))
}
