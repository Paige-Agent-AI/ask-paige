# PAIGE official voice — Alijah PAIGE (architecture, verification, costs)

Owner selection 2026-12-19: **ElevenLabs · Alijah PAIGE · voice ID `yTAx29wOgRVdyu9qE2Kt`**
(supersedes Jessica). Used consistently for Read Aloud, live voice, previews, future spoken PAIGE.
No silent substitution.

## Provider-independent architecture (three separate capabilities)
1. **Intelligence** — existing OpenRouter Free Auto (`openrouter/free`). Unchanged by voice.
2. **Hearing** — interchangeable browser speech recognition (webkitSpeechRecognition), mic only after explicit consent.
3. **Speaking** — ElevenLabs Alijah PAIGE via a server-side, fail-closed adapter
   (`website/voice/elevenlabs.mjs`), reusing the published PAIGE pattern
   (Paige-Agent-AI `_shared/elevenlabs.ts`, `voiceProfile.ts`) independently — no dependency on the
   original Supabase deployment or another agent.

Changing the intelligence provider never changes the voice. The voice profile
(`src/voice/profile.ts`, revision `paige.voice.alijah.v1`) is public; the provider reference and API
key are server-resolved. Future PAIGE Model Fabric can swap intelligence without touching voice.

## Client experience (deployed to staging)
- Per-message **Read Aloud** with play / pause / resume / stop; strips markdown (no raw formatting read).
- **Voice conversation** overlay: turn-based (half-duplex, clearly labelled), listening / thinking /
  speaking states, audio-bar visualization, mic consent, mute, end, immediate interruption, persistent
  transcript (same conversation), seamless typing↔speaking.
- **Settings → Voice**: official Alijah PAIGE, honest connection state, preview, playback speed,
  auto-spoken preference, optional clearly-labelled device voices, simulated (silent) mode.

## Verification classification
- **Simulated / device**: current audible path is the optional device voice or silent simulated mode;
  the speaking state machine, interruption, and UI are verified on staging (screenshots in
  `evidence/experience-first/after/`). Server adapter fail-closed tests 4/4.
- **Genuine ElevenLabs**: NOT yet active. Requires (a) the authorized API key provisioned into
  AskPAIGE server-side custody (Secrets Manager) and (b) Owner voice-budget approval. No paid
  synthesis occurs until approved. `verifyVoice()` (read-only) will report the voice's availability,
  compatible models, and the account's included credits once the key is present.

## Credential / security controls
- Key read at call time from server env/secret only; header `xi-api-key`, never URL, never logged,
  never in browser/GitHub/Linear. Absent key → `NeedsConfigError` (honest degrade, no fake audio).
- Only approved voice ID + models (`eleven_v3_conversational`, `eleven_v3`) admitted.
- No mic activation without consent; no silent recording or unauthorized retention.

## Cost estimates (assumptions stated; no paid consumption yet)
Assume ~900 spoken characters/minute and 1 credit ≈ 1 character; Creator-tier ≈ $0.22 / 1 000 credits.
| Duration | ~Characters | Est. cost (Creator overage) |
|---|---|---|
| 10 min | 9 000 | ≈ $1.98 |
| 30 min | 27 000 | ≈ $5.94 |
| 60 min | 54 000 | ≈ $11.88 |
Free tier (10 000 credits/mo) ≈ 11 min. Actual included credits + plan will be read read-only from the
authorized account once the key is provisioned; estimates above are planning figures, not a commitment.
**Owner decision required:** approve a voice budget before any paid ElevenLabs synthesis.

## Outstanding decisions
1. Provision the authorized ElevenLabs API key into AskPAIGE server-side custody (Owner).
2. Approve the voice budget (Owner). Until then: simulated/device verification only.
3. Coordinator assurance + Owner approval still gate any production deployment.