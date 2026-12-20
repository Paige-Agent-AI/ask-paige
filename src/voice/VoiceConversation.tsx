import { useEffect, useRef, useState } from "react";
import { sharedSpeech } from "./speech";
import { readVoicePrefs } from "./prefs";
import { PAIGE_VOICE } from "./profile";
import { MicIcon, XIcon } from "../components/Icons";

type Phase = "idle" | "listening" | "thinking" | "speaking";

/** Dedicated voice conversation overlay. Turn-based (half-duplex): PAIGE listens,
 * thinks, then speaks; the user can interrupt at any time. Clearly distinguished
 * from simultaneous full-duplex. Hearing = interchangeable browser speech recognition;
 * speaking = the shared voice seam (Alijah PAIGE once provisioned); intelligence = the
 * existing OpenRouter Free Auto conversation. Transcript persists in the conversation.
 */
export function VoiceConversation({ open, onClose, busy, lastAssistant, onSend, onCancel }: {
  open: boolean;
  onClose: () => void;
  busy: boolean;
  lastAssistant: string | null;
  onSend: (text: string) => void;
  onCancel: () => void;
}) {
  const [consent, setConsent] = useState(false);
  const [muted, setMuted] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [heard, setHeard] = useState("");
  const recRef = useRef<{ stop: () => void } | null>(null);
  const spokenRef = useRef<string | null>(lastAssistant);
  const [error, setError] = useState("");
  const [owner] = useState(() => Symbol());

  type RecResult = { isFinal: boolean; 0: { transcript: string } };
  type RecCtor = new () => {
    lang: string; interimResults: boolean; continuous: boolean;
    onresult: ((e: { results: ArrayLike<RecResult> }) => void) | null;
    onend: (() => void) | null; onerror: (() => void) | null; start: () => void; stop: () => void;
  };
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  const Recognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;

  useEffect(() => {
    if (!open) { recRef.current?.stop(); sharedSpeech.stop(); setPhase("idle"); setConsent(false); }
  }, [open]);

  // Thinking while the model works; speak the completed reply.
  useEffect(() => {
    if (!open) { spokenRef.current = lastAssistant; return; }
    if (busy) { setPhase("thinking"); return; }
    if (lastAssistant && lastAssistant !== spokenRef.current) {
      spokenRef.current = lastAssistant;
      const prefs = readVoicePrefs();
      sharedSpeech.speak(lastAssistant, { ...prefs, owner });

    } else if (!busy) {
      setPhase((p) => (p === "thinking" ? "idle" : p));
    }
  }, [busy, lastAssistant, open, owner]);

  useEffect(() => sharedSpeech.subscribe((s) => {
    if (!open) return;
    setError(s.owner === owner ? s.error ?? "" : "");
    if (s.status === "loading") setPhase("thinking");
    if (s.status === "speaking") setPhase("speaking");
    else if (s.status === "idle") setPhase((p) => (p === "speaking" || p === "thinking" ? "idle" : p));
  }), [open, owner]);

  const listen = () => {
    if (!Recognition || muted) return;
    sharedSpeech.stop();
    const rec = new Recognition();
    rec.lang = navigator.language || "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (e) => {
      let interim = "", final = "";
      for (const r of Array.from(e.results)) { if (r.isFinal) final += r[0].transcript; else interim += r[0]?.transcript ?? ""; }
      setHeard(final || interim);
      if (final.trim()) { rec.stop(); onSend(final.trim()); setHeard(""); }
    };
    rec.onend = () => setPhase((p) => (p === "listening" ? "idle" : p));
    rec.onerror = () => setPhase((p) => (p === "listening" ? "idle" : p));
    recRef.current = rec;
    setPhase("listening");
    rec.start();
  };

  const interrupt = () => { sharedSpeech.stop(); onCancel(); setPhase("idle"); };

  if (!open) return null;
  return (
    <div className="voice-overlay" role="dialog" aria-label="Voice conversation with PAIGE">
      <div className="voice-card">
        <div className="voice-head">
          <span className="voice-title">Voice conversation</span>
          <span className="voice-mode">turn-based · {readVoicePrefs().backend === "device" ? "Device voice" : PAIGE_VOICE.name}</span>
          <button type="button" className="ask-action" onClick={onClose} aria-label="End voice conversation" title="End conversation"><XIcon width={16} height={16} aria-hidden /></button>
        </div>
        <div className={`voice-orb voice-${phase}`} aria-hidden="true">
          <span /><span /><span /><span /><span />
        </div>
        <p className="voice-state" role="status">
          {phase === "listening" ? "Listening…" : phase === "thinking" ? "PAIGE is thinking…" : phase === "speaking" ? "PAIGE is speaking…" : consent ? "Tap the microphone to speak" : "Microphone is off"}
        </p>
        {error && <p role="status">{error}</p>}
        {heard && <p className="voice-heard">“{heard}”</p>}
        <div className="voice-controls">
          {!consent ? (
            <button type="button" className="voice-primary" onClick={() => setConsent(true)}>Enable microphone</button>
          ) : (
            <>
              <button type="button" className={`voice-primary${phase === "listening" ? " on" : ""}`} onClick={listen} disabled={muted || busy} aria-label="Speak to PAIGE">
                <MicIcon width={16} height={16} aria-hidden /> {phase === "listening" ? "Listening…" : "Speak"}
              </button>
              <button type="button" className="voice-secondary" onClick={() => setMuted((m) => !m)} aria-pressed={muted}>{muted ? "Unmute" : "Mute"}</button>
              <button type="button" className="voice-secondary" onClick={interrupt}>Interrupt</button>
            </>
          )}
        </div>
        <p className="voice-note">Voice uses your browser’s speech recognition and the selected voice. Typed messages stay in the same conversation.</p>
      </div>
    </div>
  );
}