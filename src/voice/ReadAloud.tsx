import { useEffect, useState, type KeyboardEvent } from "react";
import { sharedSpeech, SpeechEngine } from "./speech";
import { readVoicePrefs } from "./prefs";
import { SpeakerIcon, SpeakerOffIcon } from "../components/Icons";

/** Per-message Read Aloud with play / pause / resume / stop. Official backend is
 * ElevenLabs Alijah PAIGE; when not yet provisioned it honestly says so and points to
 * the optional, clearly-labelled device voice in Settings. No silent substitution.
 */
export function ReadAloud({ text, playbackOwner }: { text: string; playbackOwner?: symbol }) {
  const [state, setState] = useState(sharedSpeech.current);
  const [localOwner] = useState(() => Symbol());
  const owner = playbackOwner ?? localOwner;
  useEffect(() => {
    const unsubscribe = sharedSpeech.subscribe(setState);
    return () => {
      unsubscribe();
      if (!playbackOwner && sharedSpeech.current.owner === owner) sharedSpeech.stop();
    };
  }, [owner, playbackOwner]);
  const active = state.owner === owner && state.status !== "idle";
  const note = !active && state.owner === owner ? state.error : undefined;

  const play = () => sharedSpeech.speak(text, { ...readVoicePrefs(), owner });
  const phase = active ? state.status : "idle";
  const control = phase === "speaking" ? { label: "Pause reading", act: () => sharedSpeech.pause() }
    : phase === "paused" ? { label: "Resume reading", act: () => sharedSpeech.resume() }
      : { label: phase === "loading" ? "Preparing audio" : "Read aloud", act: play };

  const stopOnEscape = (event: KeyboardEvent) => {
    if (active && event.key === "Escape") { event.stopPropagation(); sharedSpeech.stop(); }
  };
  return (
    <span className="ask-readaloud" onKeyDown={stopOnEscape}>
      <button type="button" className={active ? "ask-action on" : "ask-action"}
        onClick={phase === "loading" ? undefined : control.act} title={control.label}
        aria-label={control.label} aria-disabled={phase === "loading" || undefined}>
        {phase === "speaking" ? <SpeakerOffIcon width={15} height={15} aria-hidden /> : <SpeakerIcon width={15} height={15} aria-hidden />}
      </button>
      {active && (
        <button type="button" className="ask-action" onClick={() => sharedSpeech.stop()} title="Stop" aria-label="Stop reading">
          <span className="ask-stop-glyph" aria-hidden="true" />
        </button>
      )}
      {active && <span className="ask-readaloud-backend">{state.status === "loading" ? "Preparing audio…" : state.backend === "device" ? "Device voice" : "Alijah PAIGE"}</span>}
      {active && state.error && <span className="ask-reply-feedback" role="status">{state.error}</span>}
      {note && <span className="ask-reply-feedback" role="status">{note}
        {state.backend === "elevenlabs" && SpeechEngine.deviceSupported() && (
          <button type="button" className="ask-action ask-device-once" onClick={() => sharedSpeech.speak(text, { ...readVoicePrefs(), backend: "device", owner })}>Use device voice once</button>
        )}
      </span>}
    </span>
  );
}
