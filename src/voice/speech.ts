import { stripMarkdown, type SpeechBackend } from "./profile";

export type SpeechState = {
  status: "idle" | "loading" | "speaking" | "paused";
  backend: SpeechBackend | null;
  text: string;
  error?: string;
  owner?: symbol;
  completed?: boolean;
};

const unavailable = "Alijah PAIGE is unavailable right now.";
const failed = "Audio couldn’t play. Check your sound settings and try again.";

export class SpeechEngine {
  private state: SpeechState = { status: "idle", backend: null, text: "" };
  private listeners = new Set<(s: SpeechState) => void>();
  private audio?: HTMLAudioElement;
  private replay?: { owner: symbol; text: string; preview: boolean; blob: Blob };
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
  speak(text: string, opts: { backend?: SpeechBackend; rate?: number; voiceURI?: string | null; owner?: symbol; preview?: boolean; intent?: string }) {
    const clean = stripMarkdown(text);
    if (this.state.status === "loading" && this.state.owner === opts.owner && this.state.text === clean) return;
    this.stop();
    const id = this.generation;
    const { backend = "elevenlabs", rate = 1, owner } = opts;
    const finish = (error?: string, completed = false) => {
      if (id !== this.generation) return;
      this.release();
      this.set({ status: "idle", backend, text: "", error, owner, completed });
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
        u.onend = () => finish(undefined, true);
        u.onerror = () => finish(failed);
        window.speechSynthesis.speak(u);
      } catch { finish(failed); }
      return;
    }
    if (backend !== "elevenlabs") return finish(unavailable);
    if (clean.length > 2000) return finish("This reply exceeds the 2,000 character voice limit.");
    const preview = opts.preview === true;
    const canReplay = owner !== undefined && opts.intent === undefined;
    const play = async (blob: Blob) => {
      try {
        const audio = this.audio = new Audio();
        audio.onplaying = () => {
          if (id !== this.generation || audio.paused) return;
          if (canReplay) this.replay = { owner, text: clean, preview, blob };
          started();
        };
        audio.onended = () => finish(undefined, true);
        audio.onerror = () => {
          if (this.replay?.blob === blob) this.replay = undefined;
          finish(failed);
        };
        audio.src = URL.createObjectURL(blob);
        audio.playbackRate = rate;
        await audio.play();
      } catch (error) {
        if (id !== this.generation) return;
        if (error instanceof DOMException && error.name === "NotAllowedError") {
          this.set({ status: "paused", backend, text: clean, owner, error: "Select Play to hear this reply." });
        } else finish(failed);
      }
    };
    // Keep only the last successfully played manual clip in this workspace's memory.
    const replay = this.replay;
    if (canReplay && replay?.owner === owner && replay.text === clean && replay.preview === preview) {
      void play(replay.blob);
      return;
    }
    const controller = this.request = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 20000);
    void (async () => {
      try {
        const requestId = opts.intent ?? crypto.randomUUID();
        const body = JSON.stringify(preview ? { kind: "preview", requestId } : { kind: "message", text: clean, requestId });
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
        const checksum = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        const response = await fetch("/api/ask-owner/auth/voice", {
          method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
          headers: { "Content-Type": "application/json", "x-ask-voice-payload-sha256": checksum }, body,
          signal: controller.signal,
        });
        if (id !== this.generation) return;
        if (response.status === 401 || response.status === 403) this.replay = undefined;
        if (response.status === 401) return finish("Sign in again to use Alijah PAIGE.");
        if (response.status === 403) return finish("Alijah PAIGE isn’t enabled for this account.");
        if (response.status === 409) return finish("This voice request was already processed or could not be confirmed. You can continue in chat.");
        if (response.status === 429) return finish("Voice usage limit reached. Try again later.");
        if (response.status === 503 || response.status === 404) return finish("Alijah PAIGE isn’t available for playback right now. You can keep reading or try again later.");
        if (!response.ok || !/^audio\/mpeg\b/i.test(response.headers.get("content-type") ?? "")) return finish(unavailable);
        const blob = await response.blob();
        if (id !== this.generation) return;
        if (!blob.size || blob.size > 4_000_000) return finish(failed);
        await play(blob);
      } catch {
        finish(controller.signal.aborted ? "Voice playback timed out. You can keep reading in chat." :
          "Couldn’t reach the voice service. You can keep reading in chat.");
      }
      finally {
        window.clearTimeout(timer);
        if (this.request === controller) this.request = undefined;
      }
    })();
  }
  pause() {
    if (this.state.status !== "speaking") return;
    if (this.audio) this.audio.pause();
    else window.speechSynthesis.pause();
    this.set({ ...this.state, status: "paused", error: undefined });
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
      this.set({ ...this.state, status: "speaking", error: undefined });
    }
  }
  setRate(rate: number) {
    if (this.audio && Number.isFinite(rate) && rate >= 0.5 && rate <= 2) this.audio.playbackRate = rate;
  }
  private release() {
    this.generation++;
    this.request?.abort();
    this.request = undefined;
    if (this.audio) {
      const audio = this.audio;
      this.audio = undefined;
      audio.onplaying = audio.onended = audio.onerror = null;
      audio.pause();
      URL.revokeObjectURL(audio.src);
      audio.removeAttribute("src");
      audio.load();
    }
    if (this.state.backend === "device" && SpeechEngine.deviceSupported()) window.speechSynthesis.cancel();
  }
  stop() {
    this.release();
    this.set({ status: "idle", backend: null, text: "" });
  }
  reset() {
    this.replay = undefined;
    this.stop();
  }
}
export const sharedSpeech = new SpeechEngine();
