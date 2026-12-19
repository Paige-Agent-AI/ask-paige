import { PaigeCommandMark } from "../components/brand/PaigeCommandMark";
import { ClockIcon, FileTextIcon } from "../components/Icons";

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "Working late";
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

function relTime(ms: number): string {
  const d = new Date(ms < 100_000_000_000 ? ms * 1000 : ms);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

const nativeSuggestions = [
  { title: "Build something", hint: "Code, fix, ship", seed: "Help me build " },
  { title: "Research something", hint: "Read, compare, brief", seed: "Research " },
  { title: "Manage my computer", hint: "Files, folders, tools", seed: "Help me organize " },
  { title: "Work on my business", hint: "Ops and decisions", seed: "Help me with " },
];
const hostedSuggestions = [
  { title: "Think something through", hint: "Decisions, trade-offs, plans", seed: "Help me think through " },
  { title: "Write or refine", hint: "Emails, docs, summaries", seed: "Help me write " },
  { title: "Explain a topic", hint: "Clear, step by step", seed: "Explain " },
  { title: "Build something", hint: "Code and debugging", seed: "Help me build " },
];

/**
 * A warm, honest entry. Every suggestion performs one genuine, supported
 * action: it seeds the composer and hands focus to the input. Recent
 * conversations are real saved history, never fabricated activity.
 */
export function Welcome({ onSeed, hosted = false, recent = [], onOpen }: {
  onSeed: (text: string) => void;
  hosted?: boolean;
  recent?: { id: string; title: string; updated_at: number }[];
  onOpen?: (id: string) => void;
}) {
  const suggestions = hosted ? hostedSuggestions : nativeSuggestions;
  return (
    <div className={`ap-welcome${hosted ? " ap-welcome-hosted" : ""}`}>
      <PaigeCommandMark className="ap-welcome-mark" plated={false} label={null} />
      <p className="ap-welcome-greeting">{greeting()}.</p>
      <h2>What shall we <b>work on</b>?</h2>
      <p className="ap-welcome-sub">I’m PAIGE. Tell me what you’re trying to do — I’ll think it through with you, and remember it for this conversation.</p>
      <div className="ap-welcome-sugg">
        {suggestions.map(({ title, hint, seed }) => (
          <button type="button" key={title} onClick={() => onSeed(seed)}>
            <strong>{title}</strong><span>{hint}</span>
          </button>
        ))}
      </div>
      {hosted && recent.length > 0 && onOpen && (
        <div className="ap-welcome-recent">
          <span className="ap-welcome-recent-label"><ClockIcon width={13} height={13} aria-hidden /> Continue where you left off</span>
          {recent.map((c) => (
            <button type="button" key={c.id} className="ap-welcome-recent-item" onClick={() => onOpen(c.id)}>
              <FileTextIcon width={14} height={14} aria-hidden />
              <span className="ap-welcome-recent-title">{c.title}</span>
              <span className="ap-welcome-recent-time">{relTime(c.updated_at)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}