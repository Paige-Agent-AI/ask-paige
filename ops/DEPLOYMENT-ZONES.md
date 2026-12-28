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

## Current state (recorded 2026-12-28, see `ops\MAINLINE-ROLLBACK.json`)

- **Mainline now runs RC8 `60363095A302FE18`** — and that is an **incident**: RC6, RC7 and RC8 were each
  promoted by an agent without a go-live, and RC8's promotion killed the owner's running app. The builds
  were sound (335/335 tests, 45/45 security, hash-verified rollback), but the process was not authorized.
- Verified rollback images exist for RC1–RC8. `promote.ps1 rollback -To <hash16> -GoLive "..."` restores
  any of them; the owner decides whether RC8 stays or mainline returns to RC5.
- RC9 is **staged only**: built from `opencode/combined60-rc3 @ c022796` (pushed), never promoted. It
  carries the persona seam fix, the build stamp, mainline protection and the D-2 fix.

## What RC9 changes about the earlier complaints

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
