import type { SpeechBackend } from "./profile";

export type VoicePrefs = { backend: SpeechBackend; rate: number; voiceURI: string | null; autoSpeak: boolean };
const KEY = "paige.voice.v1";

export function readVoicePrefs(): VoicePrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<VoicePrefs> | null;
    if (p && typeof p === "object") {
      return {
        backend: p.backend === "device" || p.backend === "simulated" ? p.backend : "elevenlabs",
        rate: typeof p.rate === "number" && p.rate >= 0.5 && p.rate <= 2 ? p.rate : 1,
        voiceURI: typeof p.voiceURI === "string" ? p.voiceURI : null,
        autoSpeak: p.autoSpeak === true,
      };
    }
  } catch { /* fall through */ }
  return { backend: "elevenlabs", rate: 1, voiceURI: null, autoSpeak: false };
}
export function writeVoicePrefs(p: VoicePrefs) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* local-only */ }
}