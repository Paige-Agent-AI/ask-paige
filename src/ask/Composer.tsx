import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowUpIcon, MicIcon, PaperclipIcon, PhoneIcon } from "../components/Icons";
import "./composer.css";

/**
 * The Stage 2A unified composer — one consistent surface for new and existing
 * conversations. Environment and project context sit above the input with the
 * single access truth; compact controls live below it; advanced preferences
 * stay in contextual menus.
 *
 * Honest capability mapping (owner rule: every label reflects real behavior):
 * - Working style = the existing plan/build execution modes, renamed for
 *   humans. No "automatic" option is presented because none is implemented.
 * - Conversation type, dictation and bulk input are Stage 2C/2D/2B contracts;
 *   the architecture leaves room for their controls without rendering them.
 *
 * Security invariants preserved verbatim: environment selection, project
 * selection and working style never expand authority; attachments remain
 * local references until the owner sends.
 */
export function Composer({
  hosted,
  topNode,
  paletteNode,
  chipsNode,
  menuNode,
  modelNode,
  menuTriggerNode,
  healthNode,
  routeLine,
  input,
  inputRef,
  inputPlaceholder,
  inputAriaDescribedBy,
  inputDisabled,
  onInputChange,
  onSend,
  busy,
  onCancel,
  cancelLabel,
  sendDisabled,
  mode,
  onSetMode,
  modeLocked,
  workspaceLabel,
  onWorkspaceOpen,
  projectPickerOpen,
  onOpenVoice,
  onPickFiles,
  accessLabel,
  accessFull,
  accessTitle,
}: {
  hosted: boolean;
  topNode?: ReactNode;
  paletteNode?: ReactNode;
  chipsNode?: ReactNode;
  menuNode?: ReactNode;
  modelNode?: ReactNode;
  menuTriggerNode?: ReactNode;
  healthNode?: ReactNode;
  routeLine?: ReactNode;
  input: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  inputPlaceholder: string;
  inputAriaDescribedBy?: string;
  inputDisabled: boolean;
  onInputChange: (value: string) => void;
  onSend: () => void;
  busy: boolean;
  onCancel: () => void;
  cancelLabel: string;
  sendDisabled: boolean;
  mode: "plan" | "build";
  onSetMode: (mode: "plan" | "build") => void;
  modeLocked: boolean;
  workspaceLabel: string;
  onWorkspaceOpen: () => void;
  projectPickerOpen: boolean;
  onOpenVoice?: () => void;
  onPickFiles?: () => void;
  accessLabel: string;
  accessFull: boolean;
  accessTitle: string;
}) {
  const [styleOpen, setStyleOpen] = useState(false);
  const styleRef = useRef<HTMLDivElement>(null);
  const [listening, setListening] = useState(false);
  const recRef = useRef<{ stop: () => void } | null>(null);

  type RecognitionCtor = new () => {
    lang: string; interimResults: boolean; continuous: boolean;
    onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
    onend: (() => void) | null; onerror: (() => void) | null;
    start: () => void; stop: () => void;
  };
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  const Recognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  const dictationSupported = !!Recognition;

  const toggleDictation = () => {
    if (!Recognition) return;
    if (listening) { recRef.current?.stop(); setListening(false); return; }
    const rec = new Recognition();
    rec.lang = navigator.language || "en-US";
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (e) => {
      const text = Array.from(e.results).map((r) => r[0]?.transcript ?? "").join(" ").trim();
      if (text) onInputChange(input ? `${input.trimEnd()} ${text}` : text);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };
  useEffect(() => () => { recRef.current?.stop(); }, []);

  useEffect(() => {
    if (!styleOpen) return;
    const onDocClick = (event: MouseEvent) => {
      if (!styleRef.current?.contains(event.target as Node)) setStyleOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setStyleOpen(false); } };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [styleOpen]);

  const styleLabel = mode === "plan" ? "Plan first" : "Build directly";

  return (
    <div className="ap-composer">
      {topNode}
      {!hosted && <div className="ap-ctxline">
        <button type="button" className="ap-ctx" onClick={onWorkspaceOpen}
          title="Execution environment and project for this conversation"
          aria-haspopup="dialog" aria-expanded={projectPickerOpen}>
          {workspaceLabel} ▾
        </button>
        <span className={`ap-access ${accessFull ? "gold" : ""}`} title={accessTitle}>{accessLabel}</span>
        <span className="ap-note">files stay on this computer until you send</span>
      </div>}
      {paletteNode}
      {chipsNode}
      {menuNode}
      <div className="ap-inputrow">
        <textarea
          ref={inputRef}
          aria-label="Message Ask PAIGE"
          aria-describedby={inputAriaDescribedBy}
          placeholder={inputPlaceholder}
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (!sendDisabled && !busy) onSend();
          }}
          disabled={inputDisabled}
          rows={2}
        />
      </div>
      <div className="ap-controls">
        {menuTriggerNode}
        {hosted && <>
          <button type="button" className="ap-btn ap-attachment-button" aria-disabled={!onPickFiles} aria-label={onPickFiles ? "Attach files" : "File uploads unavailable"} title={onPickFiles ? "Attach files (bulk selection allowed)" : "File uploads arrive with the attachments service"}
            onClick={onPickFiles}>
            <PaperclipIcon width={16} height={16} aria-hidden />
          </button>
          <button type="button" className={`ap-btn ap-mic${listening ? " on" : ""}`} onClick={toggleDictation}
            aria-disabled={!dictationSupported} aria-pressed={listening}
            aria-label={dictationSupported ? (listening ? "Stop dictation" : "Dictate message") : "Dictation unavailable in this browser"}
            title={dictationSupported ? (listening ? "Stop dictation" : "Dictate message") : "Dictation unavailable in this browser"}>
            <MicIcon width={16} height={16} aria-hidden />
          </button>
          {hosted && onOpenVoice && (
            <button type="button" className="ap-btn ap-phone" aria-label="Open voice conversation" title="Voice conversation"
              onClick={onOpenVoice}>
              <PhoneIcon width={16} height={16} aria-hidden />
            </button>
          )}
        </>}
        {!hosted && <div className="ap-menu-anchor" ref={styleRef}>
          <button type="button" className="ap-btn icon" title="Working style — how Ask PAIGE executes"
            aria-label="Working style" aria-haspopup="menu" aria-expanded={styleOpen}
            onClick={() => setStyleOpen((open) => !open)}>⚙</button>
          {styleOpen && (
            <div className="ap-menu" role="menu" aria-label="Working style">
              <button type="button" role="menuitemradio" aria-checked={mode === "plan"} disabled={modeLocked}
                className={`ap-menu-item ${mode === "plan" ? "on" : ""}`}
                onClick={() => { onSetMode("plan"); setStyleOpen(false); }}>
                Plan first<small>research and inspect, read-only</small>
              </button>
              <button type="button" role="menuitemradio" aria-checked={mode === "build"} disabled={modeLocked}
                className={`ap-menu-item ${mode === "build" ? "on" : ""}`}
                onClick={() => { onSetMode("build"); setStyleOpen(false); }}>
                Build directly<small>changes with broker approval</small>
              </button>
            </div>
          )}
        </div>}
        {modelNode}
        {healthNode}
        {busy ? (
          <button type="button" className="ap-btn" onClick={onCancel}>{cancelLabel}</button>
        ) : (
          <button type="button" className="ap-send" aria-label="Send message" aria-keyshortcuts="Enter"
            title="Send message (Enter; Shift+Enter for a new line)" onClick={onSend} disabled={sendDisabled}>
            <ArrowUpIcon width={18} height={18} aria-hidden />
          </button>
        )}
      </div>
      <span className="ap-controls ap-controls-status">
        {modeLocked && <span className="ap-status-line">
          Working style: {styleLabel} · a workflow locks this for the run
        </span>}
      </span>
      {routeLine}
    </div>
  );
}
