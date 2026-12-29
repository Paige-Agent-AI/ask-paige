# Account Identity Extension — Person Recognition Design (2026-12-28)

Owner direction: extend the existing account identity technology; **no new authority system**.
Existing technology reused: `src-tauri/src/account_identity.rs` (local account registry, `AP-`
confusable-free references, built-in `local` fallback, exactly-one-active invariant), PAIGE Accounts
and Trust Compass for entitlement and standing, the six layers of awareness for context separation.

## What already exists (verified, not assumed)

`AccountIdentity { id, customer_number, display_label, created_at, active }` — a per-account registry
with a normalized read path that guarantees exactly one active account and a built-in fallback. This is
the correct home for identity context. It currently describes **accounts**, not **people**, and that is
the gap to close.

## Model

One person can hold many accounts across many organizations. So person identity sits *above* account
identity and is never inferred from it:

- **`person_id`** — stable internal identifier for the human (same confusable-free alphabet convention
  as `AP-`). It survives email changes, re-signups, device changes and role changes, and is the key
  under which a personal relationship with PAIGE persists.
- **`person_refs`** — email addresses and account references that *identify* accounts. Lower-cased,
  deduplicated, length-validated. These are identifiers and lookup hints. **They are never secrets and
  never credentials:** anyone can state an email; only verified session identity from PAIGE Accounts
  establishes that a person *is* who they claim.
- **`memberships`** — the organizations this person belongs to, each carrying an org reference, their
  role there, and the provenance of that claim: which system asserted it and when it was verified.
  Roles come from PAIGE Accounts, Trust Compass and enterprise organizational records — the desktop
  **caches verified assertions, it does not author them**. A role that has never been verified is
  absent, not guessed from a name, an email domain, a signature block or something said in chat.
- **Workspace context stays a property of the session, not of the person.** Which individual, business,
  developer or Platform Operator workspace is active decides what is visible and permitted *now*.

## Recognition behaviour

PAIGE recognizes people naturally and stops making them re-introduce themselves: who they are, what
their company does, and what they are responsible for come from verified context rather than from a
questionnaire. Where she holds a personal relationship — preferred name, tone, preferences, ongoing
work — she uses it across their accounts and organizations, while organizational facts, records and
permissions remain inside the organization they belong to. The same person may be a colleague in one
context and a customer contact in another; the person is continuous, the scopes are not.

Multi-membership is normal, not an edge case: one engineer at PAIGE AGENT AI, one advisor elsewhere, one
personal account for their own life. Role in organization A grants nothing in organization B, and
switching workspace rechecks access instead of carrying it over.

## The line that must not blur

**Identity ≠ familiarity ≠ membership ≠ authority.**
Knowing who someone is and what they do lets PAIGE be *useful* to them: an executive gets consequence,
an operator gets state, a customer gets plain language. What someone may *execute* is decided solely by
PAIGE Accounts and Trust Compass standing, explicit grants, current workspace state and policy. This
extension therefore adds **recognition fields only** — there is deliberately no permission, entitlement,
scope, approval or bypass field anywhere in it, and none may be added later: that data belongs to
Accounts and Trust Compass, which remain the authorities.

Persona and prompt layers inherit nothing. A person's role in a markdown file, in memory, or in a
previous conversation cannot raise anyone's permissions in the current one.

## Implementation shape

- Extend the existing struct with optional fields so every current registry file still parses and old
  accounts keep working unchanged.
- Normalize and validate on read (emails trimmed and lower-cased; refs validated against the existing
  confusable-free alphabet; membership role length-bounded; provenance timestamp required for any
  asserted role).
- Preserve the built-in `local` account and the exactly-one-active guarantee.
- Persist locally for continuity; treat PAIGE Accounts as the source of truth, with verification recency
  surfaced rather than silently trusted.
- Test coverage: unrecognized person (no claims, still usable at default scope), verified person with
  two organizations and different roles, workspace switch dropping prior context, stale verification
  downgrading confidence, and a direct assertion that **no authority can be established from identity
  fields**.

## Explicitly out of scope

New identity providers, new credential storage, new permission systems, synchronization before Accounts
is ready, and any behavioural authority derived from recognition.
