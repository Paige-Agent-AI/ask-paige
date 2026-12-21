# Alijah PAIGE voice

Alijah PAIGE is the official Ask PAIGE voice on ElevenLabs (voice ID `yTAx29wOgRVdyu9qE2Kt`). The official preview, Read Aloud and voice conversation select it. Device speech requires a separate, explicit action. The conversation model stays on `openrouter/free`.

## Hosted behavior

The existing authenticated account handler owns `POST /api/ask-owner/auth/voice`. It checks the same-site origin, the fresh signed-in identity and the exact authorized voice seat. The request carries the SHA-256 of its exact UTF-8 body. Forward `x-ask-voice-payload-sha256` on the existing owner-auth HTTP API path. This application header is separate from the AWS signing headers. The preview uses a fixed sample. Read Aloud sends the selected reply with Markdown formatting removed. Requests accept up to 2,000 characters and return private, non-cacheable MPEG audio. The workspace CSP permits Blob audio from the same-origin response. The browser never gets the provider credential.

Playback supports pause, resume, stop and speed. When a browser requires a play gesture, the prepared audio can play without another synthesis request. Automatic playback applies only to a newly sent, verified FINAL reply in the active conversation. Saved history opens silently. Voice conversation uses the same transcript and browser speech recognition, which may use the browser provider’s remote processing. The microphone starts after an explicit action, can be muted or stopped and closes when the voice session ends. Playback stops immediately on interruption. A request already accepted by ElevenLabs can still count against its limit.

Replay of the last manually played sample or reply uses that clip from memory in the same workspace. The browser discards it when the workspace is hidden or sign-out starts. Each newly generated clip still uses the existing owner-only synthesis route.

## Activation

The source defaults closed. Ask’s production server needs the exact recipient subject in `ASK_VOICE_SUBJECT`, an Ask-authorized SecureString reference in `ASK_VOICE_KEY_PARAMETER`, a finite and expiring `ASK_VOICE_ALLOWANCE_ID`, and confirmed `ASK_VOICE_BUDGET_APPROVED` and `ASK_VOICE_CAPPED_KEY_VERIFIED` flags. Set `ASK_VOICE_TEXT_POLICY` to the permitted provider data handling mode. ElevenLabs documents zero retention as enterprise-only. Standard retention is a separate supported mode and requires a permitted handling basis for customer text. The application does not retry with a different retention mode.

The additive `website/owner-auth/sql/019-ask-voice-allowance.sql` migration uses the existing Accounts database and runtime. It starts empty. An eligible allowance checks current production membership and project grant, and atomically reserves characters once per recorded request before the server reads the voice key. Automatic speech uses the original accepted conversation turn as its request ID. Uncertain provider results or client cancellation leave the reservation in place. Keep the provider cap independently enforced.

Use a separate restricted credential with speech and subscription-read access and its own provider credit cap. Ask reads the provider's included balance before each synthesis and stops at a conservative shared-workspace reserve. The allowance's expiry also bounds the final provider dispatch. Underlying billing settings and the provider's cutoff apply across the entire ElevenLabs workspace, so the app's reserve stays separate from any prepaid or top-up capacity. Paid synthesis requires separate budget approval. The key belongs in server-side credential custody.

`ELEVENLABS_MODEL=eleven_v4_turbo` selects the server-side Text to Dialogue connection for the same voice, once model access and the release are approved. It flushes each utterance and requires the provider's final frame. `eleven_v4` uses the regular speech stream. An unset model still selects `eleven_v3`. The current HTTP API buffers its response, so faster rendering at the provider still arrives in the workspace as one complete clip.

Before any activation, verify the exact paired static workspace and existing account handler with voice disabled and confirm that the real edge forwards the body checksum. Retain their predecessor artifacts and the pre-change request policy for rollback. An approved, non-sensitive voice sample can then establish genuine provider playback, delivered voice identity and observed usage. Closing or revoking the allowance stops new dispatch. Keep voice closed when restoring the previous workspace.

- [ElevenLabs stream API](https://elevenlabs.io/docs/api-reference/text-to-speech/stream)
- [ElevenLabs realtime dialogue API](https://elevenlabs.io/docs/api-reference/text-to-dialogue/ttd-websocket)
- [ElevenLabs subscription metadata](https://elevenlabs.io/docs/api-reference/user/subscription/get)
- [ElevenLabs API key restrictions](https://elevenlabs.io/docs/api-reference/authentication)

## Verification

```sh
npm run build:hosted
node --test website/owner-auth/test-hosted-voice.mjs website/owner-auth/test-service.mjs website/owner-auth/test-commercial.mjs
node website/build.mjs website/production.release.json
node scripts/test-voice-playback.mjs
```

The browser check uses Playwright and an installed Chrome. Supply `PLAYWRIGHT_MODULE` if Playwright lives outside the app dependency directory. The test serves the built workspace over loopback through the actual account handler with synthetic identities, saved messages and fixture audio. It can save screenshots to `ASK_TEST_EVIDENCE`. Use `ASK_TEST_BASELINE_DIST` for a prior build whose starting experience should be captured for comparison. The fixture proves browser behavior and the account/voice contract. Genuine ElevenLabs output requires an authorized provider run and the production release decision.

Run `website/owner-auth/test-voice-allowance.sql` with `psql` against a fresh disposable PostgreSQL database named `ask_voice_fixture` on `127.0.0.1` to qualify the allowance without touching production.
