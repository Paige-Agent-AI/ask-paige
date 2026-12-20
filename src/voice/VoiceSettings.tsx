import { useEffect, useState } from "react";
import { PAIGE_VOICE } from "./profile";
import { readVoicePrefs, writeVoicePrefs, type VoicePrefs } from "./prefs";
import { sharedSpeech, SpeechEngine } from "./speech";
import { Button } from "../components/Button";

const sample = "Hello, I’m PAIGE. This is how I’ll sound when we talk.";

export function VoiceSettings() {
  const [prefs, setPrefs] = useState<VoicePrefs>(readVoicePrefs);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [owner] = useState(() => Symbol());
  const [state, setState] = useState(sharedSpeech.current);
  useEffect(() => {
    const off = sharedSpeech.subscribe(setState);
    return () => { off(); if (sharedSpeech.current.owner === owner) sharedSpeech.stop(); };
  }, [owner]);
  useEffect(() => {
    if (!SpeechEngine.deviceSupported()) return;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, []);
  const update = (change: Partial<VoicePrefs>) => {
    const next = { ...prefs, ...change };
    setPrefs(next);
    writeVoicePrefs(next);
    if (sharedSpeech.current.owner === owner) sharedSpeech.setRate(next.rate);
  };
  const active = state.owner === owner && state.status !== "idle";

  return (
    <section className="settings-section settings-voice-panel" aria-labelledby="settings-voice">
      <div className="settings-section-title">
        <h2 id="settings-voice">Voice</h2>
        <p>{PAIGE_VOICE.name} is Ask PAIGE’s official voice. Playback sends the selected reply to ElevenLabs.</p>
      </div>
      <div className="settings-row">
        <span className="settings-row-label">Voice preview</span>
        <div className="settings-row-controls">
          {!active && <Button size="sm" variant="secondary" onClick={() => sharedSpeech.speak(sample, { ...prefs, owner, preview: true })}>Play Alijah sample</Button>}
          {active && state.status === "speaking" && <Button size="sm" variant="secondary" onClick={() => sharedSpeech.pause()}>Pause sample</Button>}
          {active && state.status === "paused" && <Button size="sm" variant="secondary" onClick={() => sharedSpeech.resume()}>Resume sample</Button>}
          {active && <Button size="sm" variant="ghost" onClick={() => sharedSpeech.stop()}>Stop sample</Button>}
        </div>
      </div>
      {state.owner === owner && (active || state.error) && <p className="settings-note" role="status">
        {state.error ?? (state.status === "loading" ? "Preparing audio…" : state.status === "paused" ? "Sample paused." : state.backend === "device" ? "Playing device voice." : "Playing Alijah PAIGE.")}
      </p>}
      <div className="settings-row">
        <label className="settings-row-label" htmlFor="voice-playback-rate">Playback speed</label>
        <input id="voice-playback-rate" type="range" min={0.5} max={2} step={0.1} value={prefs.rate}
          onChange={(event) => update({ rate: Number(event.target.value) })} aria-valuetext={prefs.rate.toFixed(1) + " times"} />
        <span className="settings-row-value">{prefs.rate.toFixed(1)}×</span>
      </div>
      <div className="settings-row">
        <span className="settings-row-label">Automatically speak new replies</span>
        <Button size="sm" variant={prefs.autoSpeak ? "primary" : "ghost"} aria-pressed={prefs.autoSpeak}
          aria-label="Automatically speak new replies" onClick={() => update({ autoSpeak: !prefs.autoSpeak })}>{prefs.autoSpeak ? "On" : "Off"}</Button>
      </div>
      {SpeechEngine.deviceSupported() && <details className="settings-note">
        <summary>Optional device voice</summary>
        <div className="settings-row">
          <label className="settings-row-label" htmlFor="device-voice">Device voice</label>
          <select id="device-voice" className="settings-select" value={prefs.voiceURI ?? ""}
            onChange={(event) => update({ voiceURI: event.target.value || null })}>
            <option value="">System default</option>
            {voices.map((voice) => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} ({voice.lang})</option>)}
          </select>
          <Button size="sm" variant="secondary" disabled={active}
            onClick={() => sharedSpeech.speak(sample, { ...prefs, owner, backend: "device" })}>Try device voice</Button>
        </div>
      </details>}
    </section>
  );
}
