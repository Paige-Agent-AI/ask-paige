// PAIGE Desktop - owner-side credential protection (Increment 1E).
//
// Owner-connected gateway keys are stored OUTSIDE the repository, in the
// per-user app config directory, encrypted at rest with Windows DPAPI
// (CryptProtectData / CryptUnprotectData) bound to the owner's account.
// Keys never enter the WebView, the repository, or any committed artifact.

use std::path::PathBuf;

// --- Windows DPAPI (crypt32) ---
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

#[repr(C)]
struct DATA_BLOB {
    cb_size: u32,
    pb_data: *mut u8,
}

const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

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

pub fn dpapi_unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> {
    // SEIR (Vault boundary, Owner directive 2026-12-25): DPAPI unprotection
    // is closed to test builds UNLESS this same thread explicitly allowed
    // it via allow_test_unprotect() - which only makes sense for blobs the
    // test itself protected. Live-blob decryption from ordinary tests fails
    // closed; credential round-trip QUALIFICATION runs out-of-process in the
    // acceptance harness.
    #[cfg(test)]
    {
        if !TEST_UNPROTECT_ALLOWED.with(|c| c.get()) {
            return Err("SEIR: credential unprotection is not available in test builds".to_string());
        }
    }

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

/// Per-user app config directory (outside the repository):
/// %APPDATA%\paige-desktop\ — created on demand.
/// `PAIGE_TEST_CONFIG_DIR` overrides the location so tests never touch the
/// owner's real gateway configuration.
    // SEIR (Owner directive 2026-12-25, after the live-config incident): test
    // code MUST NOT reach the real owner config directory, even by accident.
    // A test that wants persistent state must declare a scoped directory via
    // mark_scoped_tests() (thread-local) AND the PAIGE_TEST_CONFIG_DIR env -
    // production behavior is unchanged.
    thread_local! {
        static TESTS_SCOPED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    #[cfg(test)]
    thread_local! {
        static TEST_UNPROTECT_ALLOWED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    /// Explicit, per-thread, test-only allowance for DPAPI unprotect (for
    /// round-trip tests on blobs the test itself created). Never call this
    /// against live owner secrets - qualification of those is out-of-process.
    #[cfg(test)]
    pub fn allow_test_unprotect() {
        TEST_UNPROTECT_ALLOWED.with(|c| c.set(true));
    }

    /// Call while holding TEST_CONFIG_LOCK from any test that touches config;
    /// marks THIS thread as scoped. Combined with the env var it satisfies
    /// the test-build isolation gate (see config_dir).
    pub fn mark_scoped_tests() {
        TESTS_SCOPED.with(|c| c.set(true));
    }

    /// Variant for callers that ALREADY hold TEST_CONFIG_LOCK on this
    /// thread (scoped() helpers in test modules): std Mutex is NOT
    /// reentrant, so re-acquiring would stall the suite (Codex review
    /// 2026-12-26). Marks the thread and points the env; caller keeps its
    /// existing guard responsible for mutual exclusion.
    #[cfg(test)]
    pub fn scope_test_config_dir_held(tag: &str) {
        mark_scoped_tests();
        unsafe { std::env::set_var(
            "PAIGE_TEST_CONFIG_DIR",
            std::env::temp_dir().join(format!("paige-scope-{tag}")).to_string_lossy().to_string(),
        ); }
    }

    /// Canonical test scoping: acquires the config lock, marks this thread,
    /// and points PAIGE_TEST_CONFIG_DIR at a private temp root.
    /// ALL config-touching tests must use this (SEIR, Owner directive
    /// 2026-12-25): an unscoped test build panics in config_dir instead
    /// of touching live state. Returns the lock guard - keep it alive.
    /// NEVER call while the same thread already holds the lock (non-reentrant) -
    /// use scope_test_config_dir_held instead.
    #[cfg(test)]
    pub fn scope_test_config_dir(tag: &str) -> std::sync::MutexGuard<'static, ()> {
        let guard = TEST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        mark_scoped_tests();
        unsafe { std::env::set_var(
            "PAIGE_TEST_CONFIG_DIR",
            std::env::temp_dir().join(format!("paige-scope-{tag}")).to_string_lossy().to_string(),
        ); }
        guard
    }

    /// Pure rule (deterministically testable): a test build may resolve the
    /// config dir only when BOTH the thread marker and the env scoping are set.
    pub fn test_access_allowed(marker: bool, env_set: bool) -> bool {
        marker && env_set
    }

    fn assert_test_isolation(env_set: bool) {
        TESTS_SCOPED.with(|m| {
            if !test_access_allowed(m.get(), env_set) {
                panic!("SEIR: unscoped config access in test build - acquire TEST_CONFIG_LOCK, call mark_scoped_tests(), and set PAIGE_TEST_CONFIG_DIR first (custody: ENVIRONMENT-ISOLATION-REQUIREMENT-2026-12-25.md)");
            }
        });
    }

pub fn config_dir() -> Result<PathBuf, String> {
    #[cfg(test)]
    assert_test_isolation(std::env::var("PAIGE_TEST_CONFIG_DIR").map(|v| !v.is_empty()).unwrap_or(false));
    let dir = match std::env::var("PAIGE_TEST_CONFIG_DIR") {
        Ok(p) if !p.is_empty() => PathBuf::from(p),
        _ => {
            let base = std::env::var("APPDATA")
                .map(PathBuf::from)
                .map_err(|_| "APPDATA is not set".to_string())?;
            base.join("paige-desktop")
        }
    };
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

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct GatewayConfig {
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
/// Owner-selected separated-reasoning level for models that VERIFIED the
/// capability: None = auto (engine default), or off/minimal/low/medium/high.
#[serde(default, skip_serializing_if = "Option::is_none")]
pub reasoning_level: Option<String>,
    /// DPAPI-protected OpenRouter API key (base64 of ciphertext). None if not connected.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub openrouter_key_protected: Option<String>,
    /// DPAPI-protected OmniRoute endpoint API key (base64 of ciphertext). None if not connected.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub omniroute_key_protected: Option<String>,
    /// "auto" by default; a manual model pin (gateway-prefixed id) if the owner set one.
    #[serde(default = "default_selection")]
    pub selection: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manual_pin: Option<String>,
}

fn default_selection() -> String {
    "auto".to_string()
}

impl Default for GatewayConfig {
    fn default() -> Self {
        Self {
sovereign_base_url: None,
sovereign_key_protected: None,
            sovereign_reasoning_verified: false,
            sovereign_window: Some(SovereignWindow { enabled: true, start_hour: 10, end_hour: 22 }),
reasoning_level: None,
            openrouter_key_protected: None,
            omniroute_key_protected: None,
            selection: default_selection(),
            manual_pin: None,
        }
    }
}

impl GatewayConfig {
    fn path() -> Result<PathBuf, String> {
        Ok(config_dir()?.join("gateways.json"))
    }

    pub fn load() -> GatewayConfig {
        match Self::path() {
            Ok(p) => Self::backup_and_recover(&p),
            Err(_) => GatewayConfig::default(),
        }
    }

    /// Incident guard (2026-12-25: a mis-scoped unit test clobbered the live
    /// config): every successful read snapshots a MEANINGFUL config to
    /// gateways.json.bak (at most once per minute), and a defaulted/corrupt
    /// primary is reloaded FROM the backup instead of silently becoming
    /// defaults. Best-effort: never blocks startup.
    fn backup_and_recover(p: &std::path::Path) -> GatewayConfig {
        let Ok(text) = std::fs::read_to_string(p) else {
            return GatewayConfig::default();
        };
        let Ok(cfg) = serde_json::from_str::<GatewayConfig>(&text) else {
            return GatewayConfig::default();
        };
        let meaningful = cfg.sovereign_base_url.is_some()
            || cfg.openrouter_key_protected.is_some()
            || cfg.omniroute_key_protected.is_some()
            || cfg.manual_pin.is_some();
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
                let bak_meaningful = from_bak.sovereign_base_url.is_some()
                    || from_bak.openrouter_key_protected.is_some()
                    || from_bak.omniroute_key_protected.is_some()
                    || from_bak.manual_pin.is_some();
                if bak_meaningful { return from_bak; }
            }
        }
        cfg
    }


    pub fn save(&self) -> Result<(), String> {
        let p = Self::path()?;
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        std::fs::write(&p, json).map_err(|e| format!("cannot write gateway config: {e}"))?;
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



    pub fn omniroute_key(&self) -> Result<Option<String>, String> {
        match &self.omniroute_key_protected {
            None => Ok(None),
            Some(b64) => {
                let cipher = base64_decode(b64)?;
                let plain = dpapi_unprotect(&cipher)?;
                let s = String::from_utf8(plain).map_err(|_| "stored key is not valid UTF-8".to_string())?;
                Ok(Some(s))
            }
        }
    }

    pub fn set_omniroute_key(&mut self, key: &str) -> Result<(), String> {
        let key = key.trim().to_string();
        if key.is_empty() {
            return Err("empty key".to_string());
        }
        let cipher = dpapi_protect(key.as_bytes())?;
        self.omniroute_key_protected = Some(base64_encode(&cipher));
        self.save()
    }

    pub fn clear_omniroute_key(&mut self) -> Result<(), String> {
        self.omniroute_key_protected = None;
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

/// Shared lock for tests that mutate the process-global PAIGE_TEST_CONFIG_DIR;
/// cargo runs lib tests in parallel and env is process-global, so without a
/// lock two such tests can race (one test's save/load reads the other's dir).
#[cfg(test)]
pub static TEST_CONFIG_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(test)]
mod tests {
    #[test]
    fn seir_gate_requires_marker_and_env() {
        assert!(!test_access_allowed(false, false));
        assert!(!test_access_allowed(true, false), "marker alone must not unlock live state");
        assert!(!test_access_allowed(false, true), "env alone must not unlock live state");
        assert!(test_access_allowed(true, true));
    }
    use super::*;


    /// Original-format compatibility (recorded live evidence 2026-12-25): the
    /// installed binary's gateways.json used sovereign_base_url; a rebuilt app
    /// MUST load it and must keep writing it. Unknown owner fields (e.g. the
    /// schedule window) are ignored, never fatal.
    #[test]
    fn clobbered_primary_recovers_from_backup() {
        let _guard = crate::secrets::TEST_CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join("paige-gw-backup-test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        unsafe { std::env::set_var("PAIGE_TEST_CONFIG_DIR", &dir); }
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
    fn dpapi_round_trip() {
        crate::secrets::allow_test_unprotect();
        let plain = b"paige-desktop-test-key-123";
        let cipher = dpapi_protect(plain).unwrap();
        assert_ne!(&cipher, plain);
        let back = dpapi_unprotect(&cipher).unwrap();
        assert_eq!(back, plain);
    }

    #[test]
    fn config_key_store_round_trip() {
        let _guard = crate::secrets::TEST_CONFIG_LOCK.lock().unwrap();
        // Isolate the config location so this test never touches the owner's
        // real gateway configuration.
        unsafe {
            std::env::set_var("PAIGE_TEST_CONFIG_DIR", std::env::temp_dir().join("paige-cfg-test").to_string_lossy().to_string());
        }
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
}
