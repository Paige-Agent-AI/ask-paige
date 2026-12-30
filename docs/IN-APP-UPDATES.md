# In-App Updates for Ask PAIGE (owner question, Dec 30: "we cannot maintain having to shut down the application every time we install")

Status: DESIGN / decision-ready. Intentionally NOT in RC22c (scope frozen by owner directive).
Target: RC23–RC24 implementation window. Answers both parts: how to remove the manual shutdown,
and whether PAIGE gets an OpenCode-style "Download update" button. Short answer: yes, both —
without weakening release custody.

## Why shutdown is required today (root cause, verified)
`ops/promote.ps1` (lines 281–283) **refuses to promote while `paige-desktop` is running**.
Two independent reasons, one technical one doctrinal:
1. Windows cannot overwrite a running `.exe` (file is locked while page-backed). A running-app
   promotion attempt leaves a half-written binary — the fail-closed refusal is correct.
2. Promotion is an owner-authorized act (GoLive phrase → append-only ledger → rollback snapshot →
   relay digest re-pin). Today that sequence only exists as the owner-run script.

So the pain isn't the refusal — it's that nobody automates the choreography *around* it.

## What other companies do (survey)
| Product | Mechanism | Interrupt model |
|---|---|---|
| **Tauri v2 apps (incl. OpenCode Desktop — the button in the owner's screenshot)** | `tauri-plugin-updater`: app polls an HTTPS JSON manifest (version, platform→url+**minisign signature**), downloads, verifies signature, `install()` spawns the bundled NSIS silently, app exits itself, relaunches | Badge + "Download update" → one click → app restarts on its own in ~10 s. Never asks you to quit manually |
| **VS Code** | Inno-based updater, **"rename-then-write"**: the running exe is renamed (Windows allows this) into a temp name, new exe written at the original path | Zero interruption. Banner says "Restart to update" — activation happens at YOUR next natural restart |
| **Slack / Discord / Cursor / Linear** (Squirrel-family) | Versioned install directories (`app-1.2.3\`), download in background, flip the launcher pointer | "Update pending, relaunch when convenient"; auto-applies on next quit |
| **1Password / Notion** | Tray/launcher process applies queued update during quit | Install between sessions, invisible |
| **Chrome** | Elevation-capable system service + staged installs | Fully silent — requires system-level infrastructure we deliberately do NOT run |
| **MSIX / Microsoft Store** | OS background delivery | Needs cert-chain signing + store ops; custody mismatch for private alpha |

The industry consensus for Windows desktop: **download in-session, verify cryptographically,
apply at a moment the user chooses (restart-now or apply-on-quit) — the app orchestrates its own
restart, the human never manually shuts anything down.**

## PAIGE-specific constraints (what makes us different, and what must not be lost)
1. **Owner approval is the release gate.** A silent auto-install would bypass `promote.ps1`'s
   GoLive phrase, its evidence verification (`Assert-ReleaseEvidence`: digest match + zero test
   features compiled + release mode), the ledger line, and the rollback snapshot. None of those
   may become optional.
2. **The Founder relay pins mainline by full SHA-256** (`-ApprovedApp` + DPAPI-sealed anchor).
   Any mainline change requires the relay re-pin that `Sync-FounderRelay` already performs.
   An updater that writes mainline without relay sync silently breaks PAIGE's sovereign route.
3. **Artifacts are custody-only today** (Z2 `custody\ZONES\`). No public binary distribution
   (repo is intentionally public; binaries never go there). A remote updater endpoint is a new
   piece of infrastructure that must be owner-controlled and authenticated.
4. **Version story**: `tauri.conf.json` is static `0.1.0` for every build — update manifests
   need real, monotonic semver per RC. Small, mandatory build-chain change.

## Recommended architecture — two stages, one gate

### Stage A (RC23): "One-click install, no manual shutdown" — local, zero new infrastructure
Keep `promote.ps1` as the **only mainline writer** (all custody machinery stays singular).
Add around it:
1. **Update discovery in-app**: PAIGE (and the owner) can check a `current.json` pointer published
   into custody at staging time (staged + independently qualified artifacts only — the file is
   written by the lane AFTER qualification, never before).
2. **Banner** in the app UI: *"Ask PAIGE RC22c available — Installed by owner approval"* with two
   actions: **Install now** and **Install on quit** (VS Code semantics).
3. **Install choreography** (the new part — the thing that removes the shutdown hassle):
   on owner native-confirmation (the same approval-dialog machinery, so the "GoLive" act is
   recorded, not assumed), the app spawns a **detached updater script** and exits gracefully;
   the script waits for the process to die, performs exactly today's promote sequence
   (evidence check → snapshot → write → relay re-pin → ledger append), relaunches the app, and
   the relaunched app self-verifies its own embedded stamp and reports the new version.
   Owner experience end-to-end: *one click → app closes and reopens by itself ~15 s later.*
4. **Apply-on-quit mode**: the script installs during natural app exit (rename-then-write so the
   on-disk file can be swapped even while the process drains); next launch is the new build.
5. **Failure path**: if the new binary fails to start, the script restores the rollback snapshot
   automatically and records a `promote-revert` ledger line — worse case is today's status quo,
   never a broken mainline.

### Stage B (RC24+, when a second machine/PAIGE-host exists): remote distribution
Adopt the standard Tauri updater protocol for **transport + integrity**:
- Build chain signs each release binary with a **minisign key** (`tauri signer`); private key
  lives in protected credential custody, never in GitHub; public key embedded in
  `tauri.conf.json`; key fingerprint recorded in the release ledger.
- `promote.ps1` gains a `publish` verb: pushes the signed artifact + manifest to an
  owner-controlled HTTPS endpoint (Cloudflare R2/Pages behind a private token is the cheapest
  honest option; NOT GitHub Releases — public binaries contradict custody policy).
- In-app checks use the manifest; **install still routes through the Stage-A gate**
  (download + verify remote, then evidence-check + owner-confirmed promote + relay sync
  locally). The Tauri plugin's own `install()` is NOT used on Windows mainline precisely because
  it would bypass the ledger/relay steps; we use its fetch/verify layer and keep our apply layer.
- Optional HMAC/token-auth manifest endpoint so a compromised CDN can't serve arbitrary
  "updates" (signature verification already covers that; auth covers availability/DoS posture).

## Explicit non-goals
- No silent unattended mainline changes (owner approval is the product's spine).
- No elevation/service installer (we run unelevated by design; parity with my own workstation posture).
- No per-machine drift: whatever stage B ships, Z2 custody stays the hash-authoritative source;
  the endpoint carries copies, the ledger carries truth.

## Cost / effort estimate
Stage A: one Rust command (detached-script spawn), ~150-line choreography script extracted from
`promote.ps1`'s existing promote verb, frontend banner + state machine, semver stamping in the
build chain, tests for the failure/rollback path. Roughly one focused session; no new infra.
Stage B adds key custody ceremony, `publish` verb, endpoint setup (owner credential decision),
remote manifest tests. Roughly one session after A is proven.

## Owner decision points
1. Approve Stage A into RC23 scope (after RC22c install verification completes — sequencing rule:
   one live change at a time).
2. Stage B distribution host choice when needed (R2/Pages vs. self-hosted) — not blocking,
   single workstation today.
3. Semver policy: map RC ids to versions (e.g. RC22c = 0.22.3? or calendar 2026.12.30) —
   recommendation: `0.<RC>.<hotfix>` so the About panel and ledger agree with no lookup.

## Companion defect (F-06, same owner session Dec 30): launch stacking
The owner screenshotting the update button also caught five stacked taskbar instances - PAIGE
had NO single-instance behavior at all. Fixed on the RC23 line with a PATH-keyed guard
(deliberately not the stock identifier-keyed plugin - it would block zone-parallel release
testing; see docs/PAIGE-REPORTED-FINDINGS.md F-06). This matters for updates too: the
install-on-quit choreography assumes exactly one instance per exe path to sequence the exit ->
swap -> relaunch; the guard establishes that invariant for free.


## Owner directive Dec 30 (v2) — seamless updates + continuous intelligence during updates

Requirements incorporated (binding, from the owner's directive):
- Automatic discovery of approved releases; availability notifications; background download +
  cryptographic verification; one intuitive **Update PAIGE** control; safe install at an
  appropriate time; automatic relaunch where required.
- Preservation across update: conversations, drafts, projects, credentials and Work.
- Verified rollback + post-update health checks; clear reporting of newly available capabilities.
- Keep artifact custody, independent release qualification, signatures, release authority and
  protected production controls exactly as they are.
- Customer never manually closes apps, runs PowerShell promotion commands, or reconstructs state.

### Continuous intelligence during application updates (owner directive §2)
Architectural distinction to implement progressively (NOT a new runtime, part of the existing
Continuous Operational Intelligence architecture):
- **Desktop UI process** (the Tauri window/webview) = disposable; restarting it must not take
  down PAIGE's persistent intelligence: model services on the worker, authorized background Work,
  scheduled assignments, specialist coordination.
- **PAIGE's persistent runtime** (worker-side services + long-lived Work store) = survives UI
  restarts and updates. Where any component genuinely must restart, it checkpoints state and
  recovers automatically (same discipline Receiving 85 introduced for documents: verify the
  artifact, never trust history).
- Consequence for the updater: the swap-and-relaunch choreography only replaces the UI binary;
  in-flight Work on the worker must continue and reattach to the new window on connect.
- Relay: the window-change must not orphan the founder relay (F-07 chain is the written warning;
  promote.ps1 tree-kill + port-wait + dual-proof sync already hardens the transition; any
  trust-policy change like auto-enroll goes to the owner for approval by design).
