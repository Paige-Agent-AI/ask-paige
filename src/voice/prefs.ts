import { readOwnerAccount } from "../ownerSession";

export type VoicePrefs = { rate: number; voiceURI: string | null; autoSpeak: boolean };
const key = () => `paige.voice.v2.${readOwnerAccount() ?? "local"}`;

export function readVoicePrefs(): VoicePrefs {
  try {
    const p = JSON.parse(localStorage.getItem(key()) ?? "null") as Partial<VoicePrefs> | null;
    if (p && typeof p === "object") {
      return {
        rate: typeof p.rate === "number" && p.rate >= 0.5 && p.rate <= 2 ? p.rate : 1,
        voiceURI: typeof p.voiceURI === "string" ? p.voiceURI : null,
        autoSpeak: p.autoSpeak === true,
      };
    }
  } catch { /* fall through */ }
  return { rate: 1, voiceURI: null, autoSpeak: false };
}
export function writeVoicePrefs(p: VoicePrefs) {
  try { localStorage.setItem(key(), JSON.stringify(p)); } catch { /* local-only */ }
}
