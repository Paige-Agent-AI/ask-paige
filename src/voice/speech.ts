import { stripMarkdown, type SpeechBackend } from "./profile";

export type SpeechState = { status: "idle" | "speaking" | "paused"; backend: SpeechBackend | null; text: string };

/** Provider-independent speaking seam. ElevenLabs (Alijah PAIGE) is the official
 * backend once server custody + budget are approved; until then the engine honestly
 * reports unavailable and offers an explicitly-labelled optional device voice or a
 * silent simulated mode for verification. No silent substitution.
 */
export class SpeechEngine {
  private state: SpeechState = { status: "idle", backend: null, text: "" };
  private listeners = new Set<(s: SpeechState) => void>();
  private simTimer: number | null = null;
  private simRemaining = 0;
  private simStarted = 0;

  subscribe(fn: (s: SpeechState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }
  private set(status: SpeechState["status"], backend: SpeechBackend | null, text = this.state.text) {
    this.state = { status, backend, text: status === "idle" ? "" : text };
    this.listeners.forEach((fn) => fn(this.state));
  }
  get current(): SpeechState { return this.state; }

  static deviceSupported(): boolean { return typeof window !== "undefined" && "speechSynthesis" in window; }

  speak(text: string, opts: { backend: SpeechBackend; rate?: number; voiceURI?: string }) {
    this.stop();
    const clean = stripMarkdown(text);
    if (!clean) return;
    const rate = opts.rate ?? 1;
    if (opts.backend === "device" && SpeechEngine.deviceSupported()) {
      const u = new SpeechSynthesisUtterance(clean);
      u.rate = rate;
      if (opts.voiceURI) {
        const v = window.speechSynthesis.getVoices().find((x) => x.voiceURI === opts.voiceURI);
        if (v) u.voice = v;
      }
      u.onend = () => this.set("idle", null);
      u.onerror = () => this.set("idle", null);
      this.set("speaking", "device", clean);
      window.speechSynthesis.speak(u);
      return;
    }
    if (opts.backend === "simulated") {
      const ms = Math.min(20000, Math.max(1200, clean.length * 45)) / rate;
      this.simRemaining = ms;
      this.simStarted = Date.now();
      this.set("speaking", "simulated", clean);
      this.simTimer = window.setTimeout(() => this.set("idle", null), ms);
      return;
    }
    // ElevenLabs not yet provisioned: honest unavailable, no audio, no substitution.
    this.set("idle", null);
  }

  pause() {
    if (this.state.backend === "device" && SpeechEngine.deviceSupported()) { window.speechSynthesis.pause(); this.set("paused", "device"); }
    else if (this.state.backend === "simulated" && this.simTimer !== null) {
      window.clearTimeout(this.simTimer); this.simTimer = null;
      this.simRemaining -= Date.now() - this.simStarted;
      this.set("paused", "simulated");
    }
  }
  resume() {
    if (this.state.backend === "device" && SpeechEngine.deviceSupported()) { window.speechSynthesis.resume(); this.set("speaking", "device"); }
    else if (this.state.backend === "simulated" && this.simTimer === null && this.simRemaining > 0) {
      this.simStarted = Date.now();
      this.set("speaking", "simulated");
      this.simTimer = window.setTimeout(() => this.set("idle", null), this.simRemaining);
    }
  }
  stop() {
    if (this.simTimer !== null) { window.clearTimeout(this.simTimer); this.simTimer = null; }
    if (SpeechEngine.deviceSupported()) window.speechSynthesis.cancel();
    this.set("idle", null);
  }
}

export const sharedSpeech = new SpeechEngine();