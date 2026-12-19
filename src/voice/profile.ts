/** Public PAIGE voice profile. The official speaking voice is Alijah PAIGE
 * (ElevenLabs). The provider reference is server-resolved; the browser never
 * holds credentials. Changing the intelligence provider never changes this voice.
 */
export const PAIGE_VOICE = Object.freeze({
  name: "Alijah PAIGE",
  revision: "paige.voice.alijah.v1",
  provider: "elevenlabs" as const,
  // Public voice identifier (not a secret). Synthesis requires server-side custody.
  providerVoiceRef: "yTAx29wOgRVdyu9qE2Kt",
  supersedes: "Jessica",
});

export type SpeechBackend = "elevenlabs" | "device" | "simulated";

export function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " (code omitted) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_]{1,3}([^*_]+)[*_]{1,3}/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\|/g, ", ")
    .replace(/-{3,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}