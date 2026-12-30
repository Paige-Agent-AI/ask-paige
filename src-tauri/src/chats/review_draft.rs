//! Native local review checkpoint. The encrypted payload lives alongside
//! checkpoints in ChatsFile, never in Chat, tool events or the model transcript.
use super::{Chat, ChatsStore};
use crate::{
    account_identity::AccountIdentityState, broker, project_access::FolderIdentity, secrets,
};
use base64::{engine::general_purpose::STANDARD, Engine};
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
            "reply" => crate::workflows::checked_answer_text(chat, id, &sha).map(|_| ()),
            _ => Err(STALE.into()),
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Sealed {
    scope: String,
    nonce: String,
    draft: Option<Copy>,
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
            chat.project_bound_from,
            folder,
        ))
        .map_err(|_| STALE)?,
    );
    let key = format!("{}:{scope}", digest(id));
    let old = store.review_drafts.get(&key);
    let revision = digest(format!(
        "{}:{}",
        scope,
        old.map(String::as_str).unwrap_or("")
    ));
    let previous = if let Some(cipher) = old {
        if cipher.len() > MAX_TOTAL {
            return Err(STALE.into());
        }
        let plain = secrets::dpapi_unprotect(&STANDARD.decode(cipher).map_err(|_| STALE)?)
            .map_err(|_| STALE)?;
        let record: Sealed = serde_json::from_slice(&plain).map_err(|_| STALE)?;
        if record.scope != scope {
            return Err(STALE.into());
        }
        // Once a source is no longer qualified, the owner must still be
        // able to see the recovery indicator and remove this exact revision.
        if matches!(request, Request::Read | Request::Save { .. }) {
            if let Some(copy) = &record.draft {
                copy.validate(chat)?;
            }
        }
        record.draft
    } else {
        None
    };
    let draft = match request {
        Request::Status => {
            return Ok(Snapshot {
                revision,
                retained: previous.as_ref().map(|d| d.completed),
                draft: None,
            })
        }
        Request::Read => {
            return Ok(Snapshot {
                revision,
                retained: previous.as_ref().map(|d| d.completed),
                draft: previous,
            })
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
    // An empty encrypted marker invalidates old save requests after discard.
    let mut nonce = [0u8; 16];
    broker::os_random_bytes(&mut nonce)?;
    let record = Sealed {
        scope: scope.clone(),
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
        return Err(
            "Review storage is full. Download a copy before clearing a saved draft.".into(),
        );
    }
    let revision = digest(format!("{scope}:{cipher}"));
    store.review_drafts.insert(key, cipher);
    Ok(Snapshot {
        revision,
        retained: record.draft.as_ref().map(|d| d.completed),
        draft: record.draft,
    })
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
    #[test]
    fn save_reload_interruption_and_delete() {
        let (_g, id) = setup("review_resume");
        let a = access(&id, Request::Read).unwrap();
        let b = access(&id, save(&a.revision, "draft-private-λ")).unwrap();
        let bytes =
            std::fs::read_to_string(secrets::config_dir().unwrap().join("chats.json")).unwrap();
        assert!(!bytes.contains("draft-private"));
        let other = ChatsStore::access(true, |s| {
            assert!(!serde_json::to_string(&s.list_sorted())
                .unwrap()
                .contains("draft-private"));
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
                    chat.project_bound_from,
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
            assert!(access(
                &id,
                Request::Save {
                    revision: revision.clone(),
                    draft
                }
            )
            .is_err());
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
