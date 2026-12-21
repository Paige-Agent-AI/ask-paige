# Staging browser acceptance journey — executable preparation

Primary acceptance instrument: a genuine authenticated browser (Playwright-equivalent
in-app browser driver) against the **deployed staging origin** supplied by Cloud.
This manifest is prepared NOW so the journey executes immediately when Cloud supplies
the origin + the two authorized staging identities (created through the genuine Accounts
registration workflow, Owner-authorized 2026-12-19).

Headless reproduction: `scripts/staging-qualification.mjs` (fetch-stream SSE, custody-held
session header; no Node EventSource withCredentials). Neither instrument's output nor a
simulated provider, local fixture, bare HTTP 200, or a completed unit suite is classified
as genuine hosted inference evidence. Genuine evidence = progressive SSE + FINAL from the
deployed staging edge with `openrouter/free` attribution, or production after approval.

## Preconditions (Cloud supplies; Ask never deploys competing stacks)
- `STAGING_ORIGIN` (verified staging HTTPS origin; added to `STAGING_ALLOWED_ORIGINS`).
- Identity A + Identity B credentials (dedicated staging qualification accounts). Entered
  directly into the hosted sign-in form by the driver; NEVER exported to reports,
  screenshots, logs, or Linear.
- Staging inference custody: `INFERENCE_PRIVACY_QUALIFIED=true` with non-sensitive synthetic
  content only; model fixed `openrouter/free` (PAIGE Auto); no paid fallback.
- Worker function name for CloudWatch Invocations comparison (`STAGING_WORKER_FUNCTION`).

## Synthetic conversation content (non-sensitive)
Owner-approved example conversations for the staging acceptance (2026-12-19 direction):
1. "Good morning PAIGE. Are you online and ready to work with me?"
2. "Tell me about yourself and what you can actually help me accomplish today."
3. "My name is Antonio. I'm building PAIGE Agent AI and I want you to become my everyday working partner."
4. "What did I just tell you about myself and what I'm building?" (within-conversation continuity)
5. Ask PAIGE for a detailed plan; interrupt mid-response; immediately redirect to a shorter alternative.
6. Refresh the browser; reopen the conversation; verify continuity.
7. Sign out; sign back in; verify the saved conversation remains accessible.
Additional instrument probes (non-sensitive): "What is 2 + 2? Answer briefly.",
"Count slowly to twenty, one number per line." (interrupt target),
"Never mind the count. What is 3 + 3?" (post-interrupt), identity-B probe
"Hello from the second qualification identity."

Evaluation criteria (record observations, not just pass/fail): naturalness, reasoning,
conversational continuity, warmth, interruption responsiveness, honesty about available
capabilities. PAIGE must NOT claim company knowledge, persistent cross-conversation memory,
or tool capabilities that are not implemented (persona `paige.persona.v3` enforces honesty
and name integrity even against contaminated history; within-conversation context IS
implemented via durable history).

## Journey steps (driver actions → assertions → evidence)
1. **Sign in (A).** Navigate `${STAGING_ORIGIN}/account.html`; fill `textbox "Email "` /
   `textbox "Password "`; click `button "Sign in"`; expect redirect `/app/` and
   `meta[name="ask-owner-account"]` present (derived account number). Screenshot.
2. **New conversation.** Click `button "New conversation"`; expect composer empty and
   sidebar selection cleared.
3. **Submit genuine message.** Fill `textbox "Message Ask PAIGE"` with content 1; submit via
   **Enter** and (second turn) via `button "Send message"`; both must work.
4. **Acceptance receipt.** Network: POST `/api/ask/v1/commands` → **202** with
   `{turn_id, chat_id}`; composer clears; working panel appears.
5. **Progressive rendering.** Observe `.ask-streaming-text` growing (≥2 distinct snapshots)
   BEFORE the terminal event; record first-delta timestamp < terminal timestamp from the
   SSE stream (driver network log or instrument). Screenshot mid-stream.
6. **Genuine Free Auto response.** Terminal `FINAL`; saved reply nonempty; model attribution
   `openrouter/free` (receipt/served field or CloudWatch worker env); classify as genuine
   staging inference only when the deployed edge + real provider produced it.
7. **Contextual follow-up.** Content 2 in same chat; reply must reflect context (e.g. "4");
   durable history shows both turns in order.
8. **Interrupt mid-response.** Content 3; while `.ask-streaming-text` visible click
   `button "Cancel"`; expect prompt visual feedback: working panel clears, honest
   interrupted notice ("The PAIGE response was interrupted."), NO assistant reply saved.
9. **Immediate follow-up after interruption.** Content 4 immediately; accepted 202; FINAL.
10. **Both cancellation orderings.** (a) cancellation-first: step 8 (INTERRUPTED, no FINAL,
    user message preserved). (b) completion-first: after a completed turn, issue
    `ask_cancel` for that turn (driver fetch with custody cookie) → `{cancelled:false}`
    ("too late" notice when triggered via UI at the completion boundary); completed reply
    stands.
11. **Refresh/reopen.** Reload `/app/`; reopen the conversation from sidebar; full transcript
    restored in order; no error banner.
12. **Sign-out / sign-in / restore.** `button "Account options"` → `button "Sign out"` →
    `/account.html`; commands denied (401/403); sign back in as A; same conversation restored.
13. **Zero additional inference on reopen.** CloudWatch worker `Invocations` sum before
    reopen == after reopen (window ±60s); no new `ask_send` issued by reopen.
14. **Isolation (B).** Sign out; sign in as B; sidebar empty ("No saved conversations");
    `chat_select` of A's chat → 0 rows/denied; A's event stream → 0 frames/denied; B's own
    new conversation (content 5) works and is invisible to A. Screenshot B workspace.

## Additional required verifications
- **Intermediate cursor reconnection:** during step 5, fetch the events URL with
  `Last-Event-ID` = an intermediate DELTA id (before completion); response must resume after
  that cursor without replaying it; terminal still arrives exactly once.
- **Honest interruption message:** interrupted notice text exact; no "saved reply
  unconfirmed" banner for non-saved terminals; no partial assistant row.
- **Durable history + execution-environment restart recovery:** Cloud restarts the worker
  execution environment (or redeloys the streaming stack); Ask then reloads and reopens:
  transcript intact, terminals intact, zero additional inference; interrupted turns remain
  user-only. Record restart timestamp + Invocations window.
- **Ordered terminals/reconnection:** exactly one terminal per turn; deltas never after a
  terminal; reconnect never duplicates a terminal.

## Evidence classification (mandatory in every report)
- simulated provider / local fixture → LOCAL CONTROLLED (never "genuine hosted").
- deployed staging + real Free Auto → STAGING GENUINE (with origin, revision, attribution).
- production → only after Coordinator assurance + Antonio approval.
- Screenshots: no credentials, cookies, tokens, account secrets; account numbers are
  derived public identifiers and may appear.

## Execution trigger
When Cloud posts the staging origin + identity readiness in ANT-169 (ACK to Ask's package
handoff), run steps 1–14 + additional verifications in one browser session per identity,
capture screenshots/timestamps, run the headless instrument for reproduction, then update
ANT-168 / RELEASE-CANDIDATE.md / CONTINUATION.md and submit the consolidated candidate.
