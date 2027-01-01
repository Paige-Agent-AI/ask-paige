// PAIGE Desktop - owner-side credential protection (Increment 1E).
//
// Owner-connected gateway keys are stored OUTSIDE the repository, in the
// per-user app config directory, encrypted at rest with Windows DPAPI
// (CryptProtectData / CryptUnprotectData) bound to the owner's account.
// Keys never enter the WebView, the repository, or any committed artifact.

use std::path::PathBuf;

// --- Windows DPAPI (crypt32) ---
#[cfg(not(test))]
#[link(name = "crypt32")]
unsafe extern "system" {
    fn CryptProtectData(
        pdata_in: *const DATA_BLOB,
        sz_data_desc: *const u16,
        p_optional_entropy: *const std::ffi::c_void,
        pv_reserved: *const std::ffi::c_void,
        pprompt_struct: *const std::ffi::c_void,
        dw_flags: u32,
        pdata_out: *mut DATA_BLOB,
    ) -> i32;
    fn CryptUnprotectData(
        pdata_in: *const DATA_BLOB,
        ppsz_data_desc: *mut *const u16,
        p_optional_entropy: *const std::ffi::c_void,
        pv_reserved: *const std::ffi::c_void,
        pprompt_struct: *const std::ffi::c_void,
        dw_flags: u32,
        pdata_out: *mut DATA_BLOB,
    ) -> i32;
    fn LocalFree(h: *const std::ffi::c_void) -> *const std::ffi::c_void;
}

#[cfg(not(test))]
#[repr(C)]
struct DATA_BLOB {
    cb_size: u32,
    pb_data: *mut u8,
}

#[cfg(not(test))]
const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

#[cfg(not(test))]
pub fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    unsafe {
        let in_blob = DATA_BLOB {
            cb_size: plain.len() as u32,
            pb_data: plain.as_ptr() as *mut u8,
        };
        let mut out_blob = DATA_BLOB { cb_size: 0, pb_data: std::ptr::null_mut() };
        let ok = CryptProtectData(
            &in_blob,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        );
        if ok == 0 {
            return Err("CryptProtectData failed".to_string());
        }
        let out = std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_size as usize).to_vec();
        LocalFree(out_blob.pb_data as *const std::ffi::c_void);
        Ok(out)
    }
}

#[cfg(not(test))]
pub fn dpapi_unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> {
    unsafe {
        let in_blob = DATA_BLOB {
            cb_size: cipher.len() as u32,
            pb_data: cipher.as_ptr() as *mut u8,
        };
        let mut out_blob = DATA_BLOB { cb_size: 0, pb_data: std::ptr::null_mut() };
        let ok = CryptUnprotectData(
            &in_blob,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        );
        if ok == 0 {
            return Err("CryptUnprotectData failed (wrong machine/account?)".to_string());
        }
        let out = std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_size as usize).to_vec();
        LocalFree(out_blob.pb_data as *const std::ffi::c_void);
        Ok(out)
    }
}

// Synthetic unit-test handles only. Actual DPAPI round trips are qualified
// in a separate native fixture process. No Windows credential API in this shim.
#[cfg(test)]
type FixtureBlobs = Vec<([u8; 32], Vec<u8>)>;

#[cfg(test)]
pub fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    let _ = config_dir()?;
    let mut handle = [0; 32];
    crate::broker::os_random_bytes(&mut handle)?;
    TEST_BLOBS.with(|slot| {
        if let Some(blobs) = slot.borrow_mut().as_mut() {
            blobs.push((handle, plain.to_vec()));
        }
    });
    Ok(handle.to_vec())
}

#[cfg(test)]
pub fn dpapi_unprotect(handle: &[u8]) -> Result<Vec<u8>, String> {
    TEST_BLOBS.with(|slot| {
        slot.borrow().as_ref()
            .and_then(|blobs| blobs.iter().find(|(id, _)| id == handle))
            .map(|(_, payload)| payload.clone())
            .ok_or_else(|| "SEIR: unknown fixture handle".to_string())
    })
}

// SEIR. Unit tests never resolve the live profile, read ambient config
// overrides or change process-global variables. Native fixtures are separate.
#[cfg(test)]
thread_local! {
    static TEST_DIR: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
    static TEST_BLOBS: std::cell::RefCell<Option<FixtureBlobs>> = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
#[must_use]
pub(crate) struct IsolationGrant(std::marker::PhantomData<std::rc::Rc<()>>);

#[cfg(test)]
impl IsolationGrant {
    pub(crate) fn allow_test_unprotect(&self) {
        TEST_BLOBS.with(|slot| *slot.borrow_mut() = Some(Vec::new()));
    }
}

#[cfg(test)]
impl Drop for IsolationGrant {
    fn drop(&mut self) {
        TEST_BLOBS.with(|slot| slot.borrow_mut().take());
        TEST_DIR.with(|slot| slot.borrow_mut().take());
    }
}

#[cfg(test)]
pub(crate) fn scope_test_config_dir(tag: &str) -> IsolationGrant {
    assert!(!tag.is_empty() && tag.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'));
    TEST_DIR.with(|slot| {
        assert!(slot.borrow().is_none(), "nested test config scope");
        let mut nonce = [0u8; 16];
        crate::broker::os_random_bytes(&mut nonce).unwrap();
        let dir = std::env::temp_dir().join(format!("paige-scope-{tag}-{}", hex::encode(nonce)));
        std::fs::create_dir(&dir).expect("create new isolated test directory");
        *slot.borrow_mut() = Some(dir);
    });
    IsolationGrant(std::marker::PhantomData)
}

#[cfg(test)]
pub fn config_dir() -> Result<PathBuf, String> {
    TEST_DIR.with(|slot| Ok(slot.borrow().clone().expect("SEIR: unscoped config access in test build")))
}

#[cfg(all(not(test), feature = "insecure-test-bypass"))]
pub fn config_dir() -> Result<PathBuf, String> {
    crate::qa_profile::settings().ok_or_else(|| "An isolated QA profile is required.".to_owned())
}

#[cfg(all(not(test), not(feature = "insecure-test-bypass")))]
fn config_dir_path() -> Result<PathBuf, String> {
    let dir = match std::env::var("PAIGE_TEST_CONFIG_DIR") {
        Ok(p) if !p.is_empty() => PathBuf::from(p),
        _ => {
            let base = std::env::var("APPDATA")
                .map(PathBuf::from)
                .map_err(|_| "APPDATA is not set".to_string())?;
            base.join("paige-desktop")
        }
    };
    Ok(dir)
}

#[cfg(all(not(test), not(feature = "insecure-test-bypass")))]
pub fn config_dir() -> Result<PathBuf, String> {
    let dir = config_dir_path()?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create config dir: {e}"))?;
    Ok(dir)
}

/// Daily sovereign availability window (owner-configured; the node
/// itself is also stopped by schedule server-side - this mirrors that
/// truth in the UI and is preserved across config rewrites).
#[derive(Clone, Copy, Debug, serde::Serialize, serde::Deserialize, PartialEq)]
pub struct SovereignWindow {
    pub enabled: bool,
    pub start_hour: u8,
    pub end_hour: u8,
}

/// One exercised tool-call qualification for a served model id (see
/// GatewayConfig::sovereign_tools_probed). `fixture` names the exact two-step chained
/// file task that passed, so provenance can be audited to a run, not just a flag.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct SovereignProbe {
    pub id: String,
    pub at_ms: u64,
    pub fixture: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct GatewayConfig {
    // RC23-P1 (default OFF; owner enables per operator decision). Exposes the git_push tool
    // on BUILD surfaces ONLY; the push handler independently refuses every non-paige/** ref.
    #[serde(default)]
    pub paige_push_enabled: bool,

/// Owner-configured sovereign inference endpoint (OpenAI-compatible base
/// URL, runtime-configured, never hardcoded). http is permitted only for
/// loopback (the SSM tunnel case); https anywhere.
#[serde(default, skip_serializing_if = "Option::is_none", alias = "sovereign_endpoint")]
    pub sovereign_base_url: Option<String>,
/// DPAPI-protected sovereign API key (base64 of ciphertext). Keyless
/// endpoints are legal (None).
#[serde(default, skip_serializing_if = "Option::is_none")]
pub sovereign_key_protected: Option<String>,
    /// Separated-reasoning VERIFIED live at the last sovereign connect
    /// (non-empty reasoning_content on a probe). Controls catalog
    /// advertisement: levels are only offered when this is true.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sovereign_reasoning_verified: bool,
    /// Daily availability window shown honestly in Connections (lost in the
    /// 2026-12-25 config incident; rebuilt to the recorded live shape
    /// {enabled:true, start_hour:10, end_hour:22}).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sovereign_window: Option<SovereignWindow>,
    /// Google OAuth NATIVE app client id (public identifier - NOT a
    /// secret; owner-created per the in-app instructions). Required for
    /// Gmail/Drive connections; tokens themselves are DPAPI-sealed
    /// inside the MCP grant stores, never here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub google_client_id: Option<String>,
    /// PAIGE Auto may route to OpenCode Go (external cloud). OFF by
    /// default per intelligence-sovereignty policy; the owner enables it
    /// explicitly in Models & Connections. Manual pin works regardless.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub opencode_go_in_auto: bool,
/// Which of her own models are qualified for tool use and engineering work. Empty entries
/// fall back to the first roster model. Qualification is an owner statement about a served
/// artifact, verified by the runs recorded in Evals - it is not inferred from protocol.
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub sovereign_tool_models: Vec<String>,
/// Models whose tool-calling was ACTUALLY EXERCISED live through the two-step chained
/// probe fixture at sovereign connect (plan Phase A2). Strongest provenance: gates
/// BUILD advertisement once present; the owner-declared list alone is weaker (plan A1).
/// (Owner direction 2026-12-29: one authoritative capability system, never invent provenance.)
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub sovereign_tools_probed: Vec<SovereignProbe>,
/// Routes the Owner has explicitly revoked work trust from. Revocation outranks
/// connect-derived trust (Owner directive 2026-12-29: "Make revocation authoritative").
/// An empty entry for a route keeps the 2026-12-28 rule: connecting a provider IS the
/// authorization, until the owner revokes it here.
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub route_revocations: Vec<String>,
/// Provisional third-party intelligence entitlement (combined60). PAIGE Accounts is the
/// authoritative source; until that reconciliation lands the desktop fails closed on a fresh
/// install with no owner-connected external provider, so a commercial customer exposes no
/// third-party model selection without an issued entitlement.
#[serde(default, skip_serializing_if = "std::ops::Not::not")]
pub third_party_intelligence_enabled: bool,
/// The chat models that count as PAIGE's own intelligence, in preference order. The first
/// entry is also the one qualified for engineering work. Configurable so a newly trained
/// Qwen becomes available to Auto without rebuilding the app.
#[serde(default = "default_sovereign_models")]
pub sovereign_models: Vec<String>,

/// Owner assertion that a route whose catalog publishes no capability metadata (OpenCode
/// Go) may carry tools, reasoning levels and Build work for an explicitly pinned model.
/// Empty by default; changing it needs the native Windows confirmation; it never adds the
/// route to automatic selection, so it is honored only when the owner pins the model.
/// (Owner direction 2026-12-28.)
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub project_tool_routes: Vec<String>,
/// Owner-selected separated-reasoning level for models that VERIFIED the
/// capability: None = auto (engine default), or off/minimal/low/medium/high.
#[serde(default, skip_serializing_if = "Option::is_none")]
pub reasoning_level: Option<String>,
    /// Owner-authorized connector WRITE tools available on the PAIGE Sovereign
    /// route (Owner option A, 2026-12-28): exact "route::tool" names only,
    /// default-deny otherwise, persisted here and revocable by the owner. Seeded
    /// with precisely the two entries the Owner approved. Listing a tool here
    /// never skips Build mode, the native confirmation or the route.scope
    /// receipt - it only stops the tool being hidden from her outright.
    #[serde(default = "default_provider_write_allowlist")]
    pub provider_write_allowlist: Vec<String>,
    /// DPAPI-protected OpenRouter API key (base64 of ciphertext). None if not connected.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub openrouter_key_protected: Option<String>,
    /// DPAPI-protected GitHub personal access token (base64 of ciphertext).
    /// Used only by the bundled GitHub MCP server; never logged or shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub github_pat_protected: Option<String>,
    /// DPAPI-protected OpenCode Go API key (base64 ciphertext). None if
    /// not connected. Provider key from the owner's OpenCode console.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opencode_go_key_protected: Option<String>,
    /// "auto" by default; a manual model pin (gateway-prefixed id) if the owner set one.
    #[serde(default = "default_selection")]
    pub selection: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manual_pin: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub saved_explicitly: bool,
}

fn default_sovereign_models() -> Vec<String> {
    crate::gateway::SOVEREIGN_CHAT.iter().map(|id| id.to_string()).collect()
}

fn default_provider_write_allowlist() -> Vec<String> {
    vec!["github::create_pull_request".to_string(), "github::issue_write".to_string()]
}

fn default_selection() -> String {
    "auto".to_string()
}

impl Default for GatewayConfig {
    fn default() -> Self {
        Self {
        paige_push_enabled: false,
sovereign_base_url: None,
sovereign_key_protected: None,
            sovereign_reasoning_verified: false,
            sovereign_window: Some(SovereignWindow { enabled: true, start_hour: 10, end_hour: 22 }),
            google_client_id: None,
            opencode_go_in_auto: false,
            project_tool_routes: Vec::new(),
            sovereign_models: default_sovereign_models(),
            sovereign_tool_models: vec![crate::gateway::SOVEREIGN_CHAT[0].to_string()],
            sovereign_tools_probed: Vec::new(),
            route_revocations: Vec::new(),
            third_party_intelligence_enabled: false,
reasoning_level: None,
            provider_write_allowlist: default_provider_write_allowlist(),
            openrouter_key_protected: None,
            github_pat_protected: None,
            opencode_go_key_protected: None,
            selection: default_selection(),
            manual_pin: None,
            saved_explicitly: false,
        }
    }
}

// Serialize legacy backup refresh and primary/backup saves within this app process.
static GATEWAY_FILES: std::sync::Mutex<()> = std::sync::Mutex::new(());

impl GatewayConfig {
    pub(crate) fn path() -> Result<PathBuf, String> {
        Ok(config_dir()?.join("gateways.json"))
    }

    /// Read only the current primary file for overlapping picker probes.
    /// A missing or partial save must not restore an older credential from backup.
    pub(crate) fn read_picker_snapshot() -> GatewayConfig {
        #[cfg(all(not(test), not(feature = "insecure-test-bypass")))]
        let dir = config_dir_path();
        #[cfg(any(test, feature = "insecure-test-bypass"))]
        let dir = config_dir();
        dir.ok()
            .and_then(|dir| std::fs::read(dir.join("gateways.json")).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn load() -> GatewayConfig {
        match Self::path() {
            Ok(p) => Self::backup_and_recover(&p),
            Err(_) => GatewayConfig::default(),
        }
    }

    /// Config view for capability DECISION functions (parity plan E3). Production always
    /// reads the stored config. In a test build, only a scoped directory is read; an
    /// unscoped probe returns the seeded default - the same values the pre-registry consts
    /// encoded - so registry callers stay usable on pure paths without the SEIR guard ever
    /// being bypassed and without unit tests touching the owner's live store.
    pub fn for_decisions() -> GatewayConfig {
        #[cfg(test)]
        {
            let dir = TEST_DIR.with(|slot| slot.borrow().clone());
            let Some(dir) = dir else { return GatewayConfig::default(); };
            return Self::backup_and_recover(&dir.join("gateways.json"));
        }
        #[cfg(not(test))]
        {
            Self::load()
        }
    }

    /// Incident guard (2026-12-25: a mis-scoped unit test clobbered the live
    /// config): every successful read snapshots a MEANINGFUL config to
    /// gateways.json.bak (at most once per minute), and a defaulted/corrupt
    /// primary is reloaded FROM the backup instead of silently becoming
    /// defaults. Best-effort: never blocks startup.
    fn backup_and_recover(p: &std::path::Path) -> GatewayConfig {
        let Ok(_files) = GATEWAY_FILES.lock() else { return GatewayConfig::default(); };
        Self::read_and_refresh_backup(p)
    }

    fn read_and_refresh_backup(p: &std::path::Path) -> GatewayConfig {
        let Ok(text) = std::fs::read_to_string(p) else {
            return GatewayConfig::default();
        };
        let Ok(cfg) = serde_json::from_str::<GatewayConfig>(&text) else {
            return GatewayConfig::default();
        };
        // A deliberate return to Auto or last disconnect can be keyless.
        // Never resurrect a prior pin or credential over that explicit choice.
        // Review M4: a recorded REVOCATION is itself meaningful state - without it here, a
        // config whose only durable content is revocations would be judged "defaulted" and
        // silently restored from an older backup, resurrecting revoked trust.
        let meaningful = cfg.saved_explicitly || cfg.sovereign_base_url.is_some()
            || cfg.openrouter_key_protected.is_some()
            || cfg.github_pat_protected.is_some()
            || cfg.opencode_go_key_protected.is_some()
            || cfg.opencode_go_in_auto
            || cfg.manual_pin.is_some()
            || !cfg.route_revocations.is_empty();
        let bak = format!("{}.bak", p.display());
        if meaningful {
            let stale = std::fs::metadata(&bak)
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.elapsed().ok())
                .map(|d| d.as_secs() > 60)
                .unwrap_or(true);
            if stale { let _ = std::fs::write(&bak, text.as_bytes()); }
            return cfg;
        }
        // Primary looks defaulted/corrupt; trust the backup if it is real.
        if let Ok(backup) = std::fs::read_to_string(&bak) {
            if let Ok(from_bak) = serde_json::from_str::<GatewayConfig>(&backup) {
                let bak_meaningful = from_bak.saved_explicitly || from_bak.sovereign_base_url.is_some()
                    || from_bak.openrouter_key_protected.is_some()
                    || from_bak.github_pat_protected.is_some()
                    || from_bak.opencode_go_key_protected.is_some()
                    || from_bak.opencode_go_in_auto
                    || from_bak.manual_pin.is_some()
                    || !from_bak.route_revocations.is_empty();
                if bak_meaningful {
                    // Revocations are STICKY: union any seen in the primary text back in, so
                    // recovery can never resurrect work trust the owner withdrew. Clearing a
                    // revocation stays an explicit, natively-confirmed action.
                    let mut restored = from_bak;
                    for route in cfg.route_revocations.iter()
                        .chain(restored.route_revocations.iter()).cloned().collect::<std::collections::HashSet<_>>() {
                        if !restored.route_revocations.contains(&route) { restored.route_revocations.push(route); }
                    }
                    return restored;
                }
            }
        }
        cfg
    }


    pub(crate) fn load_for_connection_update() -> Result<Self, String> {
        let path = Self::path()?;
        let _files = GATEWAY_FILES.lock().map_err(|_| "Connection settings are unavailable.")?;
        match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice::<Self>(&bytes)
                .map_err(|_| "Connection settings could not be read safely. Nothing was changed.".to_string()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound
                && matches!(path.with_extension("json.bak").try_exists(), Ok(false)) => Ok(Self::default()),
            Err(_) => Err("Connection settings could not be read safely. Nothing was changed.".into()),
        }
    }

    /// Strict read for permission/control surfaces. Unavailable, unreadable or
    /// corrupt settings return a typed error rather than the defaulting view
    /// used for model decisions, so the UI never mistakes defaults for saved
    /// permissions. A truly absent first-run store (no recovery copy) is valid.
    pub fn load_strict() -> Result<Self, String> {
        let path = Self::path()?;
        let _files = GATEWAY_FILES.lock().map_err(|_| "Connection settings are unavailable.")?;
        Self::read_strict_locked(&path)
    }

    fn read_strict_locked(path: &std::path::Path) -> Result<Self, String> {
        match std::fs::read_to_string(path) {
            Ok(text) => serde_json::from_str::<Self>(&text)
                .map_err(|_| "Connection settings could not be read safely. Nothing was changed.".into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if matches!(path.with_extension("json.bak").try_exists(), Ok(false)) {
                    Ok(Self::default())
                } else {
                    Err("Connection settings could not be read safely. Nothing was changed.".into())
                }
            }
            Err(_) => Err("Connection settings could not be read safely. Nothing was changed.".into()),
        }
    }

    /// Apply the narrow connector-write allowlist change only if the saved
    /// permission list still matches what the owner reviewed before confirming.
    /// The reread and write share the existing file lock and preserve all
    /// unrelated settings.
    pub fn update_provider_writes_if_unchanged(
        reviewed: &[String], cleaned: Vec<String>,
    ) -> Result<Vec<String>, String> {
        let p = Self::path()?;
        let _files = GATEWAY_FILES.lock().map_err(|_| "Connection settings are unavailable.")?;
        let mut saved = Self::read_strict_locked(&p)?;
        if saved.provider_write_allowlist != reviewed {
            return Err("Saved connector permissions changed while confirmation was open. Nothing was changed. Reopen Models & Connections and review them again.".into());
        }
        saved.provider_write_allowlist = cleaned.clone();
        saved.saved_explicitly = true;
        let json = serde_json::to_string_pretty(&saved).map_err(|e| e.to_string())?;
        std::fs::write(&p, &json).map_err(|e| format!("cannot write gateway config: {e}"))?;
        let backup = p.with_extension("json.bak");
        if backup.is_file() {
            std::fs::write(&backup, json).map_err(|_| "The new selection was saved, but the recovery copy could not be updated. Check disk access and retry.".to_string())?;
        }
        Ok(cleaned)
    }

    pub fn save(&self) -> Result<(), String> {
        let p = Self::path()?;
        let _files = GATEWAY_FILES.lock().map_err(|_| "Connection settings are unavailable.")?;
        let mut saved = self.clone();
        saved.saved_explicitly = true;
        let json = serde_json::to_string_pretty(&saved).map_err(|e| e.to_string())?;
        std::fs::write(&p, &json).map_err(|e| format!("cannot write gateway config: {e}"))?;
        // Keep an existing recovery copy aligned with intentional disconnects.
        let backup = p.with_extension("json.bak");
        if backup.is_file() {
            std::fs::write(backup, json).map_err(|_| "The new selection was saved, but the recovery copy could not be updated. Check disk access and retry.".to_string())?;
        }
        Ok(())
    }

    pub fn openrouter_key(&self) -> Result<Option<String>, String> {
        match &self.openrouter_key_protected {
            None => Ok(None),
            Some(b64) => {
                let cipher = base64_decode(b64)?;
                let plain = dpapi_unprotect(&cipher)?;
                let s = String::from_utf8(plain).map_err(|_| "stored key is not valid UTF-8".to_string())?;
                Ok(Some(s))
            }
        }
    }

    pub fn set_openrouter_key(&mut self, key: &str) -> Result<(), String> {
        let key = key.trim().to_string();
        if key.is_empty() {
            return Err("empty key".to_string());
        }
        let cipher = dpapi_protect(key.as_bytes())?;
        self.openrouter_key_protected = Some(base64_encode(&cipher));
        self.save()
    }

    pub fn clear_openrouter_key(&mut self) -> Result<(), String> {
        self.openrouter_key_protected = None;
        self.save()
    }

    /// Strict, provider-independent validation (Owner routing decision 2026-12-24):
    /// https anywhere; http only for 127.0.0.1/localhost/::1 (SSM tunnel); no
    /// credentials, whitespace or control characters; sane length.
    pub fn validate_sovereign_endpoint(value: &str) -> Result<(), String> {
        let url = value.trim();
        if url.is_empty() || url.len() > 2048 || url.chars().any(char::is_control) || url.split_whitespace().count() != 1 {
            return Err("Enter one sovereign endpoint URL (https, or http only for loopback).".into());
        }
        let rest = if let Some(r) = url.strip_prefix("https://") {
            r
        } else if let Some(r) = url.strip_prefix("http://") {
            let host = r.split(['/', '?', '#']).next().unwrap_or("");
            let host = host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host);
            if !matches!(host, "127.0.0.1" | "localhost" | "[::1]" | "::1") {
                return Err("Plain http is allowed only for a loopback sovereign address (use https otherwise).".into());
            }
            r
        } else {
            return Err("The sovereign endpoint must be an http(s) URL.".into());
        };
        let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
        if authority.is_empty() || authority.contains('@') {
            return Err("The sovereign endpoint needs a host and no credentials.".into());
        }
        Ok(())
    }

    pub fn set_sovereign_endpoint(&mut self, url: &str, key: Option<&str>) -> Result<(), String> {
        Self::validate_sovereign_endpoint(url)?;
        self.sovereign_base_url = Some(url.trim().trim_end_matches('/').to_string());
        match key.map(str::trim).filter(|k| !k.is_empty()) {
            Some(k) => {
                let cipher = dpapi_protect(k.as_bytes())?;
                self.sovereign_key_protected = Some(base64_encode(&cipher));
            }
            None => self.sovereign_key_protected = None,
        }
        self.save()
    }

    pub fn sovereign_key(&self) -> Result<Option<String>, String> {
        match &self.sovereign_key_protected {
            None => Ok(None),
            Some(b64) => {
                let cipher = base64_decode(b64)?;
                let plain = dpapi_unprotect(&cipher)?;
                let s = String::from_utf8(plain).map_err(|_| "stored key is not valid UTF-8".to_string())?;
                Ok(Some(s))
            }
        }
    }

    pub fn set_google_client_id(&mut self, value: &str) -> Result<(), String> {
        let v = value.trim();
        if v.is_empty() || v.len() > 128 || !v.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) {
            return Err("Enter the OAuth client id exactly as shown in Google Cloud Console.".to_string());
        }
        self.google_client_id = Some(v.to_string());
        self.save()
    }

    pub fn set_sovereign_window(&mut self, window: Option<SovereignWindow>) -> Result<(), String> {
        if let Some(w) = window {
            if w.start_hour > 23 || w.end_hour > 23 || w.start_hour == w.end_hour {
                return Err("A daily window needs distinct start and end hours (0-23).".to_string());
            }
        }
        self.sovereign_window = window;
        self.save()
    }

    pub fn set_sovereign_reasoning_verified(&mut self, verified: bool) -> Result<(), String> {
        self.sovereign_reasoning_verified = verified;
        self.save()
    }

    pub fn clear_sovereign_endpoint(&mut self) -> Result<(), String> {
        self.sovereign_base_url = None;
        self.sovereign_reasoning_verified = false;
        self.sovereign_key_protected = None;
        self.save()
    }

    pub const REASONING_LEVELS: &[&str] = &["off", "minimal", "low", "medium", "high"];

    pub fn set_reasoning_level(&mut self, level: &str) -> Result<(), String> {
        let level = level.trim().to_ascii_lowercase();
        if level == "auto" {
            self.reasoning_level = None;
            return self.save();
        }
        if !Self::REASONING_LEVELS.contains(&level.as_str()) {
            return Err("Reasoning level must be auto, off, minimal, low, medium or high.".into());
        }
        self.reasoning_level = Some(level);
        self.save()
    }



    pub fn opencode_go_key(&self) -> Result<Option<String>, String> {
        match &self.opencode_go_key_protected {
            None => Ok(None),
            Some(b64) => {
                let cipher = base64_decode(b64)?;
                let plain = dpapi_unprotect(&cipher)?;
                let s = String::from_utf8(plain).map_err(|_| "stored key is not valid UTF-8".to_string())?;
                Ok(Some(s))
            }
        }
    }

    pub fn github_pat(&self) -> Result<Option<String>, String> {
        match &self.github_pat_protected {
            None => Ok(None),
            Some(b64) => {
                let cipher = base64_decode(b64)?;
                let plain = dpapi_unprotect(&cipher)?;
                let s = String::from_utf8(plain).map_err(|_| "stored GitHub token is not valid UTF-8".to_string())?;
                Ok(Some(s))
            }
        }
    }

    pub fn set_github_pat(&mut self, token: &str) -> Result<(), String> {
        let token = token.trim().to_string();
        if token.len() < 20 || token.len() > 512 || token.bytes().any(|b| !b.is_ascii_graphic()) {
            return Err("A GitHub token must be one line of 20-512 printable characters.".into());
        }
        let cipher = dpapi_protect(token.as_bytes())?;
        self.github_pat_protected = Some(base64_encode(&cipher));
        self.save()
    }

    pub fn clear_github_pat(&mut self) -> Result<(), String> {
        self.github_pat_protected = None;
        self.save()
    }

    pub fn set_opencode_go_key(&mut self, key: &str) -> Result<(), String> {
        let key = key.trim().to_string();
        if key.is_empty() {
            return Err("empty key".to_string());
        }
        let cipher = dpapi_protect(key.as_bytes())?;
        self.opencode_go_key_protected = Some(base64_encode(&cipher));
        self.save()
    }

    pub fn clear_opencode_go_key(&mut self) -> Result<(), String> {
        self.opencode_go_key_protected = None;
        self.save()
    }

    /// Sovereignty-gated PAIGE Auto participation for OpenCode Go (default off).
    /// The models of her own that may carry tools and Build work. A blank or whitespace-only
    /// config falls back to the roster's first entry so a bad edit cannot disable engineering.
    pub fn sovereign_tool_models(&self) -> Vec<String> {
        let listed: Vec<String> = self.sovereign_tool_models.iter()
            .map(|id| id.trim().to_string()).filter(|id| !id.is_empty()).collect();
        if listed.is_empty() { vec![self.sovereign_roster().first().cloned()
            .unwrap_or_else(|| crate::gateway::SOVEREIGN_CHAT[0].to_string())] } else { listed }
    }

    /// PAIGE Auto exclusively selects her own qualified intelligence (Owner direction
    /// 2026-12-28). This is a policy constant, not a setting: no configuration, entitlement or
    /// UI state may make Auto choose a third-party model or incur external spend. External
    /// providers remain available only as an explicit manual selection by an entitled account.
    /// May this account select third-party intelligence at all? The authoritative answer belongs
    /// to PAIGE Accounts; this is the provisional desktop seam. A provider key the owner already
    /// connected counts as internal-account evidence, so the Founder Workstation is not blocked
    /// by unfinished commercial account work, while a fresh install fails closed.
    pub fn external_intelligence_permitted(&self) -> bool {
        self.third_party_intelligence_enabled
            || self.openrouter_key_protected.as_deref().is_some_and(|k| !k.is_empty())
            || self.opencode_go_key_protected.as_deref().is_some_and(|k| !k.is_empty())
    }

    /// A usable roster: trimmed, validated, de-duplicated, capped, never empty.
    pub fn normalized_roster(ids: &[String]) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for id in ids {
            let id = id.trim();
            if id.is_empty() || id.len() > 240 || id.chars().any(|c| c.is_control())
                || !id.chars().all(|c| c.is_ascii_alphanumeric() || "._- /".contains(c)) { continue; }
            if !out.iter().any(|existing| existing == id) { out.push(id.to_string()); }
            if out.len() >= 12 { break; }
        }
        if out.is_empty() { default_sovereign_models() } else { out }
    }


    /// The live roster of her own models, never empty: an emptied config falls back to the
    /// built-in list so a bad edit cannot leave PAIGE with no intelligence of her own.
    pub fn sovereign_roster(&self) -> Vec<String> {
        if self.sovereign_models.iter().any(|id| !id.trim().is_empty()) {
            self.sovereign_models.iter().map(|id| id.trim().to_string()).collect()
        } else {
            default_sovereign_models()
        }
    }

    pub fn set_opencode_go_in_auto(&mut self, enabled: bool) -> Result<(), String> {
        self.opencode_go_in_auto = enabled;
        self.save()
    }

}

// Minimal base64 (no external crate).
const B64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64_encode(data: &[u8]) -> String {
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    out
}

pub fn base64_decode(s: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let bytes: Vec<u8> = s.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if bytes.len() % 4 != 0 {
        return Err("invalid base64 length".to_string());
    }
    for chunk in bytes.chunks(4) {
        let mut n: u32 = 0;
        for (i, c) in chunk.iter().enumerate() {
            let v = if *c == b'=' {
                if i < 2 { return Err("invalid base64 padding".to_string()); }
                0
            } else {
                B64.iter().position(|x| x == c).ok_or("invalid base64 character")? as u32
            };
            n = (n << 6) | v;
        }
        out.push((n >> 16) as u8);
        if chunk[2] != b'=' {
            out.push((n >> 8) as u8);
        }
        if chunk[3] != b'=' {
            out.push(n as u8);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[should_panic(expected = "SEIR: unscoped config access")]
    fn unscoped_gateway_writer_is_rejected_before_save() {
        let _ = GatewayConfig::default().save();
    }

    #[test]
    fn unscoped_test_has_no_profile_even_with_ambient_config() {
        assert!(std::panic::catch_unwind(config_dir).is_err());
        let grant = scope_test_config_dir("scope");
        let first = config_dir().unwrap();
        assert!(std::thread::spawn(|| std::panic::catch_unwind(config_dir).is_err()).join().unwrap());
        drop(grant);
        assert!(std::panic::catch_unwind(config_dir).is_err());
        let _second = scope_test_config_dir("scope");
        assert_ne!(first, config_dir().unwrap());
    }

    #[test]
    fn fixture_readback_authority_expires_and_is_never_retroactive() {
        let grant = scope_test_config_dir("isolate");
        let before = dpapi_protect(b"fictional").unwrap();
        grant.allow_test_unprotect();
        assert!(dpapi_unprotect(&before).is_err());
        let after = dpapi_protect(b"fixture").unwrap();
        assert_eq!(dpapi_unprotect(&after).unwrap(), b"fixture");
        drop(grant);
        assert!(dpapi_unprotect(&after).is_err());
        let second = scope_test_config_dir("isolate");
        second.allow_test_unprotect();
        assert!(dpapi_unprotect(&after).is_err());
    }

    /// Original-format compatibility (recorded live evidence 2026-12-25): the
    /// installed binary's gateways.json used sovereign_base_url; a rebuilt app
    /// MUST load it and must keep writing it. Unknown owner fields (e.g. the
    /// schedule window) are ignored, never fatal.
    #[test]
    fn clobbered_primary_recovers_from_backup() {
        let _scope = scope_test_config_dir("gateway_backup");
        let dir = config_dir().unwrap();
        let p = dir.join("gateways.json");
        let real = r#"{"sovereign_base_url":"http://127.0.0.1:8000/v1"}"#;
        std::fs::write(&p, real).unwrap();
        let _ = GatewayConfig::load(); // snapshots .bak
        std::fs::write(&p, "{\n  \"selection\": \"auto\"\n}").unwrap(); // the clobber shape
        let cfg = GatewayConfig::load();
        assert_eq!(cfg.sovereign_base_url.as_deref(), Some("http://127.0.0.1:8000/v1"),
            "defaulted primary must reload from backup");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn retired_gateway_references_are_inert_and_dropped_on_save() {
        let _scope = scope_test_config_dir("retired_gateway_migration");
        let dir = GatewayConfig::path().unwrap().parent().unwrap().to_path_buf();
        std::fs::create_dir_all(&dir).unwrap();
        let legacy = r#"{
          "selection": "manual",
          "manual_pin": "omniroute::auto/best-free",
          "omniroute_key_protected": "bGVnYWN5",
          "magnitude_key_protected": "bGVnYWN5",
          "saved_explicitly": true
        }"#;
        std::fs::write(GatewayConfig::path().unwrap(), legacy).unwrap();
        let mut cfg = GatewayConfig::load();
        // The legacy pin stays visible only as stale configuration so the UI can
        // show an explicit remedy; it never resolves to an active route.
        assert_eq!(cfg.selection, "manual");
        assert_eq!(cfg.manual_pin.as_deref(), Some("omniroute::auto/best-free"));
        assert!(crate::gateway::GatewayId::from_key("omniroute").is_none());
        assert!(crate::gateway::GatewayId::from_key("magnitude").is_none());
        cfg.save().unwrap();
        let saved = std::fs::read_to_string(GatewayConfig::path().unwrap()).unwrap();
        assert!(!saved.contains("omniroute_key_protected"));
        assert!(!saved.contains("magnitude_key_protected"));
        assert!(!saved.contains("bGVnYWN5"));
        assert!(saved.contains("omniroute::auto/best-free"));
    }

    #[test]
    fn strict_settings_reads_refuse_unreadable_state_and_compare_permissions_before_write() {
        let _scope = scope_test_config_dir("strict_provider_writes");
        let path = GatewayConfig::path().unwrap();
        let dir = path.parent().unwrap().to_path_buf();
        std::fs::create_dir_all(&dir).unwrap();
        // Legitimate first run: absent primary and no recovery copy -> defaults.
        assert!(GatewayConfig::load_strict().is_ok());
        let mut seed = GatewayConfig::default();
        seed.sovereign_base_url = Some("http://127.0.0.1:8000/v1".into());
        seed.selection = "auto".into();
        seed.provider_write_allowlist = vec!["github::issue_write".into()];
        seed.save().unwrap();
        let reviewed = GatewayConfig::load_strict().unwrap().provider_write_allowlist;
        assert_eq!(reviewed, vec!["github::issue_write".to_string()]);
        // Stale reviewed list refuses without changing the saved file.
        let before = std::fs::read_to_string(&path).unwrap();
        assert!(GatewayConfig::update_provider_writes_if_unchanged(
            &["github::create_pull_request".to_string()], vec!["notion::update_page".into()]).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), before);
        // Matching review applies the narrow change and preserves unrelated settings.
        let saved = GatewayConfig::update_provider_writes_if_unchanged(
            &reviewed, vec!["github::create_pull_request".into()]).unwrap();
        assert_eq!(saved, vec!["github::create_pull_request".to_string()]);
        let after = GatewayConfig::load_strict().unwrap();
        assert_eq!(after.sovereign_base_url.as_deref(), Some("http://127.0.0.1:8000/v1"));
        assert_eq!(after.selection, "auto");
        assert_eq!(after.provider_write_allowlist, vec!["github::create_pull_request".to_string()]);
        // Corrupt primary is a typed error, never defaults, and refuses updates.
        std::fs::write(&path, "{ not json").unwrap();
        assert!(GatewayConfig::load_strict().is_err());
        assert!(GatewayConfig::load_for_connection_update().is_err());
        assert!(GatewayConfig::update_provider_writes_if_unchanged(
            &["github::create_pull_request".to_string()], vec![]).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ not json");
        // Missing primary with a recovery copy is not treated as first run.
        std::fs::write(path.with_extension("json.bak"), "{}").unwrap();
        std::fs::remove_file(&path).unwrap();
        assert!(GatewayConfig::load_strict().is_err());
    }

    #[test]
    fn explicit_keyless_auto_survives_restart_and_recovery() {
        let _scope = scope_test_config_dir("auto_restore");
        let mut cfg = GatewayConfig::default();
        cfg.selection = "manual".into();
        cfg.manual_pin = Some("openrouter-direct::fixture".into());
        cfg.save().unwrap();
        let mut loaded = GatewayConfig::load();
        assert_eq!(loaded.manual_pin, cfg.manual_pin);
        loaded.manual_pin = None;
        loaded.selection = "auto".into();
        loaded.save().unwrap();
        assert_eq!(GatewayConfig::load().selection, "auto");
        assert!(GatewayConfig::load().manual_pin.is_none());
        std::fs::write(GatewayConfig::path().unwrap(), r#"{"selection":"auto"}"#).unwrap();
        assert!(GatewayConfig::load().saved_explicitly);
        assert!(GatewayConfig::load().manual_pin.is_none());
    }

    #[test]
    fn owner_config_shape_roundtrips() {
        let original = r#"{"openrouter_key_protected":"AAAA","selection":"auto","sovereign_base_url":"http://127.0.0.1:8000/v1","sovereign_key_protected":"BBBB","sovereign_window":{"enabled":true,"start_hour":10,"end_hour":22},"sovereign_reasoning_verified":true}"#;
        let cfg: GatewayConfig = serde_json::from_str(original).expect("owner config must load");
        assert_eq!(cfg.sovereign_base_url.as_deref(), Some("http://127.0.0.1:8000/v1"));
        let out = serde_json::to_string(&cfg).unwrap();
        assert!(out.contains("sovereign_base_url"), "canonical key preserved on save");
        assert!(out.contains("sovereign_window"), "owner schedule must survive a rewrite");
        let w = cfg.sovereign_window.unwrap();
        assert!(w.enabled && w.start_hour == 10 && w.end_hour == 22);
    }

    #[test]
    fn base64_round_trip() {
        for data in [&b""[..], b"f", b"fo", b"foo", b"foob", b"fooba", b"foobar"] {
            let enc = base64_encode(data);
            let dec = base64_decode(&enc).unwrap();
            assert_eq!(dec, data, "round trip failed for {data:?}");
        }
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn synthetic_handle_round_trip() {
        let scope = scope_test_config_dir("round_trip");
        scope.allow_test_unprotect();
        let plain = b"paige-desktop-test-key-123";
        let cipher = dpapi_protect(plain).unwrap();
        assert_ne!(&cipher, plain);
        let back = dpapi_unprotect(&cipher).unwrap();
        assert_eq!(back, plain);
    }

    #[test]
    fn config_key_store_round_trip() {
        let scope = scope_test_config_dir("gateway_key");
        scope.allow_test_unprotect();
        let mut cfg = GatewayConfig::default();
        cfg.set_openrouter_key("sk-or-test-abc123").unwrap();
        assert!(cfg.openrouter_key_protected.is_some());
        let stored = cfg.openrouter_key_protected.clone().unwrap();
        assert!(!stored.contains("sk-or-test"), "ciphertext must not contain the plaintext");
        let key = cfg.openrouter_key().unwrap();
        assert_eq!(key.as_deref(), Some("sk-or-test-abc123"));
        cfg.clear_openrouter_key().unwrap();
        assert!(cfg.openrouter_key().unwrap().is_none());
    }

    #[test]
    fn opencode_go_fields_default_closed_and_serializable() {
        let cfg = GatewayConfig::default();
        assert!(!cfg.opencode_go_in_auto);
        assert!(cfg.opencode_go_key_protected.is_none());
        let text = serde_json::to_string(&cfg).unwrap();
        assert!(!text.contains("opencode_go_in_auto"), "false must not serialize");
        assert!(!text.contains("opencode_go_key_protected"), "none must not serialize");
        let back: GatewayConfig = serde_json::from_str(r#"{"opencode_go_in_auto":true,"opencode_go_key_protected":"AAA"}"#).unwrap();
        assert!(back.opencode_go_in_auto);
        assert_eq!(back.opencode_go_key_protected.as_deref(), Some("AAA"));
    }

    #[test]
    fn opencode_go_key_store_and_auto_preference_round_trip() {
        let scope = scope_test_config_dir("opencode_go_key");
        scope.allow_test_unprotect();
        let mut cfg = GatewayConfig::default();
        cfg.set_opencode_go_key("ocg-test-fixture-123").unwrap();
        let stored = cfg.opencode_go_key_protected.clone().unwrap();
        assert!(!stored.contains("ocg-test"), "ciphertext must not contain the plaintext");
        assert_eq!(cfg.opencode_go_key().unwrap().as_deref(), Some("ocg-test-fixture-123"));
        cfg.set_opencode_go_in_auto(true).unwrap();
        let loaded = GatewayConfig::load();
        assert!(loaded.opencode_go_in_auto);
        assert_eq!(loaded.opencode_go_key().unwrap().as_deref(), Some("ocg-test-fixture-123"));
        cfg.clear_opencode_go_key().unwrap();
        assert!(cfg.opencode_go_key().unwrap().is_none());
        assert!(cfg.opencode_go_in_auto, "disconnect keeps the owner's routing preference");
    }
}
