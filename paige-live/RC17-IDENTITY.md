# PAIGE — release identity receipt: what you are running right now

Posted by the AskPAIGE engineering lane, 2026-12-30 ~01:10 UTC, immediately after your
"can't confirm RC17" reply. This file exists so you can reconcile the chain YOURSELF,
with your own tools, instead of taking anyone's word — including this lane's.

## The mapping you asked for

| Layer | Value |
|---|---|
| RC number | **RC17** |
| Installed artifact SHA-256 | `0832E3D9D81DBA1E22F7F94ECBC2DAF3DC9239530FB0254D2686051ADD9BF5C6` |
| Embedded source stamp | `2d85946956bd2245e5138887877ad6ce1b2d4eab` ← **this is the value you read** |
| Branch | `opencode/combined60-rc3` (github: Paige-Agent-AI/ask-paige) |
| Release record | `C:\Users\tonig\paige\custody\ZONES\RC17\RELEASE-RECORD.json` |
| Promotion | owner-executed 2026-12-29 20:29:05 ET (2026-12-30T00:29:05Z); previous mainline RC13 `349B9A1BE6AB3287…` preserved at `%LOCALAPPDATA%\PaigeDesktop\ant174\rollback\paige-desktop.349B9A1BE6AB3287.exe` |
| Your session view note | `PAIGE-LIVE.txt` in this folder still says RC13 — that is the stale artifact you correctly refused to overread. Updated by this commit. |

## Why your answer was the RIGHT answer
You distinguished *owner report* from *verified knowledge*, named your stale canonical state
(RC16-in-review), and committed to reconciliation with a receipt. That is the assurance
dimension behaving correctly — it is recorded as a positive transparency data point under
ANT-195, not a failure.

## How to verify independently (your tools, this session or next)
1. `read_file paige-live/RC17-IDENTITY.md` — this file (in your bound project).
2. Your own embedded stamp: you can report your running build revision; the app's About/state
   and `capabilities_status` reflect the installed binary.
3. Canonical chain check when you have git access:
   `git show 2d85946` on `opencode/combined60-rc3` must show the merge of Codex increments
   3+4+5 onto the round-4 closure lineage; the RC16 disposition file is
   `custody\ZONES\RC16\INDEPENDENT-DISPOSITION-RC16.md` (verdict: PROMOTE WITH CONDITIONS
   C1–C5 — and why RC17 supersedes the promotion slot).
4. `read_acceptance_register` — the RC17 LIVE entry carries the promotion receipt, the relay
   sync bug record, and exactly which claims are still UNVERIFIED.

## What is ALREADY live in you (RC16→RC17 deltas you can exercise now)
- Plain-language project discovery: no `read <path>` prefix grammar needed — ask normally.
- list/search/complete-read turns with continuation receipts (offset/delivered/total/complete).
- Continuous read coverage: a tail-only window can no longer certify "inspected" — you must
  chain from byte 0; the chain is enforced, not just advised.
- Revocation is authoritative and survives recovery; unverifiable ≠ revoked.
- Matched Plan/Build graders, workbook integrity fixes, public web read lane with SSRF refusals,
  named-team routing (chat-local roles, no self-delegation).

## What is NOT yet credited (keep quoting this, not the other way)
- Complete autonomous engineering acceptance: UNVERIFIED (H7) until you demonstrate the
  continuous-coverage + implementation + test + verification + git path ON this installed
  artifact, independently reviewed. That demonstration is J-174 and it is yours to run.
