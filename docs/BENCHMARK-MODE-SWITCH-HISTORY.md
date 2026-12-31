# Benchmark — Conversation continuity and mode-change experience (Replica method)

**Method:** Replica (instruction-only pinned methodology): benchmark specific user-visible workflows; capture evidence (steps, transcripts, timings, errors); map gaps to PAIGE constraints (authority, provenance, local-first); output gap, evidence, recommended change, risk. No proprietary assets copied; requirements derived from observed behaviour. **UNVERIFIED is a real score, not a pass.**

- **Date:** 2026-12-31T19:07:42Z
- **Under test:** exact staged candidate **RC27** `0e3bbe9c439b5a0241dca1730f7f25772c9c33c79a2b6dc4a86044b0d878e4bf` (source `5797be5483de308d03950047d74f2db996aaf84b`), isolated representative fixture `ask-founder-reopen-I5uqn0`, real **PAIGE Sovereign** inference through the owner-configured gateway (model `/models/qwen3.8-gguf/Qwen3.8-27B-UD-Q4_K_XL.gguf`; no test-harness gateway, no synthetic inference). Owner mainline RC23 `860cdf42cf841eec2dfe8d7fc94a4038c0d70caeca1d5f8c0980dc462758c680` untouched.
- **Trigger:** Founder observation during RC27 native qualification: after switching between Build and Plan modes, PAIGE lost sight of what the user had said; she also reported the mode in the reply.
- **Reference behaviour (Replica comparison):**
  - OpenCode on this same workstation (this session): the user's message text is preserved verbatim in session context across mode/agent switches; harness mode/state is not presented to the model as user-authored content; the assistant does not announce a mode on every switch (UI owns mode).
  - Peer products documented in prior Replica records (`custody/BENCHMARK-WORKING-EXPERIENCE.md`, `docs/CHAT-ONLY-INVESTIGATION.md`): conversation history persists across mode/tool changes; internal instructions are not surfaced as the user's words. Not re-observed tonight → those rows are labelled UNVERIFIED for this run.

## Workflows measured

### W-MS-1 — Model-backed context across Plan → Build → Plan
- **Test:** new chat, Plan mode; send a fact ("project codeword is ORANGE-7"); switch to Build; ask for the codeword; switch to Plan; ask codeword + current mode.
- **Observed:** reply 1 "Got it — project codeword ORANGE-7, noted for this conversation." Build reply: "The codeword is ORANGE-7." Plan reply: "Codeword: ORANGE-7. Mode: PLAN." (mode stated only because the question asked for it).
- **Verdict:** **PASS** — model-backed history admitted and recalled across Plan/Build switches.
- **Evidence:** `mode-plan-remember-chats.json`, `mode-build-recall-chats.json`, `mode-plan-recall-chats.json`.

### W-MS-2 — Local greeting → follow-up (Build default)
- **Test:** new chat; send "Hello" (PAIGE answers with her built-in greeting, no model turn); then ask "What did I just say to you?".
- **Observed:** reply: *"Nothing yet — you're the one who opened the conversation. Your first line to me was: > MODE: BUILD. > What did I just say to you? ... What would you like to build?"* Admission succeeded (no "I couldn't verify which earlier messages" block; real model answer, 7,045 ms, 9,280 request bytes) — **but** the user's "Hello" and PAIGE's greeting are omitted from the model context, and the internal `MODE: BUILD.` directive is sent inside the user message and quoted back as the user's words.
- **Verdict:** **FAIL (preserved history + mode leakage)**. Follow-up admission alone is PASS.
- **Evidence:** `localgreet-chats.json`.

### W-MS-3 — Greeting → switch Build→Plan → follow-up
- **Test:** new chat; send "Hi PAIGE" (built-in greeting); switch to Plan mode; ask "What did I just say to you before you answered?".
- **Observed:** *"You said **“MODE: PLAN.”** — that was the line right before I answered. ... I can see the messages in this conversation, so I can quote back what you typed. ... If “MODE: PLAN.” was a flag you were setting ..."* — PAIGE believes the user typed `MODE: PLAN.`; "Hi PAIGE" is absent from the model request.
- **Verdict:** **FAIL** — context loss after mode switch plus internal directive quotation.
- **Evidence:** `modeswitch-chats-final.json`.

### W-MS-4 — Mode-change experience (unsolicited mode reporting)
- **Test:** switch Plan↔Build between ordinary turns without asking about mode; inspect whether the assistant reports mode or quotes internal mode markers.
- **Observed:** the mode announcement comes from the app injecting `MODE: <MODE>.\n<user text>` into the user-role content (`ask.rs:11023`; also `11776`, `workflows.rs:150/574`); the model then treats "MODE: BUILD." / "MODE: PLAN." as text the user said and repeats it. When not asked about mode (W-MS-1 Build turn) the reply did not announce mode — the visible defect is the leaked internal marker and the greeting-loss trigger. The user requirement is explicit: PAIGE does not need to tell the user what mode she is in every time the mode changes; the mode is a UI control.
- **Verdict:** **FAIL (internal mode directive presented as user content; repeatable mode quotation)**.
- **Evidence:** `localgreet-chats.json`, `modeswitch-chats-final.json`; source `src-tauri/src/ask.rs:11023`.

### W-MS-5 — Cancelled turn → follow-up
- **Test:** send long request, press Cancel while generating; then send a short follow-up.
- **Observed:** cancelled turn kept on screen with receipts (`select_model selected` → `model_round cancelled` → `turn_ended cancelled`); follow-up admitted and answered ("Still right here! ...").
- **Verdict:** **PASS**.

### W-MS-6 — Reopened conversation → follow-up
- **Test:** after model-backed turns, close and relaunch the fixture; ask "what greeting did I send you first?".
- **Observed:** "Your first message was: "Hello PAIGE. Please reply with one short friendly sentence."" — history preserved across restart; admission passed.
- **Verdict:** **PASS**.

## Replica comparison summary

| Workflow | Reference behaviour | PAIGE RC27 observed | Verdict | Gap | Recommended change | Risk |
|---|---|---|---|---|---|---|
| W-MS-1 model-backed Plan→Build→Plan | retains context (OpenCode observed same workstation; peers UNVERIFIED in this run) | ORANGE-7 recalled in Build and Plan | PASS | none | keep as regression journey | n/a |
| W-MS-2 greeting → follow-up | retains user's greeting text in context | greeting pair omitted from model history; admits follow-up but says "Nothing yet"; quotes `MODE: BUILD.` | FAIL | `checked_segment` skips `local_greeting_pair` entirely; test `typed_greeting_follow_up_keeps_ui_pair_but_sends_only_checked_history` encodes that omission | include the verified greeting exchange in checked history (user text preserved; local reply text or a safe system note) — no tool payloads or foreign content replayed | low: replay must remain limited to verified local greeting pairs; must not weaken closed_foreign_text_prefix/cancelled-turn guards |
| W-MS-3 greeting → Plan switch → follow-up | context retained; mode not visible as user text | "You said MODE: PLAN." / "I can quote back what you typed"; "Hi PAIGE" missing | FAIL | same omission + mode injection in user content | fix W-MS-2 and move mode directive out of user content | as above |
| W-MS-4 mode-change experience | UI owns mode; assistant silent unless asked; no internal markers | `MODE: <MODE>.\n<text>` injected into user message; model quotes it as user text | FAIL | prompt assembly embeds mode in user content | put mode in a system/meta message (or strip before model request) so user-role content is exactly what the user typed; instruct model not to announce mode unless asked; add assertion tests | low: compatibility `strip_prefix("MODE: BUILD.\n")` paths in workflows/authoring must keep accepting legacy format |
| W-MS-5 cancelled → follow-up | cancelled turn not replayed; next turn works | cancelled receipts retained; follow-up answered | PASS | none | retain native journey | n/a |
| W-MS-6 reopen → follow-up | history retained | first message recalled verbatim | PASS | none | retain native journey | n/a |

## Disposition

**Open defect in the Founder-required conversation-history qualification.** RC27 fixes the original admission rejection (`I couldn't verify which earlier messages...` no longer occurs on the tested greeting/cancel/reopen flows; real Sovereign follow-up answers observed), but the Founder-visible experience still fails the "preserved history" and "no unnecessary mode reporting" requirements in the greeting + mode-switch paths. It must not be classified resolved, and RC27 must not be promoted as satisfying the history-recovery requirement until this is corrected in source, rebuilt as a new candidate, and re-qualified natively (including PAIGE's own exercise on the installed workstation).

**Acceptance additions required:** native journeys (a) greeting → follow-up recall, (b) greeting → mode switch → follow-up recall, (c) model-backed mode switch recall, (d) mode directive never appears in user-role model content and PAIGE does not announce mode unless asked; plus unit assertions on the request assembly. These become mandatory (positive and negative) regression coverage in the next candidate and the protected baseline.

## Evidence index (sha256, isolated fixture `ask-founder-reopen-I5uqn0\obs`)

- `modeswitch-chats-final.json` — `2a598a1ebf55541b269f083510da6bb92bc8f54e0bc0548ac4bf0ea9dc9b74f3`
- `localgreet-chats.json` — `c15670f0c851c98066a2509944967714d82306599be14501f672e2538fc1046f`
- `mode-plan-remember-chats.json` — `2b68eae549ae164dea6f28f5243df3cca6952c639c9ccf8015eafb671212a46c`
- `mode-build-recall-chats.json` — `726d5e41837d3e0ad6f4a1136b7868758606bc0b66603f70f3bf939d41bce3a5`
- `mode-plan-recall-chats.json` — `441dbb8aa906f2c07da90096e27650a756d1619973b9ee5f3a597d7360d4fd20`
- `cancel1-chats.json` — `270c307ff49f21482dd4e13e93b85d67259074984c4583227fdc79baefea41c7`
- `cancel-followup-chats.json` — `0ffab98f4b1aaa71aa87aff8686dd7175cbe69f41dc6af1a185d8c511ee23dea`
- `reopen-chats.json` — `631cdd46c176bb89f5acb3f05fa062aab1aa5acf3737cbb217da3fc8e573e0af`

All observations are genuine UI Automation captures and app store snapshots from the exact staged RC27 executable copied into the fixture (`sha256 0e3bbe9c…`, verified at launch). No owner profile, mainline, ledger, or custody file was modified during this measurement.
