/** Server-side ElevenLabs transport for the official PAIGE voice (Alijah PAIGE).
 * FAIL-CLOSED: the API key is read at call time from server custody only; absent key
 * throws NeedsConfigError — never fake audio, never a browser-exposed secret.
 * Reuses the published PAIGE pattern (Paige-Agent-AI _shared/elevenlabs.ts) independently;
 * no dependency on the original Supabase deployment.
 */
import { streamDialogue } from './dialogue.mjs';

export const APPROVED_PAIGE_VOICE_ID = "yTAx29wOgRVdyu9qE2Kt"; // Alijah PAIGE (supersedes Jessica)
const turbo = "eleven_v4_turbo";
export const APPROVED_MODELS = ["eleven_v3_conversational", "eleven_v3", "eleven_v4", turbo];
// Preserve headroom for other users of the shared subscription before every dispatch.
const sharedCreditReserve = 30_000;

export class NeedsConfigError extends Error {
  constructor(code) { super(`needs_config:${code}`); this.code = code; }
}

export function resolveModel(configured) {
  const m = (configured ?? "").trim() || "eleven_v3";
  return APPROVED_MODELS.includes(m) ? m : null;
}

export async function requireIncludedVoiceCredits({ key, characters, signal, fetchImpl = fetch }) {
  if (!key) throw new NeedsConfigError("elevenlabs");
  const response = await fetchImpl("https://api.elevenlabs.io/v1/user/subscription", {
    headers: { "xi-api-key": key, accept: "application/json" },
    redirect: "error",
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new NeedsConfigError("elevenlabs:subscription_unavailable");
  const plan = await response.json();
  // The included limit is separate from the provider's maximum or prepaid balance.
  const { character_limit: included, character_count: used } = plan;
  if (plan.status !== "active" || !Number.isSafeInteger(included) || !Number.isSafeInteger(used) || used < 0) {
    throw new NeedsConfigError("elevenlabs:subscription_unavailable");
  }
  if (included - used < sharedCreditReserve + characters) {
    throw Object.assign(new Error("Included voice credit floor reached"), { status: 429 });
  }
}

export function createElevenLabsTts({ env = process.env, fetchImpl = fetch, retention = 'zero-retention', connect } = {}) {
  if (!['zero-retention', 'standard'].includes(retention)) throw new NeedsConfigError('elevenlabs:retention_policy');
  const key = () => {
    const k = env.ELEVENLABS_API_KEY;
    if (!k) throw new NeedsConfigError("elevenlabs");
    return k;
  };
  return async function speak({ text, voiceId = APPROVED_PAIGE_VOICE_ID, modelId, signal, notAfter }) {
    if (signal?.aborted) throw new DOMException("Speech cancelled", "AbortError");
    if (voiceId !== APPROVED_PAIGE_VOICE_ID) throw new NeedsConfigError("elevenlabs:approved_voice");
    const model = resolveModel(modelId ?? env.ELEVENLABS_MODEL);
    if (!model) throw new NeedsConfigError("elevenlabs:approved_model");
    if (!String(text ?? "").trim()) throw new Error("mouth_empty_text");
    const logging = retention === 'standard' ? 'true' : 'false';
    if (model === turbo) return streamDialogue({ voiceId, key: key(), text, logging, signal, notAfter, connect });
    const resp = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?enable_logging=${logging}&output_format=mp3_44100_128`, {
      method: "POST",
      redirect: 'error',
      headers: { "xi-api-key": key(), "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: model }),
      signal,
    });
    if (resp.status === 429) throw Object.assign(new Error("Voice limit"), { status: 429 });
    if (!resp.ok) throw new Error(`ElevenLabs HTTP ${resp.status}`); // status only; never echo text
    if (!/^audio\/(mpeg|mp3)(?:;|$)/i.test(resp.headers.get("content-type") ?? "")) {
      await resp.body?.cancel().catch(() => {});
      throw new Error("ElevenLabs: unsupported audio response");
    }
    return resp;
  };
}

/** Read-only account/voice verification (no synthesis, no paid consumption). */
export async function verifyVoice({ env = process.env, fetchImpl = fetch } = {}) {
  const k = env.ELEVENLABS_API_KEY;
  if (!k) return { configured: false };
  const headers = { "xi-api-key": k };
  const [voice, sub] = await Promise.all([
    fetchImpl(`https://api.elevenlabs.io/v1/voices/${APPROVED_PAIGE_VOICE_ID}`, { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetchImpl("https://api.elevenlabs.io/v1/user/subscription", { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  return {
    configured: true,
    voiceAvailable: !!voice,
    voiceName: voice?.name ?? null,
    models: voice?.high_quality_base_model_ids ?? voice?.available_models ?? null,
    characterLimit: sub?.character_limit ?? null,
    characterCount: sub?.character_count ?? null,
  };
}
