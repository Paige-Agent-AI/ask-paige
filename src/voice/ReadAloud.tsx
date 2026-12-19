import { useEffect, useState } from "react";
import { sharedSpeech } from "./speech";
import { readVoicePrefs } from "./prefs";
import { stripMarkdown } from "./profile";
import { SpeakerIcon, SpeakerOffIcon } from "../components/Icons";

/** Per-message Read Aloud with play / pause / resume / stop. Official backend is
 * ElevenLabs Alijah PAIGE; when not yet provisioned it honestly says so and points to
 * the optional, clearly-labelled device voice in Settings. No silent substitution.
 */
export function ReadAloud({ text }: { text: string }) {
  const [state, setState] = useState(sharedSpeech.current);
  const [note, setNote] = useState("");
  useEffect(() => sharedSpeech.subscribe(setState), []);
  const clean = stripMarkdown(text);
  const active = state.text === clean && state.status !== "idle";

  const play = () => {
    const prefs = readVoicePrefs();
    setNote("");
    sharedSpeech.speak(text, { backend: prefs.backend, rate: prefs.rate, voiceURI: prefs.voiceURI ?? undefined });
    if (prefs.backend === "elevenlabs" && sharedSpeech.current.status === "idle") {
      setNote("The official Alijah PAIGE voice isn’t connected yet. Choose a device voice in Settings to listen now.");
    }
  };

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
      {active && <span className="ask-readaloud-backend">{state.backend === "device" ? "device voice" : state.backend === "simulated" ? "simulated" : "Alijah PAIGE"}</span>}
      {note && <span className="ask-reply-feedback" role="status">{note}</span>}
    </span>
  );
}