# Ask PAIGE — One Mainline, Branch-Per-Change, Owner-Approved Promotion

Adopted 2026-12-28. Replaces the earlier zone draft, which wrongly implied an agent-owned mainline.
**There is exactly one mainline: the app the owner launches on their workstation.** Everything else is
a branch, a build path, or a candidate. Nothing else may be described as live.

## The rule

1. **Agents and PAIGE develop in their own lines.** In GitHub: a branch per change (PAIGE already uses
   `paige/*`, agents use `opencode/*`). On disk: a worktree per change, created with
   `provision_worktree`, which is now usable during a live turn (the turn-lock self-deadlock is fixed).
2. **The owner's mainline is protected in code, not by convention.** `scope::is_protected_path` covers
   `%LOCALAPPDATA%\PaigeDesktop` (installed app + rollback images), `%LOCALAPPDATA%\AskPaigePreview`, and
   `~\paige\ops` (the promotion records). Write tools and the terminal refuse there, and the refusal
   states the remedy instead of just the boundary.
3. **Promotion happens only on an explicit owner go-live**, through `promote.ps1 -GoLive "<phrase>"`,
   which records the phrase, the previous hash and the rollback image in `zone-ledger.json`. The
   mainline binary is additionally marked read-only as a tripwire.
4. **Language is part of the control.** *built* → compiled output. *loaded to my path* / *staged* → agent
   build path or custody, **not live**. *LIVE on your mainline* → only after a recorded go-live.
5. **One mainline only.** An agent must not create a second "live" install, a parallel registry, or a
   shadow rollback chain. Staging areas are clearly subordinate and never described as the product.

## Where the work lives

| Line | Location | Authority |
|---|---|---|
| Source of truth | `github.com/Paige-Agent-AI/ask-paige` | branches; CI already builds Windows (`build-windows.yml`, windows-latest, uploads installer artifact) |
| Agent build path | `...\work\combined52\source\src-tauri\target\release\` | staging only |
| Candidate custody | `...\paige\custody\ZONES\<build-id>\` | immutable, hash-recorded |
| PAIGE workspace | worktree + isolated data dir under her own branch | she verifies here |
| **Mainline (owner)** | `%LOCALAPPDATA%\PaigeDesktop\ant174\paige-desktop.exe` | **owner only** |

## Can GitHub deploy straight to the laptop?

Yes, but the safe answer is **pull, not push**.

- **Push (self-hosted runner):** installing an Actions runner on the workstation lets a workflow run
  directly on it. Combined with a GitHub *Environment* requiring the owner's approval, that gives a real
  go-live gate — but it also means any workflow the repo accepts can execute with the owner's local
  privileges, including access to the DPAPI-protected credentials and the local conversation store. For
  this product that trade is wrong by default. **Not adopted.**
- **Pull (adopted):** GitHub builds and stores the artifact; the owner's machine fetches a specific
  build, verifies the SHA-256, and installs it only when the owner runs the promote command. Nothing
  arrives unannounced, and the verification is something the owner can see with their own eyes.
- **Product direction (later, for customers):** the Tauri updater — signed release, in-app "update
  available", the customer clicks. Same principle: the machine pulls, the human authorizes. Not yet
  configured (`tauri.conf.json` has no updater plugin or pubkey today).

## Current state — as of 2026-12-28 22:05Z (17:05 ET)

- **Mainline runs RC10 `4B4E54FDE737DF8B`**, promoted 17:00:14 ET under the owner's recorded go-live
  ("go live"), built from `opencode/combined60-rc3 @ 04118e3`. Read-only tripwire confirmed re-set after
  the write; the ledger holds `promote-intent` then `promote` for it. RC10 additionally fixes the
  stored-key-rendered-as-disconnected defect (`GatewayState::SavedUnchecked`).
- Retained verified images: RC9 `28DE7CC6631B6F7B`, RC8 `60363095A302FE18`, RC7 `4740ABDA57891CA9`,
  RC6 `5F77F1696BA0E53E`, RC5 `A9E50342FF47F196`, and the Combined57/58/59 lineage
  (`90DF49DB`, `DB8CA689`, `A77A350B`). **78 distinct executable images** exist in the rollback store;
  `promote.ps1 rollback -To <hash16> -GoLive "..."` restores any of them. All seven RC-lineage images
  were launch-tested this afternoon: window `Ask PAIGE`, liveness PASS, zero stderr, owner store
  untouched (hash-compared before and after) — `ops\ROLLBACK-TESTS.json`.
- **The RC6/RC7/RC8 promotions remain an incident.** Each reached mainline without a go-live, and RC8's
  promotion force-stopped the owner's running app. The builds were sound; the authority was not.
- This section has now been rewritten twice in one day because it went stale. That is the reason for the
  currency rule below: a current-state block with no as-of timestamp and no hash is treated as
  unverified context, not evidence.

## Record-currency rule (adopted 2026-12-28)

This day produced two audits that were accurate when written and wrong within the hour. The lesson is
not that anyone erred — it is that **records trail the machine by hours, and a build can move between
drafting and reading**. Therefore:

1. Every circulating claim about installed state carries an **as-of timestamp** and a **hash-first
   anchor**: mainline hash plus branch tip. Prose without both is context, not evidence.
2. **"Current state" blocks are dated or deleted.** An undated current-state section is a future
   misstatement.
3. Verification means reading the live artifact — hash the file, query the remote, read the branch tip.
   Memory and this morning's report are `[R]`, never `[V]`.
4. A report describing a superseded build says so in its first line, not in a footnote.
5. **One writer per surface.** The desktop lineage and its evidence are authored where the builds are
   cut; the records-side crosswalk is authored separately. Duplicate authors on one surface is how two
   versions of "current" both circulate.

## What RC9 and RC10 changed about the earlier complaints (superseded baseline, kept for history)

- **Personality.** RC6–RC8 packaged the canonical voice and injected it only in `system_prompt()`. The
  routes in the owner's live test built their system text elsewhere: `project_messages()` (project
  attached, Build) and `go_messages()` (Go, which had a bare hardcoded stub). So the binary *contained*
  her personality and the request *never carried* it. Unit tests passed against the wrong function.
  RC9 puts the persona on the existing host-injected seam that every route already uses.
- **Two tiers, because two standing rules said so.** Owner §6 keeps foundational identity under 4,608
  bytes and OpenCode Go has a minimal-payload isolation contract. So a condensed persona rides every
  route including third-party transports, while the complete canonical voice and the named company facts
  (Founder, Co-Founder, the namesake) are injected **on-device only** — her family is not shipped to a
  third-party provider as a side effect of a personality fix.
- **Build identity.** The app stamped nothing (Cargo `0.1.0` for every build), so asked "which build are
  you on?" she answered from conversation history and named a superseded one confidently. RC9 injects
  `rev` + UTC build time and instructs her to say *unknown* rather than guess.
- **Self-hosting.** With D-2 fixed she can create her own worktree/workspace during a live turn, verify
  there, and report the hash — which is what makes "she deploys to mainline only after approval" practical
  instead of theoretical.

## Standing checks

`promote.ps1 status` prints each line's hash, the real launch target from the shortcut, and whether the
owner's app is running. Read-only, cheap, and it makes any claim verifiable without trusting the agent
who made it.
