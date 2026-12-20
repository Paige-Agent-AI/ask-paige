import { createHash } from 'node:crypto';
import { createElevenLabsTts, requireIncludedVoiceCredits } from './elevenlabs.mjs';
import { maxAudioBytes } from './dialogue.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const status = (statusCode, value) => ({
  statusCode, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ status: value }),
});
const preview = "Hello, I’m PAIGE. This is how I’ll sound when we talk.";
const exactId = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest = (data) => createHash('sha256').update(data).digest('hex');

export function configureHostedVoice({ env = process.env, readKey, reserve, fetchImpl = fetch, connect }) {
  const parameter = env.ASK_VOICE_KEY_PARAMETER;
  const subject = env.ASK_VOICE_SUBJECT;
  const retention = env.ASK_VOICE_TEXT_POLICY;
  const allowance = env.ASK_VOICE_ALLOWANCE_ID;
  if (env.ASK_VOICE_BUDGET_APPROVED !== 'true' || env.ASK_VOICE_CAPPED_KEY_VERIFIED !== 'true' ||
      !parameter || !subject || !exactId.test(allowance ?? '') || typeof reserve !== 'function' ||
      !['zero-retention', 'standard'].includes(retention)) return undefined;
  return {
    subject,
    reserve: (request) => reserve({ ...request, allowance }),
    async synthesize({ text, signal, notAfter }) {
      const key = await readKey(parameter, signal);
      await requireIncludedVoiceCredits({ key, characters: text.length, signal, fetchImpl });
      if (signal.aborted || Date.now() >= notAfter) throw new Error('Voice allowance expired before dispatch');
      return createElevenLabsTts({
        env: { ELEVENLABS_API_KEY: key, ELEVENLABS_MODEL: env.ELEVENLABS_MODEL },
        fetchImpl, retention, connect,
      })({ text, signal, notAfter });
    },
  };
}

export async function hostedVoice(event, { origin, session, voice, remainingTime }) {
  if (event.headers?.origin !== origin) return status(403, 'denied');
  try {
    const who = await session();
    if (!who) return status(401, 'signed_out');
    if (voice && who.subject !== voice.subject) return status(403, 'voice_not_enabled');
    if (!/^application\/json(?:\s*;|$)/i.test(event.headers?.['content-type'] ?? '') ||
        typeof event.body !== 'string' || event.body.length > 16_384) return status(400, 'invalid');

    let input;
    try {
      const bytes = Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8');
      if (event.headers?.['x-ask-voice-payload-sha256'] !== digest(bytes)) return status(400, 'invalid_payload');
      input = JSON.parse(bytes.toString('utf8'));
    } catch { return status(400, 'invalid'); }
    const text = input?.kind === 'preview' ? preview :
      input?.kind === 'message' && typeof input.text === 'string' ? input.text.trim() : '';
    if (!text || text.length > 2000 || typeof input.requestId !== 'string' || !exactId.test(input.requestId)) return status(400, 'invalid');
    if (!voice) return status(503, 'voice_unavailable');

    const providerTime = () => Math.min(13_500, Math.floor((remainingTime?.() ?? 14_500) - 1000));
    if (providerTime() < 1000) return status(503, 'voice_unavailable');
    const permit = await voice.reserve({ subject: who.subject, requestId: input.requestId, characters: text.length, digest: digest(text) });
    if (permit === 'duplicate') return status(409, 'voice_request_already_reserved');
    if (permit === 'limit') return status(429, 'voice_limit');
    const admitted = typeof permit === 'string' ? /^accepted:(\d{13})$/.exec(permit) : null;
    if (!admitted) return status(403, 'voice_not_enabled');
    const notAfter = Number(admitted[1]);

    // A committed reservation stays debited on timeout or disconnect. Replaying it never submits to the provider again.
    const timeout = Math.min(providerTime(), notAfter - Date.now());
    if (timeout < 1000) return status(503, 'voice_unavailable');
    const audio = await voice.synthesize({ text, signal: AbortSignal.timeout(timeout), notAfter });
    const parts = [];
    let size = 0;
    for await (const part of audio.body) {
      size += part.byteLength;
      if (size > maxAudioBytes) return status(413, 'voice_too_long');
      parts.push(part);
    }
    if (!size) return status(502, 'voice_empty');
    return {
      statusCode: 200, isBase64Encoded: true, body: Buffer.concat(parts).toString('base64'),
      headers: { ...headers, 'Content-Type': 'audio/mpeg' },
    };
  } catch (error) {
    if (error?.status === 413) return status(413, 'voice_too_long');
    return error?.status === 429 ? status(429, 'voice_limit') : status(503, 'voice_unavailable');
  }
}
