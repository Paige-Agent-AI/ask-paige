import { useEffect, useState } from "react";
import { PAIGE_VOICE } from "./profile";
import { readVoicePrefs, writeVoicePrefs, type VoicePrefs } from "./prefs";
import { sharedSpeech, SpeechEngine } from "./speech";
import { Button } from "../components/Button";

/** Voice settings: official Alijah PAIGE (ElevenLabs) is the speaking voice.
 * Until server custody + budget are approved it is honestly shown as not connected;
 * an optional, clearly-labelled device voice or silent simulated mode is offered.
 */
export function VoiceSettings() {
  const [prefs, setPrefs] = useState<VoicePrefs>(readVoicePrefs);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (!SpeechEngine.deviceSupported()) return;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, []);
  const update = (p: Partial<VoicePrefs>) => { const next = { ...prefs, ...p }; setPrefs(next); writeVoicePrefs(next); };

  const doPreview = () => {
    const sample = "Hello, I'm PAIGE. This is how I'll sound when we talk.";
    setPreview(prefs.backend === "elevenlabs" ? "The official Alijah PAIGE voice isn’t connected yet. Preview uses the selected fallback." : "");
    sharedSpeech.speak(sample, { backend: prefs.backend === "elevenlabs" ? "simulated" : prefs.backend, rate: prefs.rate, voiceURI: prefs.voiceURI ?? undefined });
  };

  return (
    <section className="settings-section" aria-labelledby="settings-voice">
      <div className="settings-section-title">
        <h2 id="settings-voice">Voice</h2>
        <p>PAIGE’s official speaking voice is {PAIGE_VOICE.name} (ElevenLabs). Intelligence stays on OpenRouter Free Auto regardless of voice.</p>
      </div>
      <div className="settings-row">
        <span className="settings-row-label">Official voice</span>
        <span className="settings-row-value">{PAIGE_VOICE.name} · {PAIGE_VOICE.revision}</span>
      </div>
      <div className="settings-row">
        <span className="settings-row-label">Connection</span>
        <span className="settings-row-value">Not connected yet — awaiting secure credential + voice budget approval. No paid synthesis occurs until approved.</span>
      </div>
      <div className="settings-row">
        <span className="settings-row-label">Playback backend</span>
        <span className="settings-row-controls">
          <Button size="sm" variant={prefs.backend === "elevenlabs" ? "primary" : "ghost"} aria-pressed={prefs.backend === "elevenlabs"} onClick={() => update({ backend: "elevenlabs" })}>Alijah PAIGE</Button>
          <Button size="sm" variant={prefs.backend === "device" ? "primary" : "ghost"} aria-pressed={prefs.backend === "device"} onClick={() => update({ backend: "device" })}>Device voice (optional)</Button>
          <Button size="sm" variant={prefs.backend === "simulated" ? "primary" : "ghost"} aria-pressed={prefs.backend === "simulated"} onClick={() => update({ backend: "simulated" })}>Simulated (silent)</Button>
        </span>
      </div>
      {prefs.backend === "device" && (
        <div className="settings-row">
          <span className="settings-row-label">Device voice</span>
          <select className="settings-select" value={prefs.voiceURI ?? ""} onChange={(e) => update({ voiceURI: e.target.value || null })} aria-label="Device voice">
            <option value="">System default</option>
            {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
          </select>
        </div>
      )}
      <div className="settings-row">
        <span className="settings-row-label">Playback speed</span>
        <input type="range" min={0.5} max={2} step={0.1} value={prefs.rate} onChange={(e) => update({ rate: Number(e.target.value) })} aria-label="Playback speed" />
        <span className="settings-row-value">{prefs.rate.toFixed(1)}×</span>
      </div>
      <div className="settings-row">
        <span className="settings-row-label">Automatically speak replies</span>
        <Button size="sm" variant={prefs.autoSpeak ? "primary" : "ghost"} aria-pressed={prefs.autoSpeak} onClick={() => update({ autoSpeak: !prefs.autoSpeak })}>{prefs.autoSpeak ? "On" : "Off"}</Button>
      </div>
      <div className="settings-row">
        <span className="settings-row-label">Preview</span>
        <Button size="sm" variant="secondary" onClick={doPreview}>Play sample</Button>
        <Button size="sm" variant="ghost" onClick={() => sharedSpeech.stop()}>Stop</Button>
      </div>
      {preview && <p className="settings-note" role="status">{preview}</p>}
      <p className="settings-note">Microphone is only activated after you explicitly enable it in a voice conversation. No audio is recorded or retained without consent.</p>
    </section>
  );
}