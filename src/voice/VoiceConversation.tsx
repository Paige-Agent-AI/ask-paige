import { useEffect, useEffectEvent, useRef, useState } from "react";
import { sharedSpeech } from "./speech";
import { MicIcon, XIcon } from "../components/Icons";

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type Recognizer = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start: () => void; abort: () => void;
};
type RecognitionConstructor = new () => Recognizer;

export function VoiceConversation({ open, onClose, busy, owner, unavailable, onSend, onCancel }: {
  open: boolean;
  onClose: () => void;
  busy: boolean;
  owner: symbol;
  unavailable?: string;
  onSend: (text: string) => void;
  onCancel: () => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [muted, setMuted] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [error, setError] = useState("");
  const [playback, setPlayback] = useState(sharedSpeech.current);
  const dialog = useRef<HTMLDialogElement>(null);
  const mic = useRef<Recognizer | null>(null);
  const continueListening = useRef(false);
  const browser = window as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  const ownPlayback = playback.owner === owner;
  const speaking = ownPlayback && playback.status === "speaking";
  const audioReady = ownPlayback && playback.status === "paused";
  const preparing = ownPlayback && playback.status === "loading";

  const releaseMic = () => {
    if (mic.current) {
      mic.current.onresult = mic.current.onend = mic.current.onerror = null;
      try { mic.current.abort(); } catch { /* Browser may have ended the session. */ }
      mic.current = null;
    }
    setListening(false);
    setHeard("");
  };
  const stopPlayback = () => {
    if (sharedSpeech.current.owner === owner) sharedSpeech.stop();
  };

  function startListening() {
    if (!Recognition || mic.current || busy || muted || unavailable) return;
    const rec = new Recognition();
    mic.current = rec;
    rec.lang = navigator.language || "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (event) => {
      if (mic.current !== rec) return;
      const results = Array.from(event.results);
      const final = results.filter((result) => result.isFinal).map((result) => result[0].transcript).join(" ").trim();
      setHeard(final || results.map((result) => result[0].transcript).join(" ").trim());
      if (final) {
        releaseMic();
        onSend(final);
      }
    };
    rec.onend = () => { if (mic.current === rec) releaseMic(); };
    rec.onerror = (event) => {
      if (mic.current !== rec) return;
      continueListening.current = false;
      releaseMic();
      setError(event.error === "not-allowed" || event.error === "service-not-allowed"
        ? "Allow microphone access in your browser and try again, or continue in chat."
        : event.error === "no-speech"
          ? "I didn’t hear anything. Select Speak to try again."
          : "Speech recognition stopped. Try again or continue in chat.");
    };
    try { rec.start(); setError(""); setListening(true); }
    catch { releaseMic(); setError("Microphone access is unavailable. Check your browser and try again."); }
  }

  const followPlayback = useEffectEvent((state: typeof playback) => {
    setPlayback(state);
    if (state.completed && state.owner === owner && continueListening.current && enabled && !muted && !busy) startListening();
  });

  useEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    element.showModal();
    const off = sharedSpeech.subscribe(followPlayback);
    const suspend = () => {
      if (!document.hidden) return;
      continueListening.current = false;
      releaseMic();
      stopPlayback();
    };
    document.addEventListener("visibilitychange", suspend);
    return () => {
      off();
      document.removeEventListener("visibilitychange", suspend);
      continueListening.current = false;
      releaseMic();
      stopPlayback();
      element.close();
    };
  }, [open, owner]);

  const end = () => {
    continueListening.current = false;
    releaseMic();
    stopPlayback();
    setEnabled(false);
    setMuted(false);
    setError("");
    onClose();
  };
  const interrupt = () => {
    continueListening.current = false;
    releaseMic();
    stopPlayback();
    if (busy) onCancel();
  };
  const micAction = () => {
    if (listening) {
      continueListening.current = false;
      releaseMic();
      return;
    }
    setEnabled(true);
    continueListening.current = false;
    stopPlayback();
    continueListening.current = true;
    startListening();
  };

  const phase = listening ? "listening" : speaking ? "speaking" : busy || preparing ? "thinking" : "idle";
  const status = listening ? "Listening…" : speaking ? "PAIGE is speaking…" : busy ? "PAIGE is thinking…" :
    preparing ? "Preparing audio…" : audioReady ? "Playback is ready." : muted ? "Microphone muted" : "Microphone off";
  return (
    <dialog ref={dialog} className="voice-dialog" aria-labelledby="ask-voice-title"
      onCancel={(event) => { event.preventDefault(); end(); }}>
      <div className="voice-card">
        <header className="voice-head">
          <h2 className="voice-title" id="ask-voice-title">Voice conversation</h2>
          <button type="button" className="ask-action" onClick={end} aria-label="End voice conversation" title="End voice conversation"><XIcon width={16} height={16} aria-hidden /></button>
        </header>
        <div className={"voice-orb voice-" + phase} aria-hidden="true"><span /><span /><span /><span /><span /></div>
        <p className="voice-state" role="status">{status}</p>
        {(error || (ownPlayback && playback.error)) && <p className="voice-note" role="status">{error || playback.error}</p>}
        {heard && <p className="voice-heard">{heard}</p>}
        <div className="voice-controls">
          <button type="button" className="voice-primary" onClick={micAction} disabled={!Recognition || muted || busy || !!unavailable}>
            <MicIcon width={16} height={16} aria-hidden /> {listening ? "Stop listening" : enabled ? "Speak" : "Enable microphone"}
          </button>
          {enabled && <button type="button" className="voice-secondary" aria-pressed={muted} onClick={() => {
            continueListening.current = false;
            if (!muted) releaseMic();
            setMuted(!muted);
          }}>{muted ? "Unmute" : "Mute"}</button>}
          {(busy || speaking || preparing || audioReady) && <button type="button" className="voice-secondary" onClick={interrupt}>Interrupt</button>}
          {audioReady && <button type="button" className="voice-secondary" onClick={() => sharedSpeech.resume()}>Play reply</button>}
        </div>
        <p className="voice-note">{unavailable ?? (Recognition
          ? "Your browser may send microphone audio to its speech service. ElevenLabs receives reply text to speak as Alijah PAIGE. You can keep typing in this chat."
          : "This browser doesn’t support speech recognition. You can keep typing in chat.")}</p>
        <button type="button" className="voice-secondary" onClick={end}>Continue in chat</button>
      </div>
    </dialog>
  );
}
