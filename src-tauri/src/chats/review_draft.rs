//! Native local review and composer drafts. Encrypted payloads live alongside
//! checkpoints in ChatsFile, never in Chat, tool events or the model transcript.
use super::{Chat, ChatsStore};
use crate::{
    account_identity::AccountIdentityState, broker, project_access::FolderIdentity, secrets,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

const STALE: &str = "Reopen this conversation and check its saved draft.";
const MAX_TEXT: usize = 2 * 1024 * 1024;
const MAX_TOTAL: usize = 24 * 1024 * 1024;
pub(super) fn erase(map: &mut std::collections::HashMap<String, String>, id: &str) {
    let prefix = format!("{}:", digest(id));
    map.retain(|k, _| !k.starts_with(&prefix));
}
fn digest(data: impl AsRef<[u8]>) -> String {
    hex::encode(Sha256::digest(data))
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Copy {
    source_id: String,
    original: String,
    body: String,
    completed: bool,
}

impl Copy {
    fn validate(&self, chat: &Chat) -> Result<(), String> {
        if self.source_id.len() > 128
            || self.original.trim().is_empty()
            || self.original.len() > MAX_TEXT
            || self.body.len() > MAX_TEXT
            || self.original.contains('\0')
            || self.body.contains('\0')
            || (self.completed && (self.body.trim().is_empty() || self.body == self.original))
        {
            return Err(STALE.into());
        }
        let (kind, id) = self.source_id.split_once(':').ok_or(STALE)?;
        let sha = digest(&self.original);
        match kind {
            "markdown" | "text" if id == sha => Ok(()),
            "reply"
                if chat.project_intervals.is_empty() || chat.turn_bound_to_active_project(id) =>
            {
                crate::workflows::checked_answer_text(chat, id, &sha).map(|_| ())
            }
            _ => Err(STALE.into()),
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Sealed<T> {
    scope: String,
    nonce: String,
    draft: Option<T>,
}

fn open<T: serde::de::DeserializeOwned>(
    store: &ChatsStore,
    key: &str,
    scope: &str,
) -> Result<(String, Option<T>), String> {
    let old = store.review_drafts.get(key);
    let revision = digest(format!("{scope}:{}", old.map(String::as_str).unwrap_or("")));
    let Some(cipher) = old else {
        return Ok((revision, None));
    };
    if cipher.len() > MAX_TOTAL {
        return Err(STALE.into());
    }
    let plain = secrets::dpapi_unprotect(&STANDARD.decode(cipher).map_err(|_| STALE)?)
        .map_err(|_| STALE)?;
    let record: Sealed<T> = serde_json::from_slice(&plain).map_err(|_| STALE)?;
    if record.scope != scope {
        return Err(STALE.into());
    }
    Ok((revision, record.draft))
}

fn seal<T: Serialize>(
    store: &mut ChatsStore,
    key: String,
    scope: String,
    draft: Option<&T>,
    full: &str,
) -> Result<String, String> {
    // An encrypted empty marker prevents a delayed save from reviving a discard.
    let mut nonce = [0u8; 16];
    broker::os_random_bytes(&mut nonce)?;
    let record = Sealed {
        scope,
        nonce: hex::encode(nonce),
        draft,
    };
    let bytes = serde_json::to_vec(&record).map_err(|_| STALE)?;
    let cipher = STANDARD.encode(secrets::dpapi_protect(&bytes).map_err(|_| STALE)?);
    let other = store
        .review_drafts
        .iter()
        .filter(|(other, _)| *other != &key)
        .map(|(_, value)| value.len())
        .sum::<usize>();
    if cipher.len() + other > MAX_TOTAL {
        return Err(full.into());
    }
    let revision = digest(format!("{}:{cipher}", record.scope));
    store.review_drafts.insert(key, cipher);
    Ok(revision)
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum Request {
    Status,
    Read,
    Save { revision: String, draft: Copy },
    Forget { revision: String },
}

#[derive(Serialize)]
pub(crate) struct Snapshot {
    retained: Option<bool>,
    revision: String,
    draft: Option<Copy>,
}

fn apply(
    store: &mut ChatsStore,
    id: &str,
    request: Request,
    account: &str,
    folder: Option<FolderIdentity>,
) -> Result<Snapshot, String> {
    let chat = store.output_chat(id)?;
    if store.chats.iter().filter(|x| x.id == id).count() != 1
        || chat.project_roots.len() != usize::from(folder.is_some())
        || (chat.no_project && folder.is_some())
    {
        return Err(STALE.into());
    }
    let scope = digest(
        serde_json::to_vec(&(
            "review-v1",
            account,
            id,
            chat.created_at,
            chat.no_project,
            &chat.project_roots,
            chat.review_epoch(),
            folder,
        ))
        .map_err(|_| STALE)?,
    );
    let key = format!("{}:{scope}", digest(id));
    let (revision, previous) = open::<Copy>(store, &key, &scope)?;
    // Retired sources must still permit status and exact revision removal.
    if matches!(request, Request::Read | Request::Save { .. }) {
        if let Some(copy) = &previous {
            copy.validate(chat)?;
        }
    }
    let draft = match request {
        Request::Status => {
            return Ok(Snapshot {
                revision,
                retained: previous.as_ref().map(|d| d.completed),
                draft: None,
            });
        }
        Request::Read => {
            return Ok(Snapshot {
                revision,
                retained: previous.as_ref().map(|d| d.completed),
                draft: previous,
            });
        }
        Request::Save {
            revision: expected,
            draft,
        } if expected == revision => {
            draft.validate(chat)?;
            if previous.as_ref().is_some_and(|p| {
                p.source_id != draft.source_id
                    || p.original != draft.original
                    || (p.completed && p != &draft)
            }) {
                return Err(STALE.into());
            }
            if previous.as_ref() == Some(&draft) {
                return Ok(Snapshot {
                    revision,
                    retained: previous.as_ref().map(|d| d.completed),
                    draft: previous,
                });
            }
            Some(draft)
        }
        Request::Forget { revision: expected } if expected == revision => None,
        _ => return Err(STALE.into()),
    };
    let revision = seal(
        store,
        key,
        scope,
        draft.as_ref(),
        "Review storage is full. Download a copy before clearing a saved draft.",
    )?;
    Ok(Snapshot {
        revision,
        retained: draft.as_ref().map(|d| d.completed),
        draft,
    })
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum ComposerRequest {
    Read {},
    Save { revision: String, body: String },
}

#[derive(Serialize)]
pub(crate) struct ComposerSnapshot {
    revision: String,
    body: String,
}

fn composer(
    store: &mut ChatsStore,
    id: Option<&str>,
    request: ComposerRequest,
    account: &str,
) -> Result<ComposerSnapshot, String> {
    // A second view may edit an open chat during another turn. Bind only to
    // the exact account and chat incarnation, never the globally active chat
    // or its folder. Text alone conveys no access or pending send.
    let owner = match id {
        Some(id) => {
            let mut chats = store.chats.iter().filter(|chat| chat.id == id);
            let chat = chats.next().ok_or(STALE)?;
            if id.trim().is_empty() || chat.archived || chats.next().is_some() {
                return Err(STALE.into());
            }
            Some((id, chat.created_at))
        }
        None => None,
    };
    let scope = digest(serde_json::to_vec(&("composer-v1", account, owner)).map_err(|_| STALE)?);
    // Preserve erase()'s chat prefix across all accounts. New Chat has its
    // own non-hex prefix and cannot alias a deleted or newly assigned ID.
    let prefix = id.map(digest).unwrap_or_else(|| "new".into());
    let key = format!("{prefix}:{scope}");
    let (revision, previous) = open::<String>(store, &key, &scope)?;
    let valid = |body: &str| !body.contains('\0') && body.chars().count() <= 24_000;
    if previous.as_deref().is_some_and(|text| !valid(text)) {
        return Err(STALE.into());
    }
    match request {
        ComposerRequest::Read {} => Ok(ComposerSnapshot {
            revision,
            body: previous.unwrap_or_default(),
        }),
        ComposerRequest::Save {
            revision: expected,
            body,
        } if expected == revision => {
            if !valid(&body) {
                return Err(
                    "Drafts can contain up to 24,000 characters and no null characters.".into(),
                );
            }
            let revision = seal(
                store,
                key,
                scope,
                (!body.is_empty()).then_some(&body),
                "Draft storage is full. Copy this text before leaving the conversation.",
            )?;
            Ok(ComposerSnapshot { revision, body })
        }
        _ => Err(STALE.into()),
    }
}

pub(crate) fn composer_native(
    app: AppHandle,
    chat_id: Option<String>,
    request: ComposerRequest,
) -> Result<ComposerSnapshot, String> {
    let write = matches!(request, ComposerRequest::Save { .. });
    ChatsStore::access(write, |store| {
        let identity = app.state::<AccountIdentityState>();
        let account = identity.review_account()?;
        let snapshot = composer(store, chat_id.as_deref(), request, &account)?;
        if identity.review_account()? != account {
            return Err(STALE.into());
        }
        Ok(snapshot)
    })
}

// Only native Ask creates this binding. The renderer supplies one opaque
// revision, never an account, a second body or a different chat to clear.
pub(crate) struct Submission<'a> {
    pub identity: &'a AccountIdentityState,
    pub revision: &'a str,
    pub receipts: &'a [crate::ask::AskReceipt],
}

pub(super) fn consume(
    store: &mut ChatsStore,
    original_chat: Option<&str>,
    message: &str,
    submitted: &Submission<'_>,
) -> Result<String, String> {
    let account = submitted.identity.review_account()?;
    let saved = composer(store, original_chat, ComposerRequest::Read {}, &account)?;
    // The composer sends JS String.trim(), which includes BOM and excludes
    // NEXT LINE. Match all other characters exactly, including interior spaces.
    let sent = saved
        .body
        .trim_matches(|ch: char| ch == '\u{feff}' || (ch.is_whitespace() && ch != '\u{85}'));
    if saved.revision != submitted.revision || sent.is_empty() || sent != message {
        return Err("This draft changed. Review the saved text before sending again.".into());
    }
    let cleared = composer(
        store,
        original_chat,
        ComposerRequest::Save {
            revision: saved.revision,
            body: String::new(),
        },
        &account,
    )?;
    if submitted.identity.review_account()? != account {
        return Err(STALE.into());
    }
    Ok(cleared.revision)
}

pub(crate) fn access_native(
    app: AppHandle,
    chat_id: String,
    request: Request,
) -> Result<Snapshot, String> {
    let write = !matches!(request, Request::Read | Request::Status);
    ChatsStore::access(write, |store| {
        let account = app.state::<AccountIdentityState>().review_account()?;
        let chat = store.output_chat(&chat_id)?;
        let handle = chat
            .project_roots
            .first()
            .map(|root| {
                broker::lock_workflow_root(app.state::<Mutex<broker::BrokerState>>(), root, false)
            })
            .transpose()?;
        let folder = handle.as_ref().map(FolderIdentity::read).transpose()?;
        apply(store, &chat_id, request, &account, folder)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn copy(body: &str) -> Copy {
        Copy {
            source_id: format!("markdown:{}", digest("Notes")),
            original: "Notes".into(),
            body: body.into(),
            completed: false,
        }
    }
    fn save(revision: &str, body: &str) -> Request {
        Request::Save {
            revision: revision.into(),
            draft: copy(body),
        }
    }
    fn access(id: &str, req: Request) -> Result<Snapshot, String> {
        ChatsStore::access(!matches!(req, Request::Read | Request::Status), |store| {
            apply(store, id, req, "owner", None)
        })
    }
    fn setup(tag: &str) -> (secrets::IsolationGrant, String) {
        let guard = secrets::scope_test_config_dir(tag);
        guard.allow_test_unprotect();
        let id = ChatsStore::access(true, |store| Ok(store.new_chat(vec![], 1000).id)).unwrap();
        (guard, id)
    }

    fn read_text(id: Option<&str>) -> Result<ComposerSnapshot, String> {
        ChatsStore::access(false, |s| {
            composer(s, id, ComposerRequest::Read {}, "owner")
        })
    }
    fn edit(revision: &str, body: &str) -> ComposerRequest {
        ComposerRequest::Save {
            revision: revision.into(),
            body: body.into(),
        }
    }
    fn save_text(id: Option<&str>, revision: &str, body: &str) -> Result<ComposerSnapshot, String> {
        ChatsStore::access(true, |s| composer(s, id, edit(revision, body), "owner"))
    }

    fn local_draft(id: Option<&str>, request: ComposerRequest) -> Result<ComposerSnapshot, String> {
        let account = AccountIdentityState::new().review_account()?;
        ChatsStore::access(matches!(request, ComposerRequest::Save { .. }), |store| {
            composer(store, id, request, &account)
        })
    }
    fn submit(
        id: Option<&str>,
        turn: &str,
        text: &str,
        revision: &str,
        event_turn: &str,
    ) -> Result<(String, String), String> {
        let receipts = [crate::ask::AskReceipt { attempt: None,
            timestamp: 1001,
            turn_id: event_turn.into(),
            kind: "model_turn".into(),
            tool: "select_model".into(),
            gateway: "fixture".into(),
            model: "fixture".into(),
            summary: "selected".into(),
            outcome: "selected".into(),
            details: "{}".into(),
            actor: "agent".into(),
        }];
        let (chat, _, marker) = ChatsStore::begin_with_draft(
            id,
            turn,
            text.into(),
            false,
            None,
            None,
            Some(Submission {
                identity: &AccountIdentityState::new(),
                revision,
                receipts: &receipts,
            }),
        )?;
        Ok((chat, marker.unwrap()))
    }

    #[test]
    fn composer_submit_saves_message_receipt_and_clear_as_one_change() {
        let (_g, id) = setup("composer_submit");
        let chat = Some(id.as_str());
        let original = local_draft(chat, ComposerRequest::Read {}).unwrap();
        let body = " \u{feff}sent  message\nline \t";
        let text = "sent  message\nline";
        let draft = local_draft(chat, edit(&original.revision, body)).unwrap();
        let pending = secrets::config_dir().unwrap().join("chats.pending");
        std::fs::create_dir(&pending).unwrap();
        assert!(submit(chat, "turn", text, &draft.revision, "turn").is_err());
        std::fs::remove_dir(pending).unwrap();
        let restored = local_draft(chat, ComposerRequest::Read {}).unwrap();
        assert_eq!(restored.body, body);
        assert_eq!(restored.revision, draft.revision);
        let (saved, marker) = submit(chat, "turn", text, &draft.revision, "turn").unwrap();
        assert_eq!(saved, id);
        assert_ne!(marker, draft.revision);
        let reopened = local_draft(chat, ComposerRequest::Read {}).unwrap();
        assert!(reopened.body.is_empty());
        assert_eq!(reopened.revision, marker);
        assert!(local_draft(chat, edit(&draft.revision, body)).is_err());
        let newer = local_draft(chat, edit(&marker, body)).unwrap();
        assert!(submit(chat, "turn", text, &newer.revision, "turn").is_err());
        assert_eq!(
            local_draft(chat, ComposerRequest::Read {}).unwrap().body,
            body
        );
        ChatsStore::access(false, |store| {
            let c = store.find(&id).unwrap();
            assert_eq!(c.messages.len(), 1);
            assert_eq!(c.messages[0].turn_id.as_deref(), Some("turn"));
            assert_eq!(c.messages[0].text, text);
            assert_eq!(c.execution.len(), 1);
            assert_eq!(c.execution[0].turn_id.as_deref(), Some("turn"));
            assert_eq!(c.execution[0].tool, "select_model");
            assert!(!serde_json::to_string(c).unwrap().contains(&draft.revision));
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn composer_submit_requires_exact_revision_message_turn_account_and_original_chat() {
        let (_g, id) = setup("composer_submit_scope");
        let chat = Some(id.as_str());
        let body = "same text";
        let own = local_draft(chat, ComposerRequest::Read {}).unwrap();
        let saved = local_draft(chat, edit(&own.revision, body)).unwrap();
        let other = save_text(chat, &read_text(chat).unwrap().revision, body).unwrap();
        let new = local_draft(None, ComposerRequest::Read {}).unwrap();
        let first = local_draft(None, edit(&new.revision, body)).unwrap();
        let latest = local_draft(None, edit(&first.revision, body)).unwrap();
        assert!(submit(chat, "a", body, &other.revision, "a").is_err());
        assert!(submit(chat, "a", body, &latest.revision, "a").is_err());
        assert!(submit(None, "b", body, &first.revision, "b").is_err());
        assert!(submit(None, "b", "same  text", &latest.revision, "b").is_err());
        assert!(submit(None, "b", body, &latest.revision, "other").is_err());
        let (created, marker) = submit(None, "b", body, &latest.revision, "b").unwrap();
        assert_ne!(created, id);
        let empty = local_draft(None, ComposerRequest::Read {}).unwrap();
        assert_eq!(empty.revision, marker);
        assert!(empty.body.is_empty());
        assert!(submit(None, "c", body, &latest.revision, "c").is_err());
        ChatsStore::access(false, |s| {
            assert_eq!(s.chats.len(), 2);
            assert!(s.find(&id).unwrap().messages.is_empty());
            assert_eq!(s.find(&created).unwrap().messages.len(), 1);
            Ok(())
        })
        .unwrap();
        ChatsStore::begin_checked_turn(chat, "legacy", body.into(), false, None, None).unwrap();
        assert_eq!(
            local_draft(chat, ComposerRequest::Read {})
                .unwrap()
                .revision,
            saved.revision
        );
        assert_eq!(read_text(chat).unwrap().revision, other.revision);
    }

    #[test]
    fn composer_restart_clear_and_interrupted_save_never_enter_history() {
        let (_g, id) = setup("composer_reopen");
        let chat = Some(id.as_str());
        let first = read_text(chat).unwrap();
        assert!(first.body.is_empty());
        let text = "  unsent-private-λ\nsecond line  ";
        let saved = save_text(chat, &first.revision, text).unwrap();
        let path = secrets::config_dir().unwrap();
        let json = std::fs::read_to_string(path.join("chats.json")).unwrap();
        assert!(!json.contains("unsent-private"));
        let pending = path.join("chats.pending");
        std::fs::create_dir(&pending).unwrap();
        assert!(save_text(chat, &saved.revision, "interrupted").is_err());
        std::fs::remove_dir(pending).unwrap();
        let restored = read_text(chat).unwrap();
        assert_eq!(restored.body, text);
        assert_eq!(restored.revision, saved.revision);
        ChatsStore::access(false, |s| {
            assert!(s.search("unsent-private").is_empty());
            assert!(
                !serde_json::to_string(&s.list_sorted())
                    .unwrap()
                    .contains("unsent-private")
            );
            let c = s.find(&id).unwrap();
            assert!(
                c.messages.is_empty() && c.execution.is_empty() && c.recorded_turn_ids.is_empty()
            );
            assert!(s.checkpoints.is_empty());
            Ok(())
        })
        .unwrap();
        let cleared = save_text(chat, &restored.revision, "").unwrap();
        assert_ne!(first.revision, cleared.revision);
        for old in [&first.revision, &saved.revision] {
            assert!(save_text(chat, old, "delayed").is_err());
        }
        assert!(read_text(chat).unwrap().body.is_empty());
        let newer = save_text(chat, &cleared.revision, "").unwrap();
        assert_ne!(newer.revision, cleared.revision);
    }

    #[test]
    fn composer_scope_survives_project_switch_without_crossing_accounts_or_chats() {
        let (_g, id) = setup("composer_scope");
        let chat = Some(id.as_str());
        let unassigned = save_text(None, &read_text(None).unwrap().revision, "unassigned").unwrap();
        let saved = save_text(chat, &read_text(chat).unwrap().revision, "original").unwrap();
        assert!(save_text(None, &saved.revision, "wrong").is_err());
        assert!(save_text(chat, &unassigned.revision, "wrong").is_err());
        assert!(read_text(Some("")).is_err());
        ChatsStore::access(false, |s| {
            let standalone = s
                .review_drafts
                .iter()
                .find(|(key, _)| key.starts_with("new:"))
                .unwrap()
                .1
                .clone();
            let pinned = s
                .review_drafts
                .iter_mut()
                .find(|(key, _)| !key.starts_with("new:"))
                .unwrap();
            *pinned.1 = standalone;
            assert!(composer(s, chat, ComposerRequest::Read {}, "owner").is_err());
            assert!(composer(s, chat, edit(&saved.revision, ""), "owner").is_err());
            Ok(())
        })
        .unwrap();
        ChatsStore::access(false, |s| {
            s.find_mut(&id).unwrap().created_at += 1;
            assert!(
                composer(s, chat, ComposerRequest::Read {}, "owner")?
                    .body
                    .is_empty()
            );
            assert!(composer(s, chat, edit(&saved.revision, "wrong"), "owner").is_err());
            Ok(())
        })
        .unwrap();
        let other = ChatsStore::access(true, |s| {
            let separate = composer(s, chat, ComposerRequest::Read {}, "other")?;
            assert!(separate.body.is_empty());
            assert!(composer(s, chat, edit(&saved.revision, "wrong"), "other").is_err());
            composer(s, chat, edit(&separate.revision, "other"), "other")?;
            let c = s.find_mut(&id).unwrap();
            c.bind_project("A".into())?;
            c.bind_project("B".into())?;
            Ok(s.new_chat(vec![], 2000).id)
        })
        .unwrap();
        assert_eq!(read_text(chat).unwrap().body, "original");
        assert!(read_text(Some(&other)).unwrap().body.is_empty());
        assert!(save_text(Some(&other), &saved.revision, "wrong").is_err());
        ChatsStore::access(true, |s| {
            s.set_archived(&id, true, 3000)?;
            assert!(composer(s, chat, ComposerRequest::Read {}, "owner").is_err());
            s.set_archived(&id, false, 4000)?;
            let extra = s.find(&id).unwrap().clone();
            s.chats.push(extra);
            assert!(composer(s, chat, ComposerRequest::Read {}, "owner").is_err());
            s.chats.pop();
            s.delete(&id)?;
            assert_eq!(s.review_drafts.len(), 1);
            Ok(())
        })
        .unwrap();
        assert!(read_text(chat).is_err());
        assert!(save_text(chat, &saved.revision, "deleted").is_err());
        assert_eq!(read_text(None).unwrap().body, "unassigned");
    }

    #[test]
    fn composer_preserves_review_storage_and_rejects_swapped_ciphertext() {
        let (_g, id) = setup("composer_domains");
        let chat = Some(id.as_str());
        let review = access(&id, Request::Read).unwrap();
        let saved = access(&id, save(&review.revision, "review body")).unwrap();
        assert!(save_text(chat, &saved.revision, "wrong").is_err());
        save_text(chat, &read_text(chat).unwrap().revision, "composer body").unwrap();
        assert_eq!(
            access(&id, Request::Read).unwrap().draft.unwrap().body,
            "review body"
        );
        ChatsStore::access(false, |s| {
            let mut encrypted: Vec<_> = s.review_drafts.values().cloned().collect();
            assert_eq!(encrypted.len(), 2);
            for entry in s.review_drafts.values_mut() {
                *entry = encrypted.pop().unwrap();
            }
            assert!(composer(s, chat, ComposerRequest::Read {}, "owner").is_err());
            assert!(apply(s, &id, Request::Read, "owner", None).is_err());
            Ok(())
        })
        .unwrap();
        assert_eq!(read_text(chat).unwrap().body, "composer body");
    }

    #[test]
    fn composer_limits_and_strict_text_only_contract() {
        let (_g, _) = setup("composer_contract");
        assert!(serde_json::from_str::<ComposerRequest>(r#"{"kind":"read"}"#).is_ok());
        assert!(
            serde_json::from_str::<ComposerRequest>(r#"{"kind":"save","revision":"x","body":""}"#)
                .is_ok()
        );
        for invalid in [
            r#"{"kind":"read","path":"outside"}"#,
            r#"{"kind":"save","body":"no revision"}"#,
            r#"{"kind":"save","body":"x","revision":"x","attachments":[]}"#,
            r#"{"kind":"send","body":"x"}"#,
        ] {
            assert!(serde_json::from_str::<ComposerRequest>(invalid).is_err());
        }
        let snapshot = read_text(None).unwrap();
        let rev = &snapshot.revision;
        assert_eq!(
            serde_json::to_value(&snapshot).unwrap(),
            serde_json::json!({"body":"","revision":rev})
        );
        assert!(save_text(None, rev, "bad\0text").is_err());
        assert!(save_text(None, rev, &"x".repeat(24_001)).is_err());
        let exact = "📝".repeat(24_000);
        save_text(None, rev, &exact).unwrap();
        assert_eq!(read_text(None).unwrap().body, exact);
    }

    #[test]
    fn save_reload_interruption_and_delete() {
        let (_g, id) = setup("review_resume");
        let a = access(&id, Request::Read).unwrap();
        let b = access(&id, save(&a.revision, "draft-private-λ")).unwrap();
        let bytes =
            std::fs::read_to_string(secrets::config_dir().unwrap().join("chats.json")).unwrap();
        assert!(!bytes.contains("draft-private"));
        let other = ChatsStore::access(true, |s| {
            assert!(
                !serde_json::to_string(&s.list_sorted())
                    .unwrap()
                    .contains("draft-private")
            );
            assert!(s.search("draft-private").is_empty());
            assert!(s.checkpoints.is_empty());
            Ok(s.new_chat(vec![], 2000).id)
        })
        .unwrap();
        assert!(access(&id, Request::Read).is_err());
        assert!(access(&other, Request::Read).unwrap().draft.is_none());
        ChatsStore::access(true, |s| {
            s.active_id = Some(id.clone());
            Ok(())
        })
        .unwrap();
        assert!(access(&id, save(&a.revision, "stale")).is_err());
        let pending = secrets::config_dir().unwrap().join("chats.pending");
        std::fs::create_dir(&pending).unwrap();
        assert!(access(&id, save(&b.revision, "not committed")).is_err());
        std::fs::remove_dir(pending).unwrap();
        let reopened = access(&id, Request::Read).unwrap();
        assert_eq!(reopened.draft.unwrap().body, "draft-private-λ");
        let mut complete = copy("Revised");
        complete.completed = true;
        let done = access(
            &id,
            Request::Save {
                revision: b.revision.clone(),
                draft: complete,
            },
        )
        .unwrap();
        assert!(access(&id, save(&done.revision, "overwrite")).is_err());
        assert!(access(&id, Request::Read).unwrap().draft.unwrap().completed);
        access(
            &id,
            Request::Forget {
                revision: done.revision.clone(),
            },
        )
        .unwrap();
        assert!(access(&id, save(&done.revision, "late")).is_err());
        assert!(access(&id, save(&a.revision, "late first save")).is_err());
        assert!(access(&id, Request::Read).unwrap().draft.is_none());
        ChatsStore::access(true, |s| s.delete(&id)).unwrap();
        ChatsStore::access(false, |s| {
            assert!(s.review_drafts.is_empty());
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn retired_source_allows_only_status_and_removal() {
        let (_g, id) = setup("review_retired");
        ChatsStore::access(true, |s| {
            let chat = s.find(&id).unwrap();
            let scope = digest(
                serde_json::to_vec(&(
                    "review-v1",
                    "owner",
                    &id,
                    chat.created_at,
                    chat.no_project,
                    &chat.project_roots,
                    chat.review_epoch(),
                    Option::<FolderIdentity>::None,
                ))
                .unwrap(),
            );
            let key = format!("{}:{scope}", digest(&id));
            let record = Sealed {
                scope,
                nonce: "prior".into(),
                draft: Some(Copy {
                    source_id: "reply:turn-missing".into(),
                    ..copy("offline")
                }),
            };
            s.review_drafts.insert(
                key,
                STANDARD.encode(secrets::dpapi_protect(
                    &serde_json::to_vec(&record).unwrap(),
                )?),
            );
            Ok(())
        })
        .unwrap();
        let status = access(&id, Request::Status).unwrap();
        assert!(status.draft.is_none() && status.retained == Some(false));
        assert!(access(&id, Request::Read).is_err());
        assert!(access(&id, save(&status.revision, "replacement")).is_err());
        access(
            &id,
            Request::Forget {
                revision: status.revision,
            },
        )
        .unwrap();
        assert!(access(&id, Request::Read).unwrap().draft.is_none());
    }
    #[test]
    fn reject_changed_scope_corruption_and_invalid_source() {
        let (_g, id) = setup("review_scope");
        let revision = access(&id, Request::Read).unwrap().revision;
        for key in ["reply:turn-missing", "website:bad", "text:bad"] {
            let mut draft = copy("private");
            draft.source_id = key.into();
            assert!(
                access(
                    &id,
                    Request::Save {
                        revision: revision.clone(),
                        draft
                    }
                )
                .is_err()
            );
        }
        assert!(access(&id, save(&revision, &"x".repeat(MAX_TEXT + 1))).is_err());
        access(&id, save(&revision, "valid")).unwrap();
        ChatsStore::access(false, |s| {
            assert!(apply(s, &id, Request::Read, "other", None)?.draft.is_none());
            let status = apply(s, &id, Request::Status, "owner", None)?;
            assert!(status.draft.is_none() && status.retained == Some(false));
            s.find_mut(&id).unwrap().no_project = true;
            let blank = apply(s, &id, Request::Read, "owner", None)?;
            assert!(blank.draft.is_none());
            apply(s, &id, save(&blank.revision, "unbound"), "owner", None)?;
            s.find_mut(&id).unwrap().no_project = false;
            assert_eq!(
                apply(s, &id, Request::Read, "owner", None)?
                    .draft
                    .unwrap()
                    .body,
                "valid"
            );
            let chat = s.find_mut(&id).unwrap();
            chat.archived = true;
            assert!(apply(s, &id, Request::Read, "owner", None).is_err());
            let chat = s.find_mut(&id).unwrap();
            chat.archived = false;
            chat.project_roots.push("moved".into());
            assert!(apply(s, &id, Request::Read, "owner", None).is_err());
            s.find_mut(&id).unwrap().project_roots.clear();
            for entry in s.review_drafts.values_mut() {
                *entry = "corrupt".into()
            }
            assert!(apply(s, &id, Request::Read, "owner", None).is_err());
            Ok(())
        })
        .unwrap();
        assert_eq!(
            access(&id, Request::Read).unwrap().draft.unwrap().body,
            "valid"
        );
    }
}
