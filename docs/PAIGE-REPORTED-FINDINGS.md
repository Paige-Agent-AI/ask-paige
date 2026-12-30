# PAIGE-Reported Findings — Standing Queue

Convention (owner: "more things to watch out for and fix for PAIGE from PAIGE"): findings she
reports from inside the installed app are FIRST-PARTY CUSTOMER EVIDENCE - same severity ladder
as reviewer findings, queued here, dispositioned by the lane, and confirmed against her next
session. She verifies before claiming; we verify before fixing.

## F-01 (2026-12-30, RC17 session) - display-vs-tools capability gap  [SEVERITY: MEDIUM - label defect]
Her observation: capabilities surface reports write=true for the bound project while the bound
PLAN session advertises no write/commit/terminal tools. Verified by lane: TRUE and by design at
the GRANT layer (her full-access grant genuinely permits writes) - the DEFECT is presentation:
one boolean conflates "grant allows" with "this session currently offers". Same family as the
label-vs-dispatch issue the owner has now caught three times.
Fix (RC23): capabilities_status splits into grant.write / session.offers_write / session.mode +
a one-line remedy string when mode blocks ("switch to Build to write"). Her RC22c Build session
will offer the tools anyway - the label fix prevents the confusing in-between.

## F-02 (2026-12-30) - connector "connected" ≠ authenticated  [SEVERITY: OWNER ACTION, not code]
Lane verification of mcp.json: notion-oauth has a live credential; **linear-oauth and
github-oauth have enabled=true but NO stored credential** - matching her exactly (Notion only).
The 18 write-allowlist entries the lane persisted take effect the moment auth exists. Owner
action (2 one-time sign-ins in Models & Connections): authorize Linear and GitHub OAuth.
Product note queued with F-01: connector panel should say "configured, not signed in".

## F-03 (2026-12-30) - omniroute down :20128; magnitude up, no model loaded
[SEVERITY: INFRA lane - coordinated, NOT silently fixed here] Logged for the responsible
model-availability lane; neither is in PAIGE's current sovereign path (RC17 route is the founder
relay, verified healthy). Flagged at next ordinary infra checkpoint, no action in this lane.

## F-04 - role name AskPaigeFounderWorkstationOperator: zero hits in her reachable checkout
Her handling was exactly right (reported-created != verified; 27 files unread, non-exhaustive).
Lane answer: the name exists in owner/coordination records, not yet in the app's role registry -
wiring is part of the specialist-parity intake queue (Codex lane). Until it appears in
team/specialist tools with receipts: UNVERIFIED. Queue entry filed.

## F-05 - ORG-AWARENESS.md (her initiative)
Approved and DELIBERATELY UNSUPPORTED BY US: she writes and maintains it herself after RC22c
install - self-organization is the capability, not the file. Lane will reference it in
verification context but never edit it.

## Standing loop
Every PAIGE session handback -> findings appended here with lane verification (confirmed/denied/
re-scoped) -> severity -> RC cycle placement. The verifier kit checks her claims against the
branch/receipt store; the lane claims are cross-checked against hers. Neither side grades its
own homework.


## The PAIGE Self-Development Feedback Loop (owner-ratified Dec 30 - permanent, canonical)

Ratified by the owner as part of the Continuous Self-Development & Creation Framework. This
queue (F-nn entries) is the loop's intake surface. The seven phases are binding process, with
ownership noted per phase:

1. **Discovery** - PAIGE independently identifies a capability or customer-experience deficiency
   from inside the installed product (origin: F-01, her RC17 write=true observation, owner-valued).
2. **Substantiation** - she investigates, reproduces, and substantiates it: receipts, code paths,
   exact reproduction steps - never vibes; explicit non-exhaustiveness notes where she could not
   read everything (her F-4 role-name handling is the reference standard).
3. **Assignment creation** - she authors an actionable engineering assignment (scope, acceptance,
   verification plan) against the correct lane; assignments cite this queue entry.
4. **Implementation or coordination** - she implements the fix herself within authorized scope,
   or coordinates specialist agents (team routing) - never both unowned; lane boundaries from
   THREE-WAY-OWNERSHIP-BOUNDARIES.md apply to her-created assignments like any other.
5. **Independent verification + release qualification** - non-author review, normal RC cycle,
   owner promotion. She does not self-certify; her own verification of her own work never counts
   as the independent pass (the same rule the lanes live under).
6. **Installed verification** - she re-runs the original reproduction against her ACTUAL installed
   environment and records the outcome (probe-style evidence, not inference from merged code).
7. **Learning capture + repeat** - she persists the lesson (her ORG-AWARENESS.md / skills layer),
   proposes reusable methods where warranted, and re-enters at phase 1.

End-state (owner): PAIGE manages the entire loop within her authorized responsibilities without
lane initiation. Until then, the lane mirrors every entry with disposition (confirmed/denied/
re-scoped) and lane placement, exactly like reviewer findings. The loop introduces NO new gates:
phase 5 IS the existing independent-assurance machinery.

Epistemic ladder, binding on every phase-6 claim (owner's four distinctions, codified in
CAPABILITY-EXECUTABILITY.md): CONFIGURED (allowlist/registry entry exists) != AVAILABLE (live
credential + tool appears in THIS session's surface) != EXECUTED (a receipt proves it ran with
outcome) != CUSTOMER FUNCTION (the installed product delivers the end-to-end experience, verified
post-install). A claim must name its rung; no rung upgrades another by implication.

## F-06 (2026-12-30, OWNER-reported, screenshot) - repeated taskbar clicks stack five app windows  [SEVERITY: HIGH for a desktop product]
Observed: five Ask PAIGE thumbnails in the taskbar; each launch click spawned a full extra
instance (five processes sharing one store). OpenCode/Codex focus-and-return; PAIGE did not.
Root cause: no single-instance guard existed anywhere (verified: zero plugin refs in Cargo.toml).
Disposition: stock tauri-plugin-single-instance REJECTED after source-level verification - its
mutex is identifier-keyed ({identifier}-sim in platform_impl/windows.rs) and every zone build
shares com.paige.desktop, so it would veto PAIGE's parallel zone testing of release candidates.
Fix shipped on the RC23 line instead: path-keyed guard in lib.rs (claim_instance_or_focus_existing) -
same-exe relaunch restores+focuses the existing window via EnumWindows/OpenProcess/QueryFullProcessImageNameW
and exits; different exe paths (Z1 zones) stay independent by construction; fail-open when the
guard cannot enumerate (never invisible-boot); fixture/QA runs exempt; 3 unit tests, 411/411+2.
Not in RC22c (scope frozen before this was reported) - lives in the next artifact.

## F-07 (2026-12-30, OWNER-reported screenshot) - 'private connection couldn't be restored' in every new chat  [SEVERITY: HIGH - intelligence unavailable]
Lane verification: TRUE outage with a verified four-link cause chain (orphan-holding port -> blocked -Enroll -> relay cannot boot without anchor -> silent death loop, no log). Repaired at 16:55:37 ET via sanctioned -Enroll + scheduled task; supervisor ancestry verified; promote.ps1 hardened (tree-kill, port-release wait, proof-based tolerance, dual-proof 'synced'). Owner UX note: banner + draft-retention + 'nothing was sent' wording were CORRECT product behavior under outage - keep. Open decision for owner: whether FounderRelay should auto-enroll a missing anchor when all pins verify (security-spine change; not done).
