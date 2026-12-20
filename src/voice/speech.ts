import { stripMarkdown, type SpeechBackend } from "./profile";

export type SpeechState = {
  status: "idle" | "loading" | "speaking" | "paused";
  backend: SpeechBackend | null;
  text: string;
  error?: string;
  owner?: symbol;
};

const unavailable = "Alijah PAIGE is unavailable right now.";
const failed = "Audio couldn’t play. Check your sound settings and try again.";

export class SpeechEngine {
  private state: SpeechState = { status: "idle", backend: null, text: "" };
  private listeners = new Set<(s: SpeechState) => void>();
  private audio?: HTMLAudioElement;
  private request?: AbortController;
  private generation = 0;

  subscribe(fn: (s: SpeechState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }
  private set(state: SpeechState) {
    this.state = state;
    this.listeners.forEach(fn => fn(state));
  }
  get current() { return this.state; }
  static deviceSupported() {
    return typeof window !== "undefined" && !!window.speechSynthesis && !!window.SpeechSynthesisUtterance;
  }
  speak(text: string, opts: { backend: SpeechBackend; rate?: number; voiceURI?: string | null; owner?: symbol }) {
    this.stop();
    const id = this.generation;
    const clean = stripMarkdown(text);
    const { backend, rate = 1, owner } = opts;
    const finish = (error?: string) => {
      if (id !== this.generation) return;
      this.stop();
      if (error) this.set({ status: "idle", backend, text: clean, error, owner });
    };
    const started = () => {
      if (id === this.generation) this.set({ status: "speaking", backend, text: clean, owner });
    };
    if (!clean) return finish("There’s no readable text in this message.");
    this.set({ status: "loading", backend, text: clean, owner });
    if (backend === "device") {
      if (!SpeechEngine.deviceSupported()) return finish("Device speech is unavailable in this browser.");
      try {
        const u = new SpeechSynthesisUtterance(clean);
        u.rate = rate;
        const voice = window.speechSynthesis.getVoices().find(v => v.voiceURI === opts.voiceURI);
        if (voice) u.voice = voice;
        u.onstart = started;
        u.onend = () => finish();
        u.onerror = () => finish(failed);
        window.speechSynthesis.speak(u);
      } catch { finish(failed); }
      return;
    }
    if (backend !== "elevenlabs") return finish(unavailable);
    if (clean.length > 2000) return finish("This reply exceeds the 2,000 character voice limit.");
    const controller = this.request = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 20000);
    void (async () => {
      try {
        const response = await fetch("/api/ask-owner/auth/voice", {
          method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: clean }), signal: controller.signal,
        });
        if (response.status === 401) return finish("Sign in again to use Alijah PAIGE.");
        if (response.status === 429) return finish("Voice limit reached. Try again later.");
        if (!response.ok || !/^audio\/mpeg\b/i.test(response.headers.get("content-type") ?? "")) return finish(unavailable);
        const blob = await response.blob();
        if (id !== this.generation) return;
        if (!blob.size) return finish(failed);
        const audio = this.audio = new Audio();
        audio.onplaying = started;
        audio.onended = () => finish();
        audio.onerror = () => finish(failed);
        audio.src = URL.createObjectURL(blob);
        audio.playbackRate = rate;
        await audio.play();
      } catch { finish(failed); }
      finally { window.clearTimeout(timer); }
    })();
  }
  pause() {
    if (this.state.status !== "speaking") return;
    if (this.audio) this.audio.pause();
    else window.speechSynthesis.pause();
    this.set({ ...this.state, status: "paused" });
  }
  resume() {
    if (this.state.status !== "paused") return;
    if (this.audio) {
      const audio = this.audio;
      void audio.play().catch(() => {
        if (audio === this.audio) audio.onerror?.(new Event("error"));
      });
    } else {
      window.speechSynthesis.resume();
      this.set({ ...this.state, status: "speaking" });
    }
  }
  stop() {
    this.generation++;
    this.request?.abort();
    this.request = undefined;
    if (this.audio) {
      this.audio.pause();
      URL.revokeObjectURL(this.audio.src);
      this.audio = undefined;
    }
    if (this.state.backend === "device" && SpeechEngine.deviceSupported()) window.speechSynthesis.cancel();
    this.set({ status: "idle", backend: null, text: "" });
  }
}
export const sharedSpeech = new SpeechEngine();
