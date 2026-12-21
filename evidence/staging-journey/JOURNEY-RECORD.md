# Staging browser journey — execution record (2026-12-19)

Classification: **STAGING GENUINE** — deployed staging edge + real OpenRouter Free Auto
provider (`openrouter/free`), genuine authenticated browser (in-app driver) plus the
headless reproduction instrument. Production untouched. No credentials, cookies or
tokens in this record; account numbers are derived public identifiers.

## Environment under test
- Origin: `https://dzckkyrt71wtk.cloudfront.net` (distribution `E3VB2VWV3SB7KD`).
- Commands API `lhm8ejeemk`, authorizer `2ccoxu` (payload 1.0) → Ask-owned adapter
  `ask-paige-staging-auth-adapter:11` (sha256 `db9456889ba8289ea7e04d867db6ce7cf8e29f4da30fefd329acec7875b68bc5`).
- Gateway integration pinned `ask-paige-staging-edge-gateway:1`.
- Inference package sha256 `519b923985f39fd6a0a4093dfeac409b76590dbe5246ee399ea5c56962f5f5ab`
  (S3 VersionId `e8j4CXOPiKksg5CvmoZKIVDSR_q3rI9w`), persona `paige.persona.v3` +
  worker closing identity reminder.
- Identity A derived account `AP-PNPY-VNT8-WRMX-4VM5`; identity B `AP-VZ26-BDQ6-KY73-RCTW`.

## Steps 1–14 (browser, identity A unless noted)
1. **Sign in** — form sign-in redirects to `/app/`; `meta[name="ask-owner-account"]` present. PASS.
2. **New conversation** — button clears composer/selection. PASS.
3. **Submit** — Enter AND `button "Send message"` both send (button click observed true). PASS.
4. **202 receipt** — intercepted POST `/api/ask/v1/commands` → 202 `{chat_id, turn_id}`; composer clears; working panel appears. PASS.
5. **Progressive rendering** — 12 distinct growing `.ask-streaming-text` snapshots `[3,77,135,201,260,326,411,462,527,604,655,722]` before completion; headless: firstDelta 2327 ms < terminal 2777 ms (17 deltas in an earlier run). Screenshot `05-working-panel-midstream.jpeg`. PASS.
6. **Genuine Free Auto** — terminal FINAL; saved reply nonempty and matching stream (headless check 7); catalog/attribution `openrouter/free`, no paid fallback. Screenshot `03-first-genuine-reply.jpeg`. PASS.
7. **Contextual follow-up** — recalled "Antonio / building PAIGE Agent AI / everyday working partner" accurately; honest about no cross-session memory. PASS.
8. **Interrupt mid-response** — Cancel during essay generation → working panel clears, exact notice "The PAIGE response was interrupted.", no partial assistant row (headless check 9: INTERRUPTED, user-only). Screenshot `08-interrupted-notice.jpeg`. PASS.
9. **Immediate follow-up** — accepted 202, FINAL ("6"; one-sentence lighthouse summary). PASS.
10. **Both cancellation orderings** — cancellation-first `cancelled:true`/INTERRUPTED; completion-first `cancelled:false`, completed reply stands. PASS.
11. **Refresh/reopen** — full transcript restored in order, no error banner. Screenshot `11-reopen-restore.jpeg`. PASS.
12. **Sign-out/sign-in/restore** — sign-out → `/account.html`, commands 401; re-sign-in restores the saved conversation. PASS.
13. **Zero additional inference on reopen** — worker START logs 9→9 (browser), 34→34 (headless), 38→38 (restart). PASS.
14. **Isolation (B)** — B signs in with its own derived account; `chat_list` 403, `chat_select` of A's chat 403, A's event stream 403. **Known gap:** B lacks `cloud_accounts.registry_grants` membership (escalated to Coordinator/Antonio), so B's own workspace is honestly denied instead of empty-but-usable; isolation itself is proven by the denials. Screenshot `14-identity-b-denied.jpeg`. PARTIAL (denial verified; grant pending).

## Additional required verifications
- **Intermediate cursor reconnection** — headless check 6: reconnect with `Last-Event-ID` = intermediate DELTA id mid-stream → 200, cursor not replayed, terminal exactly once. PASS.
- **Honest interruption** — exact notice text; no partial row; no false "saved" banner. PASS.
- **Restart recovery** — worker code redeployed 2026-12-19T17:50:57Z (sha `424f5303…`) and again with sha `519b9239…`; browser reload + reopen afterwards restored all 25 messages, terminals intact, START 38→38. Screenshot `17-restart-reopen-restore.jpeg`. PASS.
- **Ordered terminals** — one terminal per turn (FINAL or INTERRUPTED), no deltas after terminal, reconnect never duplicates. PASS.

## Persona defect found and fixed (genuine-conversation discovery)
- Free Auto model self-introduced as "Flint" under persona v1 (no name rule).
- v2 added the name rule → fresh conversations correct ("I'm PAIGE…", `15-persona-new-chat.jpeg`).
- Contaminated history (four "Flint" turns) still overrode the leading system prompt.
- v3 adds history-override clause AND the worker appends a closing identity reminder
  (recency reinforcement; durable transcript untouched). Verified in the contaminated
  chat: "My name is PAIGE." (`16-persona-corrected-in-history.jpeg`).

## Automated proof (fresh, this session)
- Inference suite 58/58; owner-auth + waitlist 17/17; landing 30/30; static security 45/45;
  hosted transport 28/28; composer-draft 5/5; chat-intent 6/6; hosted-engineering-work 6/6;
  hosted-shell 5/5; `tsc --noEmit` clean.
- Headless qualification: 26/27 checks pass; the single failure is step-14 B `chat_list`
  expecting 200-empty while the pending membership grant yields an honest 403.
  Full JSON: `qualification-2026-12-19.json`.

## Financial boundary
$0 paid inference (openrouter/free only, no paid fallback). No new reservations.
Staging consumption remains within the $5/month ceiling.

## Remaining risk / next approved step
- Registry-grant membership for B and the walkthrough identity (Coordinator/Antonio action).
- Coordinator independent assurance of this candidate; Antonio approval before any production change.
- Queued post-acceptance UI/UX: per-message Copy / Feedback / Read Aloud icons (Copy already present).