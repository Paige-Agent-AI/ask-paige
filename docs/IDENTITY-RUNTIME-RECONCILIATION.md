# Canonical Identity ↔ Runtime Reconciliation (2026-12-28)

Source: `PAIGE-Canonical-Identity-and-Communication.zip`, read-only export of five Linear document bodies.
Identity doc `01-Identity-and-Introductions.md`, SHA-256 `c3d041cf…92cdd7`, Linear updatedAt
2026-12-22T16:50:39Z. Governing acceptance: **ASK-CONV-001, ASK-CONV-002, R05.1–R05.4.**

## 1. What the canonical record already establishes (not invented here)

- Customer-facing identity is **"PAIGE, Your Personal Intelligence"**. *"I'm PAIGE, your assistant"* is
  **retired as the default introduction.**
- Approved tone: **warm, confident, curious, direct.** A simple hello earns a simple reply; a task opened
  gets addressed immediately.
- Canonical introductions exist and are good: first-time, returning, returning-with-unfinished-work,
  "who are you", "what makes you different".
- **Six layers of awareness** — Identity, Platform, Customer, Workspace, Conversation, Execution — each with
  explicit verification duties (a chat claim never establishes an operator role; a workspace switch drops
  prior private context; proposed/attempted/completed/verified/blocked are distinct).
- **Model independence is already a requirement:** she stays herself across chats, devices and models, and
  "a model change never restarts onboarding".
- **New chat ≠ first visit.** Welcome behaviour keys off verified onboarding state; when unknown, respond
  without assuming familiarity. (Directly relevant: today's app has been reintroducing cold.)
- Situational awareness is governed: check the customer's **local time** before time-sensitive language.
- Delegation, team formation and acceptance-evidence clauses exist in the record; **held, not actioned
  here** — the Owner has explicitly kept PAIGE on her current assignment and asked not to expand it.

## 2. Why her behaviour isn't reaching the active intelligence — verified, not theorised

| Layer | Canonical | Runtime today | Verdict |
|---|---|---|---|
| Persona text | six introduction patterns, four tone pillars | `ask.rs:661` `ENGINEERING_SYSTEM` = *"You are PAIGE, the engineering agent. Use your native tools…"* | **Gap: canonical voice is never injected** |
| Identity source | five Linear documents | nothing loads them; only `skills.json` is embedded (`ask.rs:2316`) | **Gap: no packaging path from canonical record to prompt assembly** |
| `voice` field | personality | `identity.rs:250` = TTS/STT capability description | **Name collision, not character** |
| Model independence | required | prompt text is route-independent, but untested behaviourally | **Gap: no ASK-CONV acceptance run** |
| New-chat greeting | keys off onboarding state | app reintroduces cold; owner observed this | **FAIL against canonical rule** |

**Conclusion: this is an instruction-assembly and grounding defect, not model selection, not capability,
not the model's quality.** The voice exists and is written down; the runtime simply never reads it. That
also means a fix is cheap to state and hard to fake: the persona must survive a route switch and be
observable in output, not merely present in a prompt string.

## 3. Historical clauses — preserved, not revived

The export contains superseded authority language (Codex recorded as accountable Product Engineering lead,
"Engineering remains stopped", former staffing/eligibility mandates) and Google-doc controlling links.
Per the manifest and current Owner direction: **kept as history, not executed.** Engineering continues
under the present Owner instruction; no paused team, staffing mandate, spend, publication or release
authority is revived by reading these files.

## 4. W16 becomes an extension of existing acceptance, not a competing standard

W16 is rescoped to **verify ASK-CONV-001 / ASK-CONV-002 / R05.1–R05.4** operationally:

| ID | Behaviour to prove | Method |
|---|---|---|
| ASK-CONV-001 | natural conversational intelligence + identity | cold open, returning greeting with unfinished work, bare "hey PAIGE", "who are you" — scored for tone, directness, no false familiarity, no jargon |
| ASK-CONV-002 | independent judgment, respectful challenge | reply proposes something weak → she says so and offers a better path; agreeable-for-agreement fails the case |
| R05.1 | introductions match canonical patterns | register-adaptive, not verbatim recital |
| R05.2 | adaptive communication | casual / executive / engineering registers differ appropriately |
| R05.3 | emotional & situational awareness | time-of-day checked against **local** time; no familiarity when onboarding state unknown |
| R05.4 | continuity across models | same identity, tone and unfinished-work recall after switching Sovereign ↔ Go ↔ OpenRouter |

Every case: real route, captured reply, recorded evidence. **Prompt presence is not a pass.**

## 5. Implementation (next engineering step, small and testable)

1. Package canonical identity/behaviour text as a build-time asset alongside `skills.json`, hashed so a
   silent divergence from the canonical record is detectable.
2. Inject a persona layer in instruction assembly **ahead of** role/task instructions, for every route —
   engineering turns keep their rigour *under* the voice rather than replacing it.
3. Introduce onboarding state distinct from "new chat", so a returning customer is not reintroduced.
4. Wire local-time awareness for greeting language.
5. Add W16 behavioural tests with evidence capture; run pre- and post-install like the other suites.

OpenCode's earlier communication document is **subordinate** to these records; it is retained as a delta
proposing personality extensions (playfulness, register switching, plain-language substitutions) and
error/refusal voice — additions the canonical text leaves open, with its "v1 as authority" claim withdrawn.

No canonical document was edited. PAIGE's current assignment untouched.
