//! Unified Identity Phase 0 (rebuilt onto the recovery base; Tier D-R).
//!
//! Local account registry only: NO network path, NO credential storage.
//! The built-in "local" account is always present and never removable; hosted
//! customer identifiers are validated against the two authorized patterns
//! (12-digit account numbers and AP-XXXX-XXXX-XXXX-XXXX references using a
//! confusable-free alphabet). Exactly one account is active; every mutation is
//! fail-closed, atomically persisted, and corrupt entries are dropped on load.
//! Per-account storage directories are confined under the accounts root.
//!
//! Capability note (recorded live evidence): these commands register in the
//! Tauri handler but are DELIBERATELY absent from the capability allowlist
//! until their UI increment - the webview must see them DENIED by ACL.

use crate::secrets::config_dir;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AccountIdentity {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub customer_number: Option<String>,
    pub display_label: String,
    pub created_at: i64,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct AccountSummary {
    pub accounts: Vec<AccountIdentity>,
    pub active_id: String,
    pub count: usize,
}

/// Managed Tauri state: cached registry, loaded lazily under its lock.
#[derive(Debug, Default)]
pub struct AccountIdentityState {
    cache: Mutex<Option<Registry>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct Registry {
    accounts: Vec<AccountIdentity>,
}

pub const BUILTIN_ID: &str = "local";

/// Confusable-free alphabet for AP references (no I, O, 0, 1).
const ID_ALPHABET: &[char] = &[
    '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'P',
    'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
];

impl AccountIdentityState {
    pub fn new() -> Self {
        Self::default()
    }

    fn path() -> Result<PathBuf, String> {
        Ok(config_dir()?.join("accounts.json"))
    }

    fn builtin() -> AccountIdentity {
        AccountIdentity {
            id: BUILTIN_ID.to_string(),
            customer_number: None,
            display_label: "Local account".into(),
            created_at: 0,
            active: true,
        }
    }

    /// Read + normalize: drop invalid entries, guarantee the built-in exists,
    /// and leave EXACTLY ONE active account (built-in fallback, never phantoms).
    fn normalize(mut accounts: Vec<AccountIdentity>) -> Vec<AccountIdentity> {
        accounts.retain(valid_account);
        if !accounts.iter().any(|a| a.id == BUILTIN_ID) {
            accounts.insert(0, Self::builtin());
        }
        let mut seen_active = false;
        for a in accounts.iter_mut() {
            if a.active {
                if seen_active { a.active = false; } else { seen_active = true; }
            }
        }
        if !accounts.iter().any(|a| a.active) {
            if let Some(b) = accounts.iter_mut().find(|a| a.id == BUILTIN_ID) { b.active = true; }
        }
        accounts
    }

    fn registry(&self) -> Result<Registry, String> {
        let mut guard = self.cache.lock().map_err(|_| "registry busy".to_string())?;
        if guard.is_none() {
            let loaded = match Self::path().and_then(|p| std::fs::read_to_string(p).map_err(|e| e.to_string())) {
                Ok(text) => serde_json::from_str::<Registry>(&text).unwrap_or_default(),
                Err(_) => Registry::default(),
            };
            *guard = Some(Registry { accounts: Self::normalize(loaded.accounts) });
        }
        Ok(guard.as_ref().expect("registry loaded").clone())
    }

    fn store(&self, reg: &Registry) -> Result<(), String> {
        let p = Self::path()?;
        if let Some(parent) = p.parent() { std::fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        let tmp = format!("{}.pending", p.display());
        let json = serde_json::to_string_pretty(reg).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &p).map_err(|e| e.to_string())?;
        let mut guard = self.cache.lock().map_err(|_| "registry busy".to_string())?;
        *guard = Some(reg.clone());
        Ok(())
    }

    pub fn summary(&self) -> Result<AccountSummary, String> {
        let reg = self.registry()?;
        Ok(AccountSummary {
            active_id: reg.accounts.iter().find(|a| a.active).map(|a| a.id.clone()).unwrap_or_else(|| BUILTIN_ID.into()),
            count: reg.accounts.len(),
            accounts: reg.accounts,
        })
    }

    // Private draft recovery must never use the registry's display fallback.
    pub(crate) fn review_account(&self) -> Result<String, String> {
        let stale = "Reopen the original account to restore drafts.";
        let active = self.active_account()?;
        match std::fs::read(Self::path()?) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && active.id == BUILTIN_ID => (),
            Ok(bytes) => {
                let disk: Registry = serde_json::from_slice(&bytes).map_err(|_| stale)?;
                let mut ids = std::collections::HashSet::new();
                if !disk.accounts.iter().all(|a| valid_account(a) && ids.insert(&a.id))
                    || disk.accounts.iter().filter(|a| a.active).collect::<Vec<_>>() != vec![&active] {
                    return Err(stale.into());
                }
            }
            _ => return Err(stale.into()),
        }
        Ok(format!("{}:{}", active.id, active.created_at))
    }

    pub fn active_account(&self) -> Result<AccountIdentity, String> {
        let s = self.summary()?;
        s.accounts.into_iter().find(|a| a.id == s.active_id).ok_or("No active account.".into())
    }

    pub fn register(&self, customer_number: Option<String>, display_label: String) -> Result<AccountIdentity, String> {
        let label = display_label.trim().to_string();
        if label.is_empty() || label.chars().count() > 80 || label.chars().any(char::is_control) {
            return Err("Account label must be 1-80 characters without control characters.".into());
        }
        let number = match customer_number.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
            None => None,
            Some(n) => Some(validate_customer_number(n)?),
        };
        let mut reg = self.registry()?;
        if let Some(n) = &number {
            if let Some(existing) = reg.accounts.iter().find(|a| a.customer_number.as_deref() == Some(n.as_str())) {
                return Ok(existing.clone()); // both identifier forms deduplicate to one account
            }
        }
        let account = AccountIdentity {
            id: format!("acct-{}", std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0).to_string()),
            customer_number: number,
            display_label: label,
            created_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0),
            active: false, // new accounts never self-activate
        };
        reg.accounts.push(account.clone());
        self.store(&reg)?;
        Ok(account)
    }

    pub fn switch(&self, id: &str) -> Result<AccountIdentity, String> {
        let mut reg = self.registry()?;
        if !reg.accounts.iter().any(|a| a.id == id) { return Err("Unknown account.".into()); }
        for a in reg.accounts.iter_mut() { a.active = a.id == id; }
        self.store(&reg)?;
        reg.accounts.into_iter().find(|a| a.active).ok_or("Activation failed.".into())
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        if id == BUILTIN_ID { return Err("The built-in local account cannot be removed.".into()); }
        let mut reg = self.registry()?;
        if !reg.accounts.iter().any(|a| a.id == id) { return Err("Unknown account.".into()); }
        if reg.accounts.iter().any(|a| a.id == id && a.active) {
            return Err("Switch away from the active account before removing it.".into());
        }
        reg.accounts.retain(|a| a.id != id);
        self.store(&reg)?;
        if let Ok(dir) = account_dir_path(id) { if dir.exists() { let _ = std::fs::remove_dir_all(&dir); } }
        Ok(())
    }

    pub fn account_dir(&self, id: &str) -> Result<PathBuf, String> {
        let reg = self.registry()?;
        if !reg.accounts.iter().any(|a| a.id == id) { return Err("Unknown account.".into()); }
        account_dir_path(id)
    }
}

fn account_dir_path(id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_') {
        return Err("Account id contains unsupported characters.".into());
    }
    let root = config_dir()?.join("accounts");
    let candidate = root.join(id);
    // containment re-check after lexical assembly (ids are already restricted)
    if candidate.file_name().and_then(|s| s.to_str()) != Some(id) {
        return Err("Account directory escapes the accounts root.".into());
    }
    std::fs::create_dir_all(&candidate).map_err(|e| e.to_string())?;
    Ok(candidate)
}

/// "123456789012" (12 digits) or "AP-XXXX-XXXX-XXXX-XXXX" over the
/// confusable-free alphabet. Returns the canonical uppercase form.
pub fn validate_customer_number(value: &str) -> Result<String, String> {
    let v = value.trim().to_ascii_uppercase();
    if v.chars().all(|c| c.is_ascii_digit()) && v.len() == 12 {
        return Ok(v);
    }
    let parts: Vec<&str> = v.split('-').collect();
    if parts.len() == 5 && parts[0] == "AP"
        && parts[1..].iter().all(|p| p.len() == 4 && p.chars().all(|c| ID_ALPHABET.contains(&c)))
    {
        return Ok(v);
    }
    Err("Customer number must be 12 digits or an AP-XXXX-XXXX-XXXX-XXXX reference.".into())
}

fn valid_account(a: &AccountIdentity) -> bool {
    !a.id.is_empty()
        && a.id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
        && !a.display_label.is_empty()
        && a.display_label.chars().count() <= 240
        && !a.display_label.chars().any(char::is_control)
        && a.customer_number.as_deref().map(validate_customer_number).map(|r| r.is_ok()).unwrap_or(true)
}

// ---------------------------------------------------------------------------
// Tauri commands (registered in the handler; NOT in capabilities until the UI
// increment - live ACL-denial evidence is part of the recorded acceptance).
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn account_identity_status(state: tauri::State<'_, AccountIdentityState>) -> Result<AccountSummary, String> {
    state.summary()
}

#[tauri::command]
pub fn account_identity_register(
    state: tauri::State<'_, AccountIdentityState>, customer_number: Option<String>, display_label: String,
) -> Result<AccountIdentity, String> {
    state.register(customer_number, display_label)
}

#[tauri::command]
pub fn account_identity_switch(state: tauri::State<'_, AccountIdentityState>, id: String) -> Result<AccountIdentity, String> {
    state.switch(&id)
}

#[tauri::command]
pub fn account_identity_remove(state: tauri::State<'_, AccountIdentityState>, id: String) -> Result<(), String> {
    state.remove(&id)
}

#[tauri::command]
pub fn account_identity_active_dir(state: tauri::State<'_, AccountIdentityState>) -> Result<String, String> {
    let active = state.active_account()?;
    state.account_dir(&active.id).map(|p| p.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scoped(tag: &str) -> crate::secrets::IsolationGrant {
        crate::secrets::scope_test_config_dir(tag)
    }

    #[test]
    fn builtin_local_account_is_active_by_default() {
        let _g = scoped("default");
        let state = AccountIdentityState::new();
        let summary = state.summary().unwrap();
        assert_eq!(summary.active_id, BUILTIN_ID);
        assert!(summary.accounts.iter().any(|a| a.id == BUILTIN_ID && a.active));
    }

    #[test]
    fn customer_number_validation_matches_hosted_patterns() {
        assert!(validate_customer_number("123456789012").is_ok());
        assert!(validate_customer_number("AP-2K3D-4F5G-H6J7-K8L9").is_ok());
        assert!(validate_customer_number("AP-2K3D-4F5G-H6J7").is_err());
        assert!(validate_customer_number("AP-2K30-4F5G-H6J7-K8L9").is_err(), "confusable 0");
        assert!(validate_customer_number("AP-2K3I-4F5G-H6J7-K8L9").is_err(), "confusable I");
        assert!(validate_customer_number("12345").is_err());
        assert!(validate_customer_number("").is_err());
    }

    #[test]
    fn register_accepts_both_identifier_forms_and_deduplicates() {
        let _g = scoped("dedupe");
        let state = AccountIdentityState::new();
        let a1 = state.register(Some("123456789012".into()), "First".into()).unwrap();
        let a2 = state.register(Some("123456789012".into()), "Second".into()).unwrap();
        assert_eq!(a1.id, a2.id);
        let b = state.register(Some("ap-2k3d-4f5g-h6j7-k8l9".into()), "Label".into()).unwrap();
        assert_eq!(b.customer_number.as_deref(), Some("AP-2K3D-4F5G-H6J7-K8L9"));
    }

    #[test]
    fn register_rejects_invalid_numbers_and_labels() {
        let _g = scoped("reject");
        let state = AccountIdentityState::new();
        assert!(state.register(Some("nope".into()), "Label".into()).is_err());
        assert!(state.register(None, "   ".into()).is_err());
        assert!(state.register(None, "x".repeat(200)).is_err());
    }

    #[test]
    fn exactly_one_active_account_invariant_holds_while_switching() {
        let _g = scoped("single");
        let state = AccountIdentityState::new();
        let created = state.register(None, "Second".into()).unwrap();
        assert_eq!(state.summary().unwrap().active_id, BUILTIN_ID, "new accounts never self-activate");
        state.switch(&created.id).unwrap();
        let summary = state.summary().unwrap();
        assert_eq!(summary.active_id, created.id);
        assert_eq!(summary.accounts.iter().filter(|a| a.active).count(), 1);
    }

    #[test]
    fn remove_is_fail_closed_for_builtin_active_and_unknown() {
        let _g = scoped("remove");
        let state = AccountIdentityState::new();
        assert!(state.remove(BUILTIN_ID).is_err());
        assert!(state.remove("nope-nope").is_err());
        let created = state.register(None, "Doomed".into()).unwrap();
        state.switch(&created.id).unwrap();
        assert!(state.remove(&created.id).is_err(), "cannot remove the active account");
        state.switch(BUILTIN_ID).unwrap();
        assert!(state.remove(&created.id).is_ok());
    }

    #[test]
    fn account_dirs_are_isolated_and_traversal_is_rejected() {
        let _g = scoped("dirs");
        let state = AccountIdentityState::new();
        let a = state.register(None, "A".into()).unwrap();
        let b = state.register(None, "B".into()).unwrap();
        let da = state.account_dir(&a.id).unwrap();
        let db = state.account_dir(&b.id).unwrap();
        assert_ne!(da, db);
        assert!(da.starts_with(config_dir().unwrap().join("accounts")));
        assert!(account_dir_path("../evil").is_err());
        assert!(account_dir_path("a/b").is_err());
    }

    #[test]
    fn registry_persists_across_state_instances() {
        let _g = scoped("persist");
        let state = AccountIdentityState::new();
        let created = state.register(Some("111122223333".into()), "Kept".into()).unwrap();
        let again = AccountIdentityState::new();
        let list = again.summary().unwrap();
        assert!(list.accounts.iter().any(|a| a.id == created.id && a.display_label == "Kept"));
    }

    #[test]
    fn corrupt_registry_falls_back_to_builtin_without_phantom_accounts() {
        let _g = scoped("corrupt");
        let state = AccountIdentityState::new();
        state.register(None, "X".into()).unwrap();
        std::fs::write(AccountIdentityState::path().unwrap(), b"{ not json at all").unwrap();
        let fresh = AccountIdentityState::new();
        let summary = fresh.summary().unwrap();
        assert_eq!(summary.active_id, BUILTIN_ID);
        assert_eq!(summary.accounts.len(), 1);
    }

    #[test]
    fn invalid_persisted_entries_are_dropped_and_active_falls_back_to_local() {
        let _g = scoped("dropped");
        let path = AccountIdentityState::path().unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, serde_json::json!({"accounts":[
            {"id":"local","display_label":"ok","created_at":0,"active":false},
            {"id":"bad id/with slash","display_label":"corrupt","created_at":0,"active":true},
            {"id":"fine","display_label":"","created_at":0,"active":false}
        ]}).to_string()).unwrap();
        let summary = AccountIdentityState::new().summary().unwrap();
        assert_eq!(summary.count, 1, "only the valid entry survives");
        assert_eq!(summary.active_id, BUILTIN_ID, "exactly one active restored");
    }

    #[test]
    fn serialized_registry_never_contains_credential_shaped_fields() {
        let _g = scoped("nosecrets");
        let state = AccountIdentityState::new();
        state.register(Some("999988887777".into()), "Label".into()).unwrap();
        let text = std::fs::read_to_string(AccountIdentityState::path().unwrap()).unwrap().to_ascii_lowercase();
        for banned in ["key", "token", "secret", "password", "bearer"] {
            assert!(!text.contains(banned), "registry contains credential-shaped field {banned}");
        }
    }
}
