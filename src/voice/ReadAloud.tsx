import { useEffect, useState } from "react";
import { sharedSpeech, SpeechEngine } from "./speech";
import { readVoicePrefs } from "./prefs";
import { SpeakerIcon, SpeakerOffIcon } from "../components/Icons";

/** Per-message Read Aloud with play / pause / resume / stop. Official backend is
 * ElevenLabs Alijah PAIGE; when not yet provisioned it honestly says so and points to
 * the optional, clearly-labelled device voice in Settings. No silent substitution.
 */
export function ReadAloud({ text }: { text: string }) {
  const [state, setState] = useState(sharedSpeech.current);
  const [owner] = useState(() => Symbol());
  useEffect(() => {
    const unsubscribe = sharedSpeech.subscribe(setState);
    return () => {
      unsubscribe();
      if (sharedSpeech.current.owner === owner) sharedSpeech.stop();
    };
  }, [owner]);
  const active = state.owner === owner && state.status !== "idle";
  const note = state.owner === owner ? state.error : undefined;

  const play = () => sharedSpeech.speak(text, { ...readVoicePrefs(), owner });

  return (
    <span className="ask-readaloud">
      {!active && (
        <button type="button" className="ask-action" onClick={play} title="Read aloud" aria-label="Read aloud">
          <SpeakerIcon width={15} height={15} aria-hidden />
        </button>
      )}
      {active && state.status === "speaking" && (
        <button type="button" className="ask-action on" onClick={() => sharedSpeech.pause()} title="Pause" aria-label="Pause reading">
          <SpeakerOffIcon width={15} height={15} aria-hidden />
        </button>
      )}
      {active && state.status === "paused" && (
        <button type="button" className="ask-action on" onClick={() => sharedSpeech.resume()} title="Resume" aria-label="Resume reading">
          <SpeakerIcon width={15} height={15} aria-hidden />
        </button>
      )}
      {active && (
        <button type="button" className="ask-action" onClick={() => sharedSpeech.stop()} title="Stop" aria-label="Stop reading">
          <span className="ask-stop-glyph" aria-hidden="true" />
        </button>
      )}
      {active && <span className="ask-readaloud-backend">{state.status === "loading" ? "Preparing audio…" : state.backend === "device" ? "Device voice" : "Alijah PAIGE"}</span>}
      {note && <span className="ask-reply-feedback" role="status">{note}
        {state.backend === "elevenlabs" && SpeechEngine.deviceSupported() && (
          <button type="button" className="ask-action ask-device-once" onClick={() => sharedSpeech.speak(text, { ...readVoicePrefs(), backend: "device", owner })}>Use device voice once</button>
        )}
      </span>}
    </span>
  );
}