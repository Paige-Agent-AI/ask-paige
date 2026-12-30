# Codex receiver diffs - git custody import (lead lane, 2026-12-30)

Imported read-only from C:\\Users\\tonig\\Documents\\Codex\\paige-qualification-1229-174 after round-10 identified that RC20 intake A shipped UNCOMPOSED source whose wiring lived only outside Git. These files are CAPTURED, NOT APPLIED: application is the RC21 integration task, with per-hunk review and round-11 verification. Never blind-merge; the digests below are the binding for consistency checks against Codex renewals.

| file | sha256 (16) | targets |
|---|---|---|
| activity-receiver-v1.diff | C9A906ECC3F12A81 | src/hooks/useAsk.ts, src/screens/AskPaige.tsx (live UI - lead-owned, applied by lead) |
| draft-receiver-v2.diff | 088E907F6AC8FAAA | src/screens/WorkbenchVersions.tsx |
| recovery-receiver-v1.diff | 0A1277CDEA367D29 | chats.rs (mod + store fields + erase hooks), lib.rs, account_identity.rs, workflows.rs, build.rs, capabilities/default.json + UI composition |
| document-attempt-v2.diff | 405BD401CA1F3DAB | ask.rs (verify_attempt call site) |

Open discrepancies for Codex to resolve: (a) round-10 brief names activity-receiver-V2; only v1 exists in the folder - confirm v1-current or push v2; (b) receiver-227fea8-7117fbb.diff (273KB) is the RC19-era superseded package - explicitly NOT imported (keep history unambiguous); (c) applying recovery-receiver-v1 touches capabilities/default.json + build.rs => security review required BEFORE apply (new permissions!) - flagged, not waved through.