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
