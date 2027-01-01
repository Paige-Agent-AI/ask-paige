import { finishReviewWrites, reviewWriteOpen } from "../ask/useReviewDraft";
import { interruptedWithoutReply, liveRows, savedRows, legacyRows, specialistStage } from "../ask/activityProjection";
import { TurnActivity } from "../ask/TurnActivity";
import { createContext, useContext, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createNativeComposerDrafts } from "../ask/nativeComposerDraft";
import { rememberReading, restoreReading } from "../ask/desktopReading";
import { HostAdapterError, invoke } from "../adapter/core";
import { hostAdapter } from "../adapter";
import { OwnerContext } from "../components/ownerContext";
import { getHostedChatMode, getHostedConversationScope, hasPendingHostedSend, hasVerifiedHostedSendScope, startNewHostedDraft, type HostedReply } from "../adapter/web";
import { downloadBlob } from "../browserDownload";
import Markdown, { type Components } from "react-markdown";
import "../ask/ResponseBody.css";
import { AnswerParagraph } from "../ask/AnswerParagraph";
import { DocumentCopy } from "../ask/DocumentCopy";
import { showsDocumentCopy } from "../ask/documentAffordance";
import { Composer } from "../ask/Composer";
import { clearComposerDraft, composerDraftKey, readComposerDraft, readTemporaryDraft, temporaryDraftKey, writeComposerDraft, writeTemporaryDraft } from "../ask/composerDraft";
import { AttachmentTray, useAttachments } from "../ask/Attachments";
import { decodeHostedMessages, pendingHostedReply, readHostedChatList, readHostedChatSelection, rememberHostedChatSelection } from "../ask/hostedHistory";
import { finishWebsiteDraft, isWebsiteDraftEntry, readWebsiteDraft, retainWebsiteDraft, type WebsiteDraft } from "../ask/websiteDraft";
import { Welcome } from "../ask/Welcome";
import { FolderAccess, type FolderRequest, missingFolderAccess, requestFolderAccess } from "../components/FolderAccess";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ActivityIcon, ArrowUpIcon, BookIcon, ChevronRightIcon, ClockIcon, ConversationIcon, CopyIcon, CpuIcon, FileTextIcon, FolderIcon, MoonIcon, NewChatIcon, SettingsIcon, SidebarIcon, SignOutIcon, SunIcon, ThumbsDownIcon, ThumbsUpIcon } from "../components/Icons";
import { ReadAloud } from "../voice/ReadAloud";
import { VoiceConversation } from "../voice/VoiceConversation";
import { readVoicePrefs } from "../voice/prefs";
import { sharedSpeech } from "../voice/speech";
import { workbenchSections, useWorkspaceHistory } from "../workspaceNavigation";
import { WorkspaceHistoryButtons } from "../components/WorkspaceHistoryButtons";
import type { DraftVersion } from "../ask/draftVersions";
import type { Screen } from "../components/Layout";
import { PaigeCommandMark } from "../components/brand/PaigeCommandMark";
import { requestsVisualProposal, resolveChatIntent } from "../conversationIntent";
import { useBroker } from "../hooks/useBroker";
import { useAsk, type AskMode, type ComposerState } from "../hooks/useAsk";
import type { ExecutionEvent, Chat, ChatMessage, ChatListResult, TeamMember, WorkflowRun, WorkflowTemplate } from "../types/chats";
import { artifactPreview, mergeWorkflowEvidence, VerifiedPng, VisualScreenshot, WorkflowDetails, workflowTemplates } from "./Workflows";
import { Files } from "./Files";
import { Terminal } from "./Terminal";
import { ApprovalCard, hasWritePreview, ModelRoundFacts, ProposedAction, readReceipt, SearchResults } from "./WorkbenchReview";
import { isWorkbenchPlan, WorkbenchPlan } from "./WorkbenchPlan";
import { WorkbenchOutputs } from "./WorkbenchOutputs";
import { WorkbenchVersions } from "./WorkbenchVersions";
import { SkillDiscovery, type SkillSearch } from "../components/SkillDiscovery";
import type { InstalledSkill, SkillInfo } from "../skills";
import { TeamPicker } from "./TeamPicker";
import { ModelPicker, goSelectionBlock, modelLabel, connectionMessage } from "./ModelPicker";
import { ReasoningPill } from "./ReasoningPill";
import type { BrokerStatus, FileEntry } from "../types/broker";
import { folderName, folderKey, folderChoices, forgetFolder, rememberFolder, savedFolders } from "../projectFolders";
import { isProjectHome } from "./Projects";
import { liveRunLabel, runStep } from "./runProgress";
import "./AskPaige.css";

const isString = (value: unknown) => typeof value === "string";
const isOptionalString = (value: unknown) => value == null || isString(value);
const isOptionalBoolean = (value: unknown) => value == null || typeof value === "boolean";

function isHistoryList<T>(value: readonly T[] | null | undefined, check: (item: T) => boolean): boolean {
  return Array.isArray(value) && value.every(check);
}

function isHistoryMember(member: TeamMember): boolean {
  return isString(member?.name) && isString(member.slug) && isOptionalString(member.description);
}

function isHistoryMessage(message: ChatMessage): boolean {
  return isString(message?.role) && isString(message.text)
    && [message.model_label, message.model, message.gateway, message.turn_id].every(isOptionalString)
    && (message.tool_events == null || isHistoryList(message.tool_events, (event) =>
      isString(event?.tool) && isString(event.summary) && typeof event.ok === "boolean" && Number.isFinite(event.timestamp)));
}

function isHistoryEvent(event: ExecutionEvent): boolean {
  return Number.isFinite(event?.timestamp)
    && [event.kind, event.tool, event.gateway, event.model, event.summary, event.outcome, event.details, event.actor].every(isString)
    && isOptionalString(event.turn_id);
}

function isHistoryWorkflow(run: WorkflowRun): boolean {
  return isString(run?.turn_id) && isString(run.workspace_root) && Number.isFinite(run.requested_at)
    && Object.prototype.hasOwnProperty.call(workflowTemplates, run.template)
    && [run.restart_before_tests, run.word_report, run.selected_from_chat].every(isOptionalBoolean)
    && isOptionalString(run.file_scope)
    && (run.visual == null || (isString(run.visual.before) && isString(run.visual.css)
      && isOptionalBoolean(run.visual.proposal_only) && isOptionalBoolean(run.visual.capture_window)));
}

function isHistoryResume(resume: NonNullable<Chat["resume"]>): boolean {
  return isString(resume.turn_id) && Number.isFinite(resume.rounds)
    && [resume.root, resume.blocked].every(isOptionalString)
    && typeof resume.read === "boolean" && typeof resume.write === "boolean"
    && [resume.waiting_for_workspace, resume.restart_ready, resume.restart_waiting, resume.can_retry_openrouter_free]
      .every(isOptionalBoolean);
}

function isHydratedChat(chat: Chat): boolean {
  return isString(chat?.id) && isString(chat.title)
    && Number.isFinite(chat.created_at) && Number.isFinite(chat.updated_at)
    && typeof chat.archived === "boolean" && isOptionalBoolean(chat.no_project)
    && isHistoryList(chat.project_roots, isString)
    && (chat.project_connections === undefined || isHistoryList(chat.project_connections, isString))
    && isHistoryList(chat.messages, isHistoryMessage)
    && isHistoryList(chat.execution, isHistoryEvent)
    && isHistoryList(chat.recorded_turn_ids, isString)
    && (chat.specialists == null || isHistoryList(chat.specialists, isHistoryMember))
    && (chat.team == null || (isString(chat.team.connection_id) && isHistoryList(chat.team.members, isHistoryMember)))
    && (chat.workflow_runs == null || isHistoryList(chat.workflow_runs, isHistoryWorkflow))
    && (chat.resume == null || isHistoryResume(chat.resume));
}

async function readChatList(preferredId: string | null = null, expected?: HostedReply, indexOnly = false): Promise<ChatListResult> {
  const result = await invoke<ChatListResult | unknown[]>("chat_list");
  if (!hostAdapter.isNative && Array.isArray(result)) {
    // A lost first-send acknowledgement may have already added a saved chat.
    // Wait for the authenticated index to establish whether this is still its draft.
    const recoveringDraft = !expected && preferredId === null && hasPendingHostedSend(null);
    return readHostedChatList(result, indexOnly || recoveringDraft ? null : (id) => invoke("chat_select", { id }), preferredId, expected);
  }
  if (Array.isArray(result) || expected || indexOnly) throw new Error("Saved conversations are unavailable.");
  if (!Array.isArray(result?.chats) || !result.chats.every(isHydratedChat)
    || (result.active_id !== null && typeof result.active_id !== "string")) {
    throw new Error("Saved conversations are unavailable.");
  }
  return result;
}

const SLASH_COMMANDS: { cmd: string; label: string; prompt: string }[] = [
  { cmd: "/inspect", label: "Inspect the project", prompt: "Inspect the authorized project: list its files, read the main source files, and summarize the structure and purpose of each file." },
  { cmd: "/test", label: "Run the project tests", prompt: "Run the project's tests and report the exact output and pass/fail result." },
  { cmd: "/build", label: "Build the project", prompt: "Build the project and report the exact build output and result." },
  { cmd: "/review", label: "Review the code", prompt: "Review the project source for correctness issues and improvement opportunities. Cite file names and lines." },
  { cmd: "/explain", label: "Explain the code", prompt: "Explain what the project source does, file by file, in clear language." },
  { cmd: "/web", label: "Search the public web", prompt: "/web " },
  { cmd: "/show-image", label: "Show a project PNG in chat", prompt: "/show-image " },
  { cmd: "/screenshot", label: "Capture this PAIGE window", prompt: "/screenshot" },
  { cmd: "/create-image", label: "Create an image with OpenRouter", prompt: "/create-image " },
  { cmd: "/research", label: "Research a question", prompt: "Research this question using the project sources and give a sourced answer: " },
  { cmd: "/workspace", label: "Check workspace access", prompt: "/workspace" },
  { cmd: "/linear", label: "Look up a Linear issue", prompt: "/linear " },
  { cmd: "/notion", label: "Read the selected Notion page", prompt: "/notion" },
  { cmd: "/github", label: "Look up a GitHub issue", prompt: "/github #" },
  { cmd: "/supabase-logs", label: "Check Supabase logs", prompt: "/supabase-logs postgres 15" },
];

const nativeWorkbenchTabs = workbenchSections;
const hostedWorkbenchTabs = ["Plan", "Changes", "Versions", "Files", "Terminal", "Activity"] as const;
const websiteDraftRecoveryCopy = {
  401: { message: "Sign in again to open your draft. Your draft is still in this tab.", action: "Continue to sign in" },
  403: { message: "This account cannot open the draft in this workspace. Choose another account to continue.", action: "Choose an account" },
  retry: { message: "Your draft is still in this tab. Try opening it again.", action: "Try opening draft again" },
  expired: { message: "This draft is no longer available. Start again from the homepage.", action: "Return to homepage" },
};
type WebsiteDraftRecovery = { reason: 401 | 403 | "retry"; expiresAt: number } | { reason: "expired" };
const expiredWebsiteDraft = { reason: "expired" } as const;
type WorkbenchTab = typeof nativeWorkbenchTabs[number];
type ComposerMenu = "options" | "skills" | "workflows";
type ChatDraft = {
  input: string;
  filesStaged: boolean;
  mode: AskMode;
  temporary: boolean;
  skillId: string | null;
  attachments: string[];
  contextRefs: string[];
  pendingRoot?: string | null;
  explicitModel?: string | null;
  fileOrigin?: { chat: string | null; root: string } | null;
  workflowRoot?: string | null;
  workflowDraft: WorkflowTemplate | null;
  workflowIntentText: string | null;
  workflowChoices: WorkflowTemplate[];
  skipIntentText: string | null;
  visualProposalOnly: boolean;
  restartBeforeTests: boolean;
  workflowFile: string;
  beforePng: string;
  captureWindow: boolean;
};

// Browsing another conversation only exposes plain text. Never silently pair a
// new message with the previous draft's skill, file selection or workflow.
function needsDraftReview(draft?: ChatDraft) {
  return !!draft && !!(draft.filesStaged || draft.attachments.length || draft.contextRefs.length
    || draft.skillId || draft.workflowDraft || draft.workflowChoices.length);
}

function plainReadingDraft(input: string, previous?: ChatDraft): ChatDraft {
  return {
    // Choice metadata only. restoreDraft applies it to New chat alone.
    pendingRoot: previous?.pendingRoot ?? null, explicitModel: previous?.explicitModel ?? null,
    input, filesStaged: false, mode: previous?.mode ?? "plan", temporary: previous?.temporary ?? false,
    skillId: null, attachments: [], contextRefs: [], workflowDraft: null, workflowIntentText: null,
    workflowChoices: [], skipIntentText: previous?.skipIntentText === input.trim() ? input.trim() : null,
    visualProposalOnly: false, restartBeforeTests: false, workflowFile: "", beforePng: "", captureWindow: false,
  };
}

// Route explicit assignments, not questions, quoted instructions or limits on
// changes. The native broker still decides whether each operation may run.
function engineeringRequest(text: string) {
  const request = text.trim().replace(/^(?:(?:hey |okay |ok )?paige[,:]\s*)/i, "")
    .replace(/^(?:can|could|would|will) you\s+/i, "").replace(/^please\s+/i, "");
  const restricted = /\b(?:unless|if|never|not|don['’]t|can['’]t|avoid|refrain|read[- ]only|review[- ]only|(?:just|only) (?:review|explain|inspect)|(?:a |the )?plan (?:to|for)|how (?:can|do|should|would|to))\b/i.test(request)
    || /\b(?:without|no)\s+(?:(?:making|any|actually|the|running)\s+)*(?:edits?|editing|modif\w*|chang\w*|writ\w*|tests?|commands?|running|execut\w*|implement\w*|appl\w*|fix\w*|patch\w*)\b/i.test(request)
    || /\b(?:deploy|publish|push|commit|merge|email|send|install|delete|schedule|every (?:day|week|month))\b/i.test(request)
    || /(?:^|\s)@[\w-]+/.test(request);
  const startsTask = /^(?:find|investigate|inspect|locate|check|review|fix|patch|implement|repair|resolve|make|change|address|add|edit|modify|update|write|create|refactor|correct|run|test)\b/i.test(request);
  const tests = /(?:^|[.,;]\s*|\b(?:and|then)\s+)(?:(?:please|then)\s+)?(?:run|write|add|create|update|fix|implement|execute)\s+(?:(?:the|a|some|new|unit|boundary|edge[- ]case|regression|integration|failing|project|focused|automated|existing|relevant|necessary)\s+){0,4}tests?\b/i.test(request);
  const edit = /^(?:fix|patch|implement|repair|resolve|make|change|address|add|edit|modify|update|write|create|refactor|correct)\b/i.test(request)
    && /(?:\b(?:code|bug|function|component|method|module|class|validator|regression|worktree|source file|implementation)\b|\.[cm]?[jt]sx?\b|\.(?:rs|py|css|html|go|java|cpp|cs|sql)\b)/i.test(request);
  return { restricted, assignment: !restricted && startsTask && (tests || edit) };
}

const chatModelPreference = "paige.chatModelOverrides";
function readChatModels(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(chatModelPreference) ?? "null");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return Object.fromEntries(Object.entries(parsed).filter(([id, model]) => id && typeof model === "string"));
    }
  } catch { /* Fall back to the configured model. */ }
  return {};
}

function fmtTs(ms: number): string {
  const d = new Date(ms < 100_000_000_000 ? ms * 1000 : ms);
  return `${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · ${d.toLocaleDateString([], { month: "short", day: "2-digit", year: "numeric" })}`;
}

function receiptElapsed(event: ExecutionEvent) {
  const { elapsed_ms: elapsed } = readReceipt(event);
  if (typeof elapsed !== "number" || !Number.isFinite(elapsed) || elapsed < 0) return undefined;
  if (elapsed === 0) return "<1 ms";
  return elapsed < 1000 ? `${elapsed} ms` : `${(elapsed / 1000).toFixed(2)} s`;
}

const connectorReceiptLabels: Record<string, string> = {
  "linear-mcp": "Linear MCP receipt",
  "notion-mcp": "Notion MCP receipt",
  "github-mcp": "GitHub MCP receipt",
  "supabase-mcp": "Supabase log receipt",
  "public-web-search": "Web search receipt",
  "omniroute-web": "Web search receipt",
  "direct-web-read": "Public page receipt",
  "skills-discovery": "Skill search receipt",
};

function Receipt({ event }: { event: ExecutionEvent }) {
  const elapsed = receiptElapsed(event);
  let details = event.details;
  let previews: { path: string; content: string }[] = [];
  try {
    const result = JSON.parse(details);
    if (event.tool === "read_public_url" && typeof result?.text === "string" && typeof result.url === "string") {
      const { text, ...metadata } = result;
      previews = [{ path: (result.truncated ? "Partial page · " : "Page text · ") + result.url, content: text }];
      details = JSON.stringify(metadata, null, 2);
    } else if (typeof result?.path === "string" && typeof result?.content === "string") {
      previews = [{ path: result.path, content: result.content }];
    } else if (Array.isArray(result?.diffs)) {
      previews = (result.diffs as { path: string; patch: string }[])
        .filter((diff) => typeof diff?.path === "string" && typeof diff?.patch === "string")
        .map((diff) => ({ path: diff.path, content: diff.patch }));
    }
    if (event.tool !== "read_public_url" || !previews.length) details = JSON.stringify(result, null, 2);
  } catch {
    // Older receipts can contain plain text or partial JSON. Show it as saved.
  }
  return (
    <article className="ask-artifact">
      <div className="ask-artifact-meta">
        <strong>{event.tool}</strong>
        <span>{event.outcome.replace(/_/g, " ")}</span>
        <span>{event.actor.startsWith("@") ? event.actor : event.actor === "agent" ? "PAIGE" : "Identity unverified"}</span>
      </div>
      <div className="ask-artifact-summary">{event.summary}</div>
      <div className="ask-artifact-meta">
        <time>{fmtTs(event.timestamp)}</time>
        {elapsed && <span>Elapsed {elapsed}</span>}
        {event.gateway && <span>{[event.model, event.gateway].filter(Boolean).join(" · ")}</span>}
      </div>
      {event.tool === "model_round" && <ModelRoundFacts event={event} />}
      {event.tool === "web_search" && <SearchResults event={event} />}
      {previews.map(({ path, content }, index) => (
        <details key={index}>
          <summary>{path}</summary>
          <pre className="ask-artifact-details">{content}</pre>
        </details>
      ))}
      {details && (
        <details>
          <summary>Full receipt</summary>
          <pre className="ask-artifact-details">{details}</pre>
        </details>
      )}
    </article>
  );
}

interface ProjectEntry { id: string; name: string; root: string; granted_at: number; revoked: boolean; workflow_only?: boolean; }

const rootKeyOf = folderKey;

function toolNamesOf(events: ExecutionEvent[]): string[] {
  const names = new Set<string>();
  for (const event of events) {
    if (event.kind !== "tool" || !["ok", "verified", "committed_verified"].includes(event.outcome)) continue;
    const name = event.tool.trim();
    if (name) names.add(name);
  }
  return [...names];
}

function turnRanNoTools(events: ExecutionEvent[]): boolean {
  if (events.some(event => event.kind !== "model_turn") ||
      events.filter(event => event.tool === "final_answer").length !== 1) return false;
  const final = events.find((event) => event.tool === "final_answer" && event.outcome === "complete");
  if (!final) return false;
  try {
    const details = JSON.parse(final.details) as { rounds?: number };
    return details.rounds === 0;
  } catch {
    return false;
  }
}

// The native start notification precedes review. Derive results from receipts,
// never from the compatibility stream's optimistic ok flag on "Started".
function activityText(event: ExecutionEvent): string {
  if (event.kind === "tool_start") return "Requested";
  switch (event.outcome) {
    case "blocked": return "Blocked";
    case "declined": return "Declined";
    case "awaiting_confirmation": case "awaiting_review": return "Awaiting approval";
    case "dispatch_attempted": return "Request sent";
    case "committed_unverified": case "unverified": return "Needs verification";
    case "already_applied": return "Already applied";
    case "cancelled": return "Cancelled";
  }
  if (event.tool === "run_command") {
    if (event.outcome !== "ok" && event.outcome !== "error") return "Command status unconfirmed";
    const facts = readReceipt(event);
    if (facts.timed_out === true) return "Command timed out";
    if (!Number.isSafeInteger(facts.exit_code) || facts.timed_out !== false)
      return event.outcome === "error" ? "Command error" : "Exit status unavailable";
    const step = runStep(event);
    return step ? [step.title, step.detail].filter(Boolean).join(" · ") : "Exit status unavailable";
  }
  const step = runStep(event);
  if (step) return step.title;
  if (event.outcome === "error") return "Error";
  return ["ok", "verified", "committed_verified"].includes(event.outcome) ? "Completed" : "Status unconfirmed";
}

function recentTools(events: ExecutionEvent[], turnId: string | null) {
  if (!turnId) return [];
  const rows: ExecutionEvent[] = [];
  for (const event of events) {
    if (event.turn_id !== turnId || !["tool_start", "tool", "plan"].includes(event.kind)) continue;
    const prior = rows[rows.length - 1];
    if (prior?.kind === "tool_start" && prior.tool === event.tool && event.kind !== "tool_start") rows.pop();
    rows.push(event);
  }
  return rows.slice(-3);
}

// The desktop emits ordinary tools only on ask-tool-start/result. These
// messages are turn-scoped in useAsk. Full receipts arrive when rehydrated.
function streamedTools(stream: {tool: string; ok: boolean; summary: string}[]) {
  const rows: { tool: string; status: string }[] = [];
  for (const event of stream) {
    const prior = rows[rows.length - 1];
    const started = event.summary === "Started";
    if (!started && prior?.status === "Requested" && prior.tool === event.tool) rows.pop();
    rows.push({ tool: event.tool, status: started ? "Requested" : event.ok ? "Result received" : "Not confirmed" });
  }
  return rows.slice(-3);
}

function liveToolName(tool: string): string {
  switch (tool) {
    case "list_files": return "File list";
    case "read_file": return "Read file";
    case "search_files": return "File search";
    case "run_command": return "Project command";
    case "submit_workbench_plan": return "Workbench plan";
    case "write_file": return "File edit";
    default: return tool.startsWith("git_") ? "Git " + tool.slice(4) : tool;
  }
}

/** One shared once-a-second source: the clock and the waiting thresholds read the same
 * tick instead of running two intervals, and it stops when the turn ends. */
function useElapsedSeconds(since: number, active: boolean) {
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.floor((performance.now() - since) / 1000)));
  useEffect(() => {
    if (!active) return;
    const tick = () => setSeconds(Math.max(0, Math.floor((performance.now() - since) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [since, active]);
  return seconds;
}

/** Honest waiting copy for the pre-token window: names the route, reports the gateway
 * truth the app already has, and escalates when a wait deserves an explanation and a way
 * out. Tone supports the words, so state is never carried by color alone, and nothing is
 * claimed that the app cannot see. */
export function waitingForRoute(
  choice: string | null,
  gateways: readonly { gateway: string; reachable: boolean; authenticated: boolean }[] | undefined,
  seconds: number,
) {
  const [gkey, mid] = choice && choice.includes("::") ? [choice.split("::", 1)[0], choice.split("::", 2)[1]] : [null, null];
  const names: Record<string, string> = {
    "sovereign": "PAIGE Sovereign", "openrouter-direct": "OpenRouter",
    "opencode-go": "OpenCode Go",
  };
  const label = gkey ? names[gkey] ?? gkey : "PAIGE Auto";
  const model = mid ? ` (${mid.length > 28 ? `${mid.slice(0, 28)}…` : mid})` : "";
  const health = gkey ? gateways?.find((g) => g.gateway === gkey) : undefined;
  if (health && !health.reachable)
    return { tone: "warning", text: `${label}${model} is offline right now. Pick another model above, or stop and try again.` };
  if (health && !health.authenticated)
    return { tone: "warning", text: `${label}${model} needs its connection checked in Models & Connections.` };
  if (seconds >= 45)
    return { tone: "warning", text: `${label}${model} is taking unusually long (${Math.floor(seconds / 60)} min). The node may be waking or queued. You can keep waiting, stop, or choose another model above — nothing has been lost.` };
  if (seconds >= 15)
    return { tone: "neutral", text: `${label}${model} is still starting or thinking. Sovereign nodes can take a minute to warm up. You can keep waiting or choose another model above.` };
  return { tone: "neutral", text: `Waiting for ${label}${model}…` };
}

function TurnElapsed({ since }: { since: number }) {
  const seconds = useElapsedSeconds(since, true);
  return <span className="ask-turn-elapsed" role="timer" aria-label="Elapsed time" aria-live="off">
    {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
  </span>;
}

// Keep block component identities stable as deltas arrive. Text is presentation
// input only. Attachments, verified files and recovery still come from receipts.
const ReplySource = createContext({ text: "", streaming: false });

function CodePre({ children }: { children?: ReactNode }) {
  const { streaming } = useContext(ReplySource);
  const ref = useRef<HTMLPreElement>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!note) return;
    const id = setTimeout(() => setNote(""), 2200);
    return () => clearTimeout(id);
  }, [note]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(ref.current?.textContent ?? ""); setNote("Copied"); }
    catch { setNote("Select the code to copy it manually."); }
  };
  return (
    <div className="ask-code">
      <div className="paige-code-actions">
        <span>Code</span>
        <span role="status">{note}</span>
        {!streaming && <button type="button" className="ask-code-copy" onClick={copy} aria-label="Copy code">
          <CopyIcon width={13} height={13} aria-hidden /> Copy
        </button>}
      </div>
      <pre ref={ref} tabIndex={0} aria-label="Code block">{children}</pre>
    </div>
  );
}

const replyBlocks: Components = {
  pre: CodePre,
  p: function ReplyParagraph({ node, children }) {
    const { text } = useContext(ReplySource);
    const source = text.slice(node?.position?.start.offset ?? 0, node?.position?.end.offset ?? 0);
    return <AnswerParagraph source={source}>{children}</AnswerParagraph>;
  },
};

function ResponseBody({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return <ReplySource.Provider value={{ text, streaming }}>
    <div className={`ask-msg-text ask-reply paige-response${streaming ? " ask-streaming-text" : ""}`}
      aria-busy={streaming}>
      <Markdown skipHtml disallowedElements={["a", "img"]} unwrapDisallowed components={replyBlocks}>{text}</Markdown>
    </div>
  </ReplySource.Provider>;
}

function ReplyActions({ text, onActivity, playbackOwner }: {
  text: string; onActivity?: (trigger: HTMLButtonElement | null) => void; playbackOwner?: symbol;
}) {
  const [note, setNote] = useState("");
  const [vote, setVote] = useState<"up" | "down" | null>(null);
  const activityRef = useRef<HTMLButtonElement>(null);

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setNote("Copied to clipboard"); }
    catch { setNote("Couldn’t copy — select the text manually."); }
  };

  const rate = (value: "up" | "down") => {
    const next = vote === value ? null : value;
    setVote(next);
    setNote(next ? "Feedback marked in this tab." : "Feedback cleared.");
  };

  return (
    <div className="ask-reply-actions" role="group" aria-label="Reply actions">
      <button type="button" className="ask-action" onClick={copy} title="Copy reply" aria-label="Copy reply">
        <CopyIcon width={15} height={15} aria-hidden />
      </button>
      <button type="button" className={`ask-action${vote === "up" ? " on" : ""}`} onClick={() => rate("up")}
        title="Good reply" aria-label="Good reply" aria-pressed={vote === "up"}>
        <ThumbsUpIcon width={15} height={15} aria-hidden />
      </button>
      <button type="button" className={`ask-action${vote === "down" ? " on" : ""}`} onClick={() => rate("down")}
        title="Needs improvement" aria-label="Needs improvement" aria-pressed={vote === "down"}>
        <ThumbsDownIcon width={15} height={15} aria-hidden />
      </button>
      <ReadAloud text={text} playbackOwner={playbackOwner} />
      {onActivity && <button type="button" className="ask-action ask-action-activity" ref={activityRef}
        onClick={() => onActivity(activityRef.current)} title="View activity" aria-label="View activity">
        <ActivityIcon width={15} height={15} aria-hidden />
      </button>}
      {note && <span className="ask-reply-feedback" role="status">{note}</span>}
    </div>
  );
}

function TeamActivity({ events, running }: { events: ExecutionEvent[]; running: boolean }) {
  if (!events.length) return null;
  const latest = events[events.length - 1];
  const issue = events.some(e => ["failed","unverified","not_sent","declined","unavailable","review_closed","cancelled"].includes(e.outcome));
  return (
    <details className="ask-team-activity">
      <summary>Specialist activity · {issue ? "Check handoffs" : specialistStage(latest)} ({events.length})</summary>
      {events.map((event, index) => {
        const data = readReceipt(event);
        const name = typeof data.name === "string" ? data.name : typeof data.slug === "string" ? data.slug : "Specialist";
        const returned = event.kind === "handoff" && ["completed","replied"].includes(event.outcome);
        const route = returned && data.model_route && typeof data.model_route === "object"
          ? data.model_route as {model?: unknown; gateway?: unknown} : null;
        const status = running && index === events.length - 1 && event.kind === "approval"
          && event.outcome === "awaiting_confirmation" ? "Waiting for Windows confirmation" : specialistStage(event);
        return (
          <article className="ask-team-event" key={index}>
            <div><strong>{name}</strong><span>{status}</span></div>
            {event.kind === "handoff" && <p>{event.summary}</p>}
            {event.outcome === "assigned" && typeof data.assignment === "string" && <small>{data.assignment}</small>}
            {returned && data.parent !== "PAIGE" && typeof data.answer === "string" && <p>{data.answer}</p>}
            {returned && data.answer_truncated === true && <small>Shortened reply</small>}
            {returned && data.independent_review === false && <small>Independent review not recorded</small>}
            {route && typeof route.model === "string" && typeof route.gateway === "string" &&
              <small className="ask-team-route">{route.model} · {route.gateway}</small>}
          </article>
        );
      })}
    </details>
  );
}

type ChatCommand = "new" | "search" | "settings" | "models" | "fetch" | "pull" | "push" | "status";
const chatCommands = [
  { id: "new", label: "New chat", shortcut: "Ctrl+N", hint: "Start a conversation" },
  { id: "search", label: "Search conversations", shortcut: "Ctrl+Shift+F", hint: "Find past chats" },
  { id: "models", label: "Models & Connections", shortcut: "", hint: "Manage providers" },
  { id: "settings", label: "Open settings", shortcut: "", hint: "Appearance and preferences" },
  { id: "status", label: "Git status", shortcut: "", hint: "Check the last Git receipt" },
  { id: "fetch", label: "Git fetch", shortcut: "", hint: "Update the tracking branch" },
  { id: "pull", label: "Git pull", shortcut: "", hint: "Fast-forward the current branch" },
  { id: "push", label: "Git push", shortcut: "", hint: "Publish the current branch" },
] as const;

function isGitCommand(id: ChatCommand): id is "status" | "fetch" | "pull" | "push" {
  return id === "status" || id === "fetch" || id === "pull" || id === "push";
}

function chatShortcut(event: KeyboardEvent, hosted: boolean) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey === event.metaKey) return null;
  const key = event.key.toLowerCase();
  if (event.shiftKey) return key === "f" && event.ctrlKey ? "search" : null;
  if (hosted) return null;
  return key === "k" ? "palette" : key === "n" ? "new" : null;
}

function ChatCommandPalette({ onDismiss, onChoose, newBlocked, gitBlocked }: {
  onDismiss: () => void;
  onChoose: (id: ChatCommand) => void;
  newBlocked: string;
  gitBlocked: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = chatCommands.filter(item =>
    (!isGitCommand(item.id) || !gitBlocked || !!query.trim()) &&
    terms.every(term => (item.label + " " + item.hint + " " + item.shortcut).toLowerCase().includes(term)));
  const showGit = matches.some(item => isGitCommand(item.id));

  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    search.current?.focus();
    return () => panel.close();
  }, []);

  return (
    <dialog className="ask-command-palette" ref={dialog} aria-label="Chat commands"
      onCancel={event => { event.preventDefault(); onDismiss(); }}
      onClick={event => { if (event.target === event.currentTarget) onDismiss(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") { event.preventDefault(); onDismiss(); return; }
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".ask-command-actions button:enabled"));
        if (event.key === "Enter" && event.target === search.current) {
          event.preventDefault();
          if (!event.repeat) buttons[0]?.click();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const index = buttons.findIndex(button => button === event.target);
          const next = index < 0
            ? event.key === "ArrowDown" ? 0 : buttons.length - 1
            : index + (event.key === "ArrowDown" ? 1 : -1);
          (buttons[next] ?? search.current)?.focus();
        }
      }}>
      <div className="ask-command-body">
        <div className="ask-command-search">
          <input type="search" ref={search} placeholder="Search commands" aria-label="Search commands"
            value={query} onChange={event => setQuery(event.target.value)} />
          <button type="button" aria-label="Close commands" onClick={onDismiss}>Esc</button>
        </div>
        <div className="ask-command-actions">
          {matches.map(item => (
            <button key={item.id} type="button" disabled={isGitCommand(item.id) ? !!gitBlocked : item.id === "new" && !!newBlocked}
              aria-describedby={isGitCommand(item.id) ? "ask-git-command-help" : undefined}
              onClick={() => onChoose(item.id)}>
              <span>{item.label}</span>
              {isGitCommand(item.id) ? <small>{item.hint}</small>
                : item.id === "new" && newBlocked ? <small>{newBlocked}</small>
                : item.shortcut && <kbd>{item.shortcut}</kbd>}
            </button>
          ))}
          {showGit && <p id="ask-git-command-help" role="status">{gitBlocked || "Choose a Git command to draft it in chat."}</p>}
          {!matches.length && <p role="status">No matching commands. Try another word.</p>}
        </div>
      </div>
    </dialog>
  );
}

function InlineDiffReceipts({ events }: { events: ExecutionEvent[] }) {
  const [open, setOpen] = useState(false);
  const diffs = events.filter(event => event.kind === "tool" && event.tool === "git_diff");
  if (!diffs.length) return null;
  return (
    <details className="ask-inline-diff-view" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{diffs.length === 1 ? "Git diff receipt" : "Git diff receipts (" + diffs.length + ")"}</summary>
      {open && diffs.map((event, index) => <Receipt event={event} key={index} />)}
    </details>
  );
}

export function AskPaige({ preferenceDraft, visible, enabledSkills, requestedSkillId, onSkillRequestHandled, onNavigate, onToggleTheme,
  skills, onInstalled, onUseInstalled, onDraftAvailability }: {
  visible: boolean;
  enabledSkills: string[];
  skills: SkillInfo[];
  onInstalled: (skill: InstalledSkill) => void;
  onUseInstalled: (skill: InstalledSkill) => void;
  requestedSkillId: string | null;
  onSkillRequestHandled: () => void;
  onNavigate: (screen: Screen) => void;
  onToggleTheme: () => void;
  preferenceDraft: RefObject<((instruction: string) => boolean) | null>;
  onDraftAvailability: (available: boolean) => void;
}) {
  const hosted = !hostAdapter.isNative;
  const navigation = useWorkspaceHistory();
  const askRoute = navigation?.route.screen === "ask" ? navigation.route : undefined;
  const owner = useContext(OwnerContext);
  const workbenchTabs: readonly WorkbenchTab[] = hosted ? hostedWorkbenchTabs : nativeWorkbenchTabs;
  const ask = useAsk();
  const canSendOnHost = !hosted || (!!ask.status && hasVerifiedHostedSendScope());
  const broker = useBroker();
  const [browserInput, setBrowserInput] = useState("");
  const [desktopDrafts] = useState(() => createNativeComposerDrafts((chatId, request) =>
    invoke("chat_composer_draft", { chatId, request })));
  useSyncExternalStore(desktopDrafts.subscribe, desktopDrafts.snapshot);
  const [websiteDraftRecovery, setWebsiteDraftRecovery] = useState<WebsiteDraftRecovery | null>(null);
  // A project chosen for a brand-new conversation before any message exists.
  // It is pinned to the conversation record when the first message is sent —
  // never before, so picking a project never creates an empty record.
  const [pendingWorkspace, setPendingWorkspace] = useState<string | null>(null);
  // A hosted Temporary intent for a brand-new draft. Once a conversation
  // exists its server-reported mode governs; this flag only covers the
  // pre-send draft.
  const [temporaryDraft, setTemporaryDraft] = useState(false);
  const [mode, setMode] = useState<AskMode>("plan");
  const [leftOpen, setLeftOpen] = useState(() => !window.matchMedia("(max-width: 720px)").matches);
  const [focusMode, setFocusMode] = useState(false); // presentation-only: never rewrites leftOpen/rightOpen choices
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceOwner] = useState(() => Symbol());
  const [autoVoiceOwner] = useState(() => Symbol());
  const [autoVoiceTurn, setAutoVoiceTurn] = useState<string | null>(null);
  const submittedVoice = useRef<{ turn: string; chat: string; voiceSession: number | null } | null>(null);
  const voiceSession = useRef(0);
  const interruptedSend = useRef(false);
  const versionCache = useRef(new Map<string, DraftVersion[]>());
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 1020px)").matches);
  const [compactHistory, setCompactHistory] = useState(() => window.matchMedia("(max-width: 720px)").matches);
  const [rightOpen, setRightOpen] = useState(false);
  const [workbenchTab, setWorkbenchTab] = useState<WorkbenchTab>("Changes");
  const [terminalRoots, setTerminalRoots] = useState<string[]>([]);
  const [approvalPreview, setApprovalPreview] = useState<ExecutionEvent | null>(null);
  const [openingApproval, setOpeningApproval] = useState<string | null>(null);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [visualPreviewId, setVisualPreviewId] = useState<string | null>(null);
  const [composerMenu, setComposerMenu] = useState<ComposerMenu | null>(null);
  const [skillQuery, setSkillQuery] = useState("");
  const [skillId, setSkillId] = useState<string | null>(null);
  const [focusSkillComposer, setFocusSkillComposer] = useState(false);
  const selectedSkill = skills.find((skill) => skill.id === skillId && enabledSkills.includes(skill.id));
  const matchingSkills = skills.filter((skill) => enabledSkills.includes(skill.id)
    && `${skill.name} ${skill.description}`.toLowerCase().includes(skillQuery.trim().toLowerCase()));
  useEffect(() => {
    if (composerMenu === "options" || composerMenu === "workflows") {
      document.querySelector<HTMLButtonElement>("#ask-composer-options button:not(:disabled)")?.focus();
    }
  }, [composerMenu]);
  const menuButton = useRef<HTMLButtonElement>(null);
  const workbenchToggle = useRef<HTMLButtonElement>(null);
  const historyToggle = useRef<HTMLButtonElement>(null);
  const workbenchOrigin = useRef<HTMLButtonElement | null>(null);
  const openedLivePlan = useRef<ExecutionEvent | null>(null);
  const [workflowDraft, setWorkflowDraft] = useState<WorkflowTemplate | null>(null);
  const [workflowIntentText, setWorkflowIntentText] = useState<string | null>(null);
  const [visualProposalOnly, setVisualProposalOnly] = useState(false);
  const [workflowChoices, setWorkflowChoices] = useState<WorkflowTemplate[]>([]);
  const [skipIntentText, setSkipIntentText] = useState<string | null>(null);
  const [restartBeforeTests, setRestartBeforeTests] = useState(false);
  const [workflowFile, setWorkflowFile] = useState("");
  const [beforePng, setBeforePng] = useState("");
  const [captureWindow, setCaptureWindow] = useState(false);
  const startupRecovery = useRef<string | null>(null);
  const composerMode = workflowDraft && !visualProposalOnly ? "build" : mode;
  const [inspectTurn, setInspectTurn] = useState<string | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const requestedChat = askRoute?.chat;
  const currentChatRequest = useRef(requestedChat);
  currentChatRequest.current = requestedChat;
  const historyRead = useRef(0);
  const missingHostedReply = useRef<HostedReply | null>(null);
  // Saved conversations use their own binding. Keep the unsent choice in its draft.
  useEffect(() => { if (activeChatId) { setPendingWorkspace(null); setTemporaryDraft(false); } }, [activeChatId]);
  const [chatQuery, setChatQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [teamPicker, setTeamPicker] = useState(false);
  const [projectPicker, setProjectPicker] = useState(false);
  const [accessRequest, setAccessRequest] = useState<FolderRequest | null>(null);
  const [addedFolder, setAddedFolder] = useState<string | null>(null);
  const [openOptionsId, setOpenOptionsId] = useState<string | null>(null);
  const [closedProjects, setClosedProjects] = useState<Set<string>>(new Set());
  const [projectHome, setProjectHome] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectEntry[]>([]);
  const [bookmarks, setBookmarks] = useState(savedFolders);
  const [folderNotice, setFolderNotice] = useState("");
  const [registryUnavailable, setRegistryUnavailable] = useState(false);
  const [addingFolder, setAddingFolder] = useState(false);
  const adding = useRef(false);
  const saveBookmark = (root: string) => {
    try { setBookmarks(rememberFolder(root)); return true; }
    catch { setFolderNotice("The folder couldn’t be saved to the list. Browse to select it again."); return false; }
  };
  const [projectOptionsRoot, setProjectOptionsRoot] = useState<string | null>(null);
  const [renamingProjectRoot, setRenamingProjectRoot] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [provisioning, setProvisioning] = useState(false);
  const [routePicker, setRoutePicker] = useState(false);
  const routeTrigger = useRef<HTMLButtonElement | null>(null);
  const routeList = useRef<HTMLDivElement>(null);
  const [skillHandoffError, setSkillHandoffError] = useState<string | null>(null);
  const [runningChatId, setRunningChatId] = useState<string | null>(null);
  const [chatPending, setChatPending] = useState(false);
  const [selectingNative, setSelectingNative] = useState(false);
  const [selectionFailed, setSelectionFailed] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [websiteDraft, setWebsiteDraft] = useState<WebsiteDraft | null>(null);
  useEffect(() => {
    if (!routePicker) return;
    requestAnimationFrame(() => routeList.current?.querySelector<HTMLButtonElement>("button")?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setRoutePicker(false);
      routeTrigger.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [routePicker]);

  const activeWebsiteDraft = useRef<WebsiteDraft | null>(null);
  const finishActiveWebsiteDraft = () => {
    const draft = activeWebsiteDraft.current;
    activeWebsiteDraft.current = null;
    if (draft) finishWebsiteDraft(draft);
  };
  const recheckActiveWebsiteDraft = () => {
    const draft = activeWebsiteDraft.current;
    const scope = getHostedConversationScope();
    if (!draft || draft.scope === scope) return true;
    activeWebsiteDraft.current = null;
    setBrowserInput("");
    setWebsiteDraftRecovery({ reason: scope ? 403 : "retry", expiresAt: draft.expiresAt });
    return false;
  };
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [contextRefs, setContextRefs] = useState<string[]>([]);
  const [chatModels, setChatModels] = useState(readChatModels);
  const [newChatModel, setNewChatModel] = useState<string | null>(null);
  const savedModel = ask.status?.selection === "manual" ? ask.status.manual_pin : ask.status ? "auto" : null;
  const chatModelOverride = (activeChatId ? chatModels[activeChatId] : newChatModel) ?? null;
  const modelChoice = chatModelOverride ?? savedModel;
  const drafts = useRef(new Map<string, ChatDraft>());
  const [slashOpen, setSlashOpen] = useState(false);
  const [atOpen, setAtOpen] = useState(false);
  const [atQuery, setAtQuery] = useState("");
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachQuery, setAttachQuery] = useState("");
  // Relative paths are meaningful only in the folder and conversation that listed them.
  const [fileOrigin, setFileOrigin] = useState<ChatDraft["fileOrigin"]>(null);
  const [listing, setListing] = useState<{ chat: string | null; root: string; files: FileEntry[] } | null>(null);
  const [exportMsg, setExportMsg] = useState<{ id: string; text: string } | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const screenshotRef = useRef<HTMLInputElement>(null);
  const stylesheetRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const chatAction = useRef(false);
  const wasVisible = useRef(visible);

  useEffect(() => {
    // Returning to the window is a real staleness boundary, but rapid alt-tabs must not each start a
    // provider probe.
    if (visible && !wasVisible.current) void ask.refreshIfStale(60_000);
    wasVisible.current = visible;
  }, [visible, ask.refresh]);

  useEffect(() => {
    try { localStorage.setItem(chatModelPreference, JSON.stringify(chatModels)); }
    catch { /* Keep the active selection for this session. */ }
  }, [chatModels]);

  useEffect(() => {
    const drawer = window.matchMedia("(max-width: 1020px)");
    const history = window.matchMedia("(max-width: 720px)");
    const onDrawer = (event: MediaQueryListEvent) => setCompact(event.matches);
    const onHistory = (event: MediaQueryListEvent) => {
      setCompactHistory(event.matches);
      setLeftOpen(!event.matches);
    };
    drawer.addEventListener("change", onDrawer);
    history.addEventListener("change", onHistory);
    return () => {
      drawer.removeEventListener("change", onDrawer);
      history.removeEventListener("change", onHistory);
    };
  }, []);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) ?? null,
    [chats, activeChatId],
  );
  // Read by key at render time. A delayed restore in either composer can
  // never replace the current conversation or edit its workflow, files or mode.
  const input = hosted ? browserInput : desktopDrafts.body(activeChatId, activeChat?.temporary);
  const activeDraftAllowed = !hosted && historyLoaded && (activeChatId === null
    || (!!activeChat && !activeChat.archived));
  const draftReady = hosted || (activeDraftAllowed && desktopDrafts.ready(activeChatId, activeChat?.temporary));
  const canSubmit = !selectionFailed && websiteDraftRecovery === null && canSendOnHost && draftReady;
  const setInput = (text: string) => {
    if (!draftReady) return;
    if (hosted) setBrowserInput(text);
    else void desktopDrafts.change(activeChatId, text, activeChat?.temporary);
  };
  // Server-reported Temporary mode wins. The draft flag only covers a new
  // conversation before its first accepted turn; the adapter's per-chat mode
  // covers a just-opened conversation whose summary is still loading.
  const temporaryChat = hosted && (activeChat?.temporary === true
    || (activeChatId !== null && getHostedChatMode(activeChatId) === "temporary")
    || (activeChatId === null && temporaryDraft));
  const messages = activeChat?.messages;
  const replyTurns = useMemo(() => new Set((messages ?? []).flatMap(m =>
    m.role === "assistant" && m.turn_id ? [m.turn_id] : [])), [messages]);
  useEffect(() => {
    const sent = submittedVoice.current;
    if (!sent || ask.settledTurn !== sent.turn || sent.chat !== activeChatId) return;
    const receipt = ask.hostedReply;
    if (hosted && (receipt?.turn_id !== sent.turn || receipt.chat_id !== sent.chat)) return;
    if (hosted && receipt?.state !== "FINAL") {
      submittedVoice.current = null;
      return;
    }
    const row = receipt?.rowId ?? sent.turn;
    const reply = messages?.find((message) => message.role === "assistant" && message.turn_id === row);
    if (!reply) return;
    submittedVoice.current = null;
    if (!visible || !hosted) return;
    const prefs = readVoicePrefs();
    if (sent.voiceSession !== null) {
      if (voiceOpen && sent.voiceSession === voiceSession.current) sharedSpeech.speak(reply.text, { ...prefs, owner: voiceOwner, intent: sent.turn });
    } else if (prefs.autoSpeak && !voiceOpen) {
      setAutoVoiceTurn(row);
      sharedSpeech.speak(reply.text, { ...prefs, owner: autoVoiceOwner, intent: sent.turn });
    }
  }, [activeChatId, ask.hostedReply, ask.settledTurn, autoVoiceOwner, hosted, messages, visible, voiceOpen, voiceOwner]);
  useEffect(() => {
    if (!visible) {
      voiceSession.current += 1;
      setVoiceOpen(false);
      sharedSpeech.stop();
    }
  }, [visible]);
  const team = activeChat?.team;
  const specialists = [...(activeChat?.specialists ?? []), ...(team?.members ?? [])];
  const pinnedWorkspace = activeChat?.project_roots[0];
  const authorizedWorkspace = broker.status?.root;
  const noProject = !!activeChat?.no_project;
  const selectedRoot = pinnedWorkspace ?? (activeChatId ? null : pendingWorkspace);
  const accessUncertain = !!broker.status?.scope_unverifiable;
  const selectedAccess = !!(!noProject && !accessUncertain && selectedRoot && broker.status?.granted
    && broker.status.read && authorizedWorkspace === selectedRoot);
  const pinnedReady = !pinnedWorkspace || selectedAccess;
  const hasProjectFiles = attachments.length > 0 || contextRefs.length > 0;
  const scopedWorkflow = !!workflowDraft && !!(workflowFile.trim() || beforePng.trim());
  const [workflowRoot, setWorkflowRoot] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!scopedWorkflow) setWorkflowRoot(null);
    else if (!workflowRoot && selectedRoot) setWorkflowRoot(selectedRoot);
  }, [scopedWorkflow, workflowRoot, selectedRoot]);
  const originMatches = !!fileOrigin && fileOrigin.chat === activeChatId && fileOrigin.root === selectedRoot;
  const fileMismatch = hasProjectFiles && (!originMatches || !selectedAccess);
  const fileNotice = "These files need their original folder. Review access or remove the files and select them again.";
  const listMatches = !!listing && listing.chat === activeChatId && listing.root === selectedRoot && selectedAccess;
  const labFiles = listMatches ? listing.files : [];
  // A Build turn with no folder is not a safe sandbox, it is an empty workspace: she can
  // still answer, research and draft, but no file exists for her to edit. The control
  // states that instead of letting Build look armed.
  const scopedWorkspace = !!pinnedWorkspace || !!pendingWorkspace;
  const savedTask = activeChat?.resume;
  const lastPause = savedTask && activeChat?.execution.slice().reverse().find((event) =>
    event.turn_id === savedTask.turn_id && event.tool === "task_paused");
  const pauseExplanation = lastPause && lastPause.summary.startsWith("I") ? lastPause.summary : undefined;
  const hasArchived = chats.some((c) => c.archived);
  // Browsing never activates another project in the native broker. Keep the
  // running transcript mounted and its turn, approval and composer together.
  const [readingId, setReadingId] = useState<string | null>(null);
  const running = !hosted && (ask.busy || runningChatId !== null);
  // The existing draft map uses "" for the unsent composer. This is a view only.
  // No chat, project grant, pending send, or second execution owner is created.
  const readingNew = !hosted && readingId === "";
  const reading = readingNew ? { id: "", title: "New chat", archived: false, temporary: false, messages: [] }
    : !hosted && readingId && readingId !== activeChatId
      ? chats.find(chat => chat.id === readingId) : undefined;
  // A reader can prepare a choice. Only the destination's ordinary composer
  // can request access or change a binding, after explicit confirmation.
  const [folderReview, setFolderReview] = useState<{scope: string; root: string} | null>(null);
  const destination = reading ? chats.find(c => c.id === reading.id) : activeChat;
  const destinationRoot = readingNew ? drafts.current.get("")?.pendingRoot ?? null
    : reading ? destination?.project_roots[0] ?? null : selectedRoot;
  const destinationId = reading?.id ?? activeChatId;
  const reviewScope = !hosted && visible && !destination?.archived && (!destinationId || destination)
    ? JSON.stringify([owner?.ownerAccount, destinationId || null, destination?.created_at,
        destinationRoot, !!destination?.no_project, !!destination?.temporary]) : null;
  const reviewChoices = reviewScope && (reading || folderReview)
    ? folderChoices(destination?.project_connections ?? [], projects.map(row => row.root),
        bookmarks, broker.status?.remembered_roots ?? [])
        .filter(root => !isProjectHome(root, projectHome)
          && (!destinationRoot || folderKey(root) !== folderKey(destinationRoot))) : [];
  const proposedFolder = folderReview && folderReview.scope === reviewScope && reviewChoices.includes(folderReview.root)
    ? folderReview.root : null;
  useEffect(() => {
    if (folderReview && (!proposedFolder || (!reading && running) || selectionFailed)) setFolderReview(null);
  }, [folderReview, proposedFolder, reading, running, selectionFailed]);
  const readingPane = useRef<HTMLDivElement>(null);
  const readingInput = useRef<HTMLTextAreaElement>(null);
  const activatingChat = !!reading && !running;
  // Windows can expose the destination address before chat_select finishes.
  // Conceal the old editor, approvals and timeline for that entire transition.
  const switchingChat = !hosted && !reading && !running && !teamPicker && visible &&
    // null explicitly requests New. Only undefined means no chat destination.
    // Keep startup recovery accessible if the initial list could not be read.
    (selectingNative || (historyLoaded && requestedChat !== undefined && requestedChat !== activeChatId));
  // A specialist draft belongs to the open conversation. Keep Cancel and the
  // draft available even when the user presses Back during team setup.
  useLayoutEffect(() => {
    if (visible && !hosted && teamPicker && requestedChat !== undefined && requestedChat !== activeChatId) {
      navigation?.navigate({ screen: "ask", chat: activeChatId }, true);
    }
  }, [visible, hosted, teamPicker, requestedChat, activeChatId, navigation]);
  const reviewReadingDraft = !!reading && needsDraftReview(drafts.current.get(reading.id));
  const readingDraftAllowed = !!reading && !reading.archived;
  const readingReady = readingDraftAllowed && desktopDrafts.ready(readingId || null, reading?.temporary);
  const pendingDraft = !hosted && desktopDrafts.pending(reading ? reading.id || null : activeChatId);
  const [savingDraft, setSavingDraft] = useState(false);
  useEffect(() => {
    if (!pendingDraft) { setSavingDraft(false); return; }
    // Avoid flashing a status line for every keystroke.
    const timer = window.setTimeout(() => setSavingDraft(true), 600);
    return () => window.clearTimeout(timer);
  }, [pendingDraft, activeChatId, readingId]);
  useEffect(() => {
    if (activeDraftAllowed) void desktopDrafts.open(activeChatId, activeChat?.temporary);
  }, [desktopDrafts, activeDraftAllowed, activeChatId, activeChat?.temporary]);
  useEffect(() => {
    if (readingDraftAllowed) void desktopDrafts.open(readingId || null, reading?.temporary);
  }, [desktopDrafts, readingDraftAllowed, readingId, reading?.temporary]);
  const readingOffsets = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const pane = readingPane.current;
    if (readingId === "") {
      readingInput.current?.focus({preventScroll:true});
      return;
    }
    if (!pane || !readingId) return;
    pane.scrollTop = readingOffsets.current.get(readingId) ?? pane.scrollHeight;
    pane.focus({ preventScroll: true });
  }, [readingId]);
  const runVisible = runningChatId !== null && runningChatId === activeChatId;
  const showLiveReply = ask.busy && !ask.settledTurn
    && (runVisible || (chatPending && runningChatId === null && activeChatId === null));
  const startingReply = showLiveReply && ask.activeTurnId === null;
  const [startedAt, setStartedAt] = useState(() => performance.now());
  useLayoutEffect(() => {
    if (!hosted && ask.busy) setStartedAt(performance.now());
  }, [hosted, ask.busy]);
  const preparingTurn = !hosted && ask.busy && ask.activeTurnId === null;
  const refreshingReply = !hosted && runVisible && !ask.busy && !!ask.settledTurn
    && !activeChat?.recorded_turn_ids.includes(ask.settledTurn);
  const canDraftNext = !hosted && runVisible && showLiveReply && !preparingTurn && !chatPending;
  const lastActivity = ask.liveActivity[ask.liveActivity.length - 1];
  // useAsk admits only events for the current attempt. A specialist progress
  // report does not settle its parent's outstanding review. Never look past
  // an approval decision, tool result or a change in the active turn.
  const pendingApproval = useMemo(() => {
    if (!runVisible || !ask.busy || ask.stopping || !ask.activeTurnId) return null;
    for (let i = ask.liveActivity.length - 1; i >= 0; i--) {
      const event = ask.liveActivity[i];
      if (event.turn_id !== ask.activeTurnId) return null;
      if (event.kind === "handoff" || event.kind === "progress") continue;
      return event.kind === "approval" && ["awaiting_review", "awaiting_confirmation"].includes(event.outcome)
        ? event : null;
    }
    return null;
  }, [runVisible, ask.busy, ask.stopping, ask.activeTurnId, ask.liveActivity]);
  const requestId = pendingApproval ? readReceipt(pendingApproval).review_id : undefined;
  const readerCanReview = pendingApproval?.outcome === "awaiting_review"
    && typeof requestId === "string" && !!requestId && openingApproval !== requestId;
  const lastTool = ask.toolEvents[ask.toolEvents.length - 1];
  const currentTool = lastTool?.stage === "start" ? lastTool.tool
    : !lastTool && lastActivity?.kind === "tool_start" && lastActivity.turn_id === ask.activeTurnId ? lastActivity.tool : undefined;
  const liveMessage = liveRunLabel(lastActivity, currentTool, startingReply);
  // One status at the answer, until there is text to read. Never show a
  // tool action on the strength of the prompt or an earlier chat.
  const activeStep = !startingReply && (!!currentTool
    || lastActivity?.kind === "handoff" || (lastActivity?.tool === "model_recovery" && lastActivity.outcome === "retrying")
    || lastActivity?.tool === "workflow_restart_test" || lastActivity?.tool === "workflow_batch_continued");
  // Tool start precedes user review. Only the matching apply event confirms an edit is underway.
  const editing = lastActivity?.tool === "write_file" && lastActivity.outcome === "applying";
  const phase = ask.activeTurnId && ask.phase?.turn_id === ask.activeTurnId ? ask.phase.summary : "";
  const waitedSecs = useElapsedSeconds(startedAt, ask.busy);
  const waiting = waitingForRoute(modelChoice, ask.status?.gateways, waitedSecs);
  const inlineStatus = refreshingReply ? "Refreshing the conversation…"
    : ask.stopping ? "Stopping…"
    : startingReply ? "Preparing your message…"
    : phase ? phase
    : editing ? "Applying the approved edit…"
    : currentTool === "write_file" && !editing ? "Preparing a proposed edit…"
    : currentTool === "run_command" ? "Project command requested…"
    : activeStep ? liveMessage
    : waiting.text;
  const replying = showLiveReply && ask.busy && !!ask.liveText && !ask.stopping && !refreshingReply
    && !pendingApproval && !phase && !activeStep;
  const waitTone = waiting.tone;
  const workspaceAccess = accessUncertain ? "Access could not be verified"
    : noProject || !selectedRoot ? "No project selected"
    : selectedAccess ? (broker.status?.write ? "Project access granted" : "Read-only project")
    : broker.status?.read && authorizedWorkspace !== selectedRoot ? "A different project has access"
    : "Access needed";

  const refreshChats = async (preferredId = activeChatId, expected?: HostedReply): Promise<ChatListResult> => {
    const stamp = ++historyRead.current;
    const res = await readChatList(preferredId, expected).finally(recheckActiveWebsiteDraft);
    if (stamp === historyRead.current) {
      // The original read hydrates exactly one conversation. Keep the other
      // visible conversations’ previously read messages on this session.
      setChats((prior) => hosted ? res.chats.map((chat) => chat.id === res.active_id || chat.message_count === undefined
        ? chat : { ...chat, messages: prior.find((entry) => entry.id === chat.id)?.messages ?? [] }) : res.chats);
    }
    return res;
  };

  const filteredChats = useMemo(() => {
    const q = chatQuery.trim().toLowerCase();
    return chats.filter(
      (c) => c.archived === showArchived && (!q || c.title.toLowerCase().includes(q) ||
        [...(c.specialists ?? []), ...(c.team?.members ?? [])]
          .some((member) => `${member.name} ${member.slug}`.toLowerCase().includes(q)) ||
        c.messages.some((m) => m.text.toLowerCase().includes(q))),
    );
  }, [chats, chatQuery, showArchived]);
  const temporaryChats = useMemo(() => filteredChats.filter((c) => c.temporary), [filteredChats]);
  const standardChats = useMemo(() => filteredChats.filter((c) => !c.temporary), [filteredChats]);
  const projectChats = useMemo(() => {
    const groups = new Map<string, { root: string | null; chats: Chat[] }>();
    for (const chat of standardChats) {
      const root = chat.project_roots[0] ?? null;
      const key = root ? rootKeyOf(root) : "";
      const existing = groups.get(key);
      if (existing) existing.chats.push(chat);
      else groups.set(key, { root, chats: [chat] });
    }
    return [...groups.entries()];
  }, [standardChats]);
  const independentChats = projectChats.find(([key]) => key === "")?.[1].chats ?? [];
  const projectGroups = useMemo(() => {
    type ProjectGroup = { root: string; chats: Chat[]; name?: string };
    const groups = new Map<string, ProjectGroup>();
    for (const [, group] of projectChats) {
      if (!group.root) continue;
      groups.set(rootKeyOf(group.root), { root: group.root, chats: group.chats });
    }
    for (const item of folderChoices(projects.map(p => p.root), bookmarks, broker.status?.remembered_roots ?? [], [authorizedWorkspace])) {
      if (hosted || isProjectHome(item, projectHome)) continue;
      const key = rootKeyOf(item);
      const group = groups.get(key) ?? {root:item, chats:[]};
      groups.set(key, {...group, name: projects.find(p => rootKeyOf(p.root) === key)?.name});
    }
    return [...groups.entries()];
  }, [projectChats, projects, bookmarks, broker.status, authorizedWorkspace, hosted, projectHome]);

  useEffect(() => {
    let mounted = true;
    const fromWebsite = hosted && isWebsiteDraftEntry(window.location.search);
    (async () => {
      try {
        const initial = currentChatRequest.current;
        const preferredId = hosted && !fromWebsite ? initial ?? readHostedChatSelection() : null;
        const res = await readChatList(preferredId, undefined, fromWebsite);
        if (!mounted) return;
        setChats(res.chats);
        setHistoryLoaded(true);
        if (fromWebsite) {
          const draft = readWebsiteDraft();
          setWebsiteDraft(draft);
          setWebsiteDraftRecovery((recovery) => !draft && recovery ? expiredWebsiteDraft : null);
          return;
        }
        if (res.reply_unconfirmed) setChatError("The saved reply couldn’t be confirmed in this conversation.");
        const byId = res.chats.find((c) => c.id === res.active_id);
        const fallback = res.chats.find((c) => !c.archived);
        startupRecovery.current = byId?.resume?.restart_ready ? byId.id : null;
        const recoveringDraft = hosted && preferredId === null && hasPendingHostedSend(null);
        const id = recoveringDraft || initial === null ? null : byId?.id ?? fallback?.id ?? null;
        setActiveChatId(id);
        const pending = hosted && id ? pendingHostedReply(id) : null;
        if (pending && ask.observeHostedReply(pending)) setRunningChatId(pending.chat_id);
        setShowArchived(byId?.archived ?? false);
      } catch (error) {
        if (!mounted) return;
        const draft = fromWebsite ? readWebsiteDraft() : null;
        if (draft) {
          const status = error instanceof HostAdapterError ? error.httpStatus : undefined;
          setWebsiteDraftRecovery({
            reason: status === 401 || status === 403 ? status : "retry",
            expiresAt: draft.expiresAt,
          });
        } else {
          setWebsiteDraftRecovery(null);
          setChatError(String(error));
        }
        // Only the website can recover an entry draft without its conversation list.
        // A failed desktop read must leave the startup selection and bookmark pending.
        if (hosted) setHistoryLoaded(true);
      }
    })();
    return () => { mounted = false; };
  }, [historyAttempt]);

  useEffect(() => {
    if (!websiteDraftRecovery || websiteDraftRecovery.reason === "expired") return;
    const timer = window.setTimeout(() => {
      setWebsiteDraftRecovery((current) => current === websiteDraftRecovery ? expiredWebsiteDraft : current);
    }, Math.max(0, websiteDraftRecovery.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [websiteDraftRecovery]);

  useEffect(() => {
    if (hosted && activeChatId) rememberHostedChatSelection(activeChatId);
  }, [hosted, activeChatId]);

  // Use the visible conversation for accessibility and browser history. While
  // switching, never pair the new address with the outgoing project or Rename.
  // A destination title is presentation only. Grants still follow native selection.
  const openingTitle = switchingChat && requestedChat
    ? chats.find(chat => chat.id === requestedChat)?.title?.trim() : undefined;
  const headerTitle = switchingChat ? (openingTitle || "Opening conversation…") : reading?.title;
  const pageTitle = (headerTitle ?? activeChat?.title)?.trim();
  useLayoutEffect(() => {
    if (visible) document.title = pageTitle ? pageTitle + " · Ask PAIGE" : "New conversation · Ask PAIGE";
  }, [visible, pageTitle]);
  useLayoutEffect(() => {
    if (!visible) return;
    return () => { document.title = "Ask PAIGE"; };
  }, [visible]);

  // Reopen the draft left in this tab after a reload, once per conversation.
  const restoredDraftFor = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!hosted || !visible || !(historyLoaded || chatError)) return;
    const current = String(activeChatId);
    if (restoredDraftFor.current === current) return;
    restoredDraftFor.current = current;
    if (input) return;
    const saved = readComposerDraft(sessionStorage, composerDraftKey(getHostedConversationScope(), activeChatId));
    if (saved) setBrowserInput(saved);
    if (activeChatId === null) {
      setTemporaryDraft(readTemporaryDraft(sessionStorage, temporaryDraftKey(getHostedConversationScope(), null)));
    }
  }, [visible, historyLoaded, hosted, chatError, activeChatId]);

  useEffect(() => {
    const id = startupRecovery.current;
    if (!visible || !historyLoaded || !id || id !== activeChatId || ask.busy) return;
    startupRecovery.current = null;
    setRunningChatId(id);
    void ask.resume(id, undefined, false, true).then(started => {
      if (!started) setRunningChatId(null);
    });
  }, [visible, historyLoaded, activeChatId, ask.busy, ask.resume]);

  const refreshSettledChats = useEffectEvent((reply: HostedReply | null) => {
    if (reply) missingHostedReply.current = reply;
    return refreshChats(reply?.chat_id ?? activeChatId, reply ?? undefined).then(() => {
      if (missingHostedReply.current === reply) missingHostedReply.current = null;
    });
  });

  useEffect(() => {
    if (!ask.settledTurn) return;
    let mounted = true;
    const stamp = hosted ? undefined : ++historyRead.current;
    const load = hosted ? refreshSettledChats(ask.hostedReply) : readChatList().then(async ({ chats }) => {
      // The native selection restores the current local workspace after a turn.
      if (mounted) {
        await invoke("chat_select");
        await broker.refreshStatus();
      }
      if (mounted && stamp === historyRead.current) setChats(chats);
    });
    void load.then(() => {
      if (mounted) {
        if (ask.hostedReply) setChatError(null);
        setRunningChatId(null);
      }
    }).catch((error) => {
      if (mounted) {
        setChatError(String(error));
        setRunningChatId(null);
      }
    });
    return () => { mounted = false; };
  }, [ask.settledTurn, ask.hostedReply, hosted]);

  useEffect(() => {
    setListing(null);
    if (!(atOpen || attachOpen) || !selectedAccess || !selectedRoot) return;
    let mounted = true;
    (async () => {
      try {
        const files = await invoke<FileEntry[]>("broker_list_files", { expectedRoot: selectedRoot });
        if (mounted) setListing({ chat: activeChatId, root: selectedRoot, files });
      } catch { /* not granted — pickers show the grant hint */ }
    })();
    broker.refreshStatus();
    return () => { mounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atOpen, attachOpen, activeChatId, selectedRoot, selectedAccess]);

  useLayoutEffect(() => {
    followLatest.current = true;
    setAwayFromLatest(false);
  }, [activeChatId, teamPicker]);

  const initialReading = useRef(true);
  useLayoutEffect(() => {
    const transcript = transcriptRef.current;
    if (hosted || !historyLoaded || !visible || !transcript || !initialReading.current) return;
    initialReading.current = false;
    // The native store decides which conversation opens. Never use the bookmark as a selector.
    if (!activeChat || activeChat.temporary || activeChat.archived || ask.busy || chatError ||
        currentChatRequest.current !== undefined || navigation?.pendingScroll("thread-" + activeChat.id)) return;
    if (restoreReading(transcript, activeChat)) {
      followLatest.current = false;
      setAwayFromLatest(true);
    }
  }, [hosted, historyLoaded, visible, activeChat, ask.busy, chatError, navigation]);

  useLayoutEffect(() => {
    const view = transcriptRef.current;
    if (hosted || !view || !visible || !historyLoaded || !activeChat || chatError ||
        activeChat.temporary || activeChat.archived || teamPicker) return;
    let frame = 0;
    const save = () => rememberReading(view, activeChat, followLatest.current);
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; save(); });
    };
    view.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("pagehide", save);
    return () => {
      cancelAnimationFrame(frame);
      view.removeEventListener("scroll", schedule);
      window.removeEventListener("pagehide", save);
    };
  }, [hosted, historyLoaded, visible, activeChat, chatError, teamPicker]);

  useLayoutEffect(() => {
    const transcript = transcriptRef.current;
    if (!transcript) return;
    if (navigation?.pendingScroll("thread-" + (activeChatId ?? "new")) && !ask.busy) return;
    // An empty welcome reads from the top; active conversations follow the tail.
    if (!messages?.length && !showLiveReply && !runVisible) transcript.scrollTop = 0;
    else if (followLatest.current) transcript.scrollTop = transcript.scrollHeight;
  }, [activeChatId, teamPicker, visible, messages, showLiveReply, runVisible, startingReply, ask.toolEvents, ask.liveActivity, ask.liveText, inlineStatus, rightOpen, leftOpen]);

  const onTranscriptScroll = () => {
    const transcript = transcriptRef.current;
    if (!transcript) return;
    const away = transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop > 72;
    followLatest.current = !away;
    setAwayFromLatest(away);
  };

  const jumpToLatest = () => {
    const transcript = transcriptRef.current;
    if (!transcript) return;
    followLatest.current = true;
    transcript.focus({ preventScroll: true });
    transcript.scrollTop = transcript.scrollHeight;
    setAwayFromLatest(false);
  };

  const filteredFiles = useMemo(() => {
    const q = atQuery.toLowerCase();
    return labFiles.filter((f) => f.rel_path.toLowerCase().includes(q)).slice(0, 12);
  }, [labFiles, atQuery]);

  const filteredAttach = useMemo(() => {
    const q = attachQuery.toLowerCase();
    return labFiles.filter((f) => f.rel_path.toLowerCase().includes(q)).slice(0, 12);
  }, [labFiles, attachQuery]);

  const brokerGranted = selectedAccess;
  const grantedWorkspace = brokerGranted ? authorizedWorkspace : null;
  const terminalWorkspace = broker.status?.terminal_available ? grantedWorkspace : null;
  useEffect(() => {
    if (!rightOpen || workbenchTab !== "Terminal" || !terminalWorkspace) return;
    setTerminalRoots((roots) => roots.includes(terminalWorkspace) ? roots : [...roots, terminalWorkspace]);
  }, [terminalWorkspace, rightOpen, workbenchTab]);
  const waitingForWorkspace = !!savedTask?.waiting_for_workspace;
  const needsTaskFolder = waitingForWorkspace && (!broker.status?.read || !grantedWorkspace);
  const needsSavedWorkspace = !!savedTask?.root && (grantedWorkspace?.toLowerCase() !== savedTask.root.toLowerCase()
    || broker.status?.read !== savedTask.read || broker.status?.write !== savedTask.write);
  const archivedChat = activeChat?.archived === true;
  useEffect(() => {
    if (!visible || !historyLoaded || !requestedSkillId) return;
    onSkillRequestHandled();
    const skill = skills.find((item) => item.id === requestedSkillId && enabledSkills.includes(item.id));
    if (!skill) {
      setSkillHandoffError("Enable this skill in Settings before using it in chat.");
    } else if (archivedChat) {
      setSkillHandoffError("Unarchive this chat or open another chat to use the skill.");
    } else if (ask.busy || chatPending || runningChatId || savedTask) {
      setSkillHandoffError("Finish or end the current task before choosing a skill.");
    } else if (projectPicker || teamPicker) {
      setSkillHandoffError("Close the current picker before choosing a skill.");
    } else if (workflowDraft === "research_v1" || (workflowDraft === "visual_qa_v1" && !skill.design)) {
      setSkillHandoffError("Finish or clear the workflow draft before choosing a skill.");
    } else {
      setSkillHandoffError(null);
      setSkillId(skill.id);
      setComposerMenu(null);
      if (compact) setRightOpen(false);
      if (compactHistory) setLeftOpen(false);
      setFocusSkillComposer(true);
    }
  }, [visible, historyLoaded, requestedSkillId, onSkillRequestHandled, enabledSkills, archivedChat,
    ask.busy, chatPending, runningChatId, savedTask, projectPicker, teamPicker, workflowDraft, compact, compactHistory]);
  useEffect(() => {
    if (!focusSkillComposer) return;
    setFocusSkillComposer(false);
    if (visible && selectedSkill) inputRef.current?.focus();
  }, [focusSkillComposer, visible, selectedSkill]);
  useEffect(() => {
    if (visible) void broker.refreshStatus();
  }, [visible, broker.refreshStatus]);

  const [scopeMode, setScopeMode] = useState<"observe" | "selected" | "full" | null>(null);

  const [homeSaved, setHomeSaved] = useState(false);
  const [scopeRefresh, setScopeRefresh] = useState(0);
  useEffect(() => {
    if (hosted || !visible) return;
    const refresh = () => { setScopeRefresh(value => value + 1); void broker.refreshStatus(); };
    window.addEventListener("paige-scope-changed", refresh);
    return () => window.removeEventListener("paige-scope-changed", refresh);
  }, [hosted, visible, broker.refreshStatus]);
  useEffect(() => {
    if (!visible) return;
    let current = true;
    void invoke<{ mode: "observe" | "selected" | "full"; profile_root?: string | null }>("scope_status")
      .then((status) => {
        if (!current) return;
        setScopeMode(status.mode);
        const home = hostAdapter.isNative ? status.profile_root ?? null : null;
        setProjectHome(home);
        setHomeSaved(!!home && savedFolders().some((folder) => isProjectHome(folder, home)));
      })
      .catch(() => {
        if (!current) return;
        setScopeMode(null);
        setProjectHome(null);
        setHomeSaved(false);
      });
    return () => { current = false; };
  }, [visible, scopeRefresh]);
  const projectWarning = accessUncertain ? "Access unverified"
    : !selectedRoot ? "No folder attached"
    : !selectedAccess ? "Check project access"
    : !broker.status?.write ? "Read-only project" : null;
  const scopeLabel = scopeMode === "observe" ? "Observe"
    : scopeMode === "full" ? "Full access"
    : scopeMode === "selected" ? "Selected scope"
      : "Scope unavailable";
  const scopeNote = scopeMode === "observe"
    ? "Read-only. No writes, terminal or effectful tools."
    : scopeMode === "full"
      ? "Ordinary operations inside approved folders, within your Windows account's own permissions."
      : scopeMode === "selected"
        ? "Only folders you approve in a chat or in Settings."
        : "Computer Access status could not be read. No effectful operations are authorized.";

  const withChatAction = async (action: () => Promise<void>) => {
    if (chatAction.current || (!hosted && !historyLoaded)) return;
    chatAction.current = true;
    setChatPending(true);
    setChatError(null);
    try {
      await action();
    } catch (error) {
      setChatError(String(error));
    } finally {
      chatAction.current = false;
      setChatPending(false);
    }
  };

  const retryWebsiteDraft = () => {
    if (websiteDraftRecovery && !readWebsiteDraft()) {
      setWebsiteDraftRecovery(expiredWebsiteDraft);
      return;
    }
    setChatError(null);
    setHistoryLoaded(false);
    setHistoryAttempt((attempt) => attempt + 1);
    // Chat switching is navigation. It keeps the cached connection state, the catalog and any running
    // Work untouched; it only refreshes if that cache has genuinely aged out.
    void ask.refreshIfStale();
  };

  const reloadConversations = () => {
    if (!hosted && !historyLoaded) {
      setChatError(null);
      setHistoryAttempt(attempt => attempt + 1);
      return;
    }
    if (hosted && !activeWebsiteDraft.current && isWebsiteDraftEntry(window.location.search)) {
      retryWebsiteDraft();
      return;
    }
    void withChatAction(async () => {
      const expected = missingHostedReply.current;
      const preferredId = activeChatId ?? (hosted ? readHostedChatSelection() : null);
      const loaded = await refreshChats(preferredId, expected ?? undefined);
      if (missingHostedReply.current === expected) missingHostedReply.current = null;
      if (loaded.reply_unconfirmed) setChatError("The saved reply couldn’t be confirmed in this conversation.");
      if (hosted && !activeChatId && !chats.length) setActiveChatId(loaded.active_id);
    });
  };

  const refreshProjects = async () => {
    if (hosted) return;
    setBookmarks(savedFolders());
    try {
      const rows = await invoke<ProjectEntry[]>("project_list");
      setProjects(rows.filter(row => !row.revoked));
      setRegistryUnavailable(false);
    } catch { setRegistryUnavailable(true); setProjects([]); }
  };
  useEffect(() => { if (visible) void refreshProjects(); }, [visible, projectPicker]);
  useEffect(() => {
    if (!visible || !projectPicker || accessRequest && (accessRequest.chat !== activeChatId || accessRequest.previous !== selectedRoot)) {
      setAccessRequest(null);
      if (!visible) setProjectPicker(false);
    }
  }, [visible, projectPicker, activeChatId, selectedRoot, accessRequest]);
  // Return focus in the close commit. A deferred frame can steal it from a
  // reopened picker or a customer who has already resumed typing.
  const folderReturn = useRef<HTMLButtonElement | null>(null);
  const dismissFolderPicker = () => {
    folderReturn.current = document.getElementById("ask-folder-title")
      ?.closest(".ask-main")?.querySelector<HTMLButtonElement>(".ap-ctx") ?? null;
    setProjectPicker(false);
  };
  useLayoutEffect(() => {
    const trigger = folderReturn.current;
    folderReturn.current = null;
    if (!visible || switchingChat || reading) return;
    if (projectPicker) document.getElementById("ask-folder-title")?.focus();
    else if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  }, [projectPicker, accessRequest?.root, visible, switchingChat, !!reading]);

  const saveHome = (root: string) => {
    if (!projectHome || !isProjectHome(root, projectHome)) return false;
    if (!saveBookmark(projectHome)) return true;
    setHomeSaved(true);
    return true;
  };

  // Catalog additions never rebind a running turn or its pending approvals.
  const addProject = async () => {
    if (adding.current || hosted) return;
    adding.current = true;
    setAddingFolder(true);
    setAddedFolder(null);
    setFolderNotice("");
    try {
      const root = await invoke<string | null>("project_pick_folder");
      if (!root || saveHome(root)) return;
      if (saveBookmark(root)) {
        setAddedFolder(root);
        setFolderNotice(folderName(root) + " saved. The active folder is unchanged.");
      }
    } catch (error) { setFolderNotice(String(error)); }
    finally { adding.current = false; setAddingFolder(false); }
  };
  const registerRepository = (root: string) => void withChatAction(async () => {
    if (ask.busy || runningChatId) return;
    if (!window.confirm(`Register this repository for Git operations?\n${root}`)) return;
    await invoke("project_grant", { request: { name: folderName(root), root } });
    await refreshProjects();
  });

  // Catalog labels have no authority over the chat, its root or its draft.
  // A slow label refresh must never own the conversation's submission lock.
  const [renamingLabels, setRenamingLabels] = useState<Set<string>>(new Set());
  const renameProject = async (root: string, name: string) => {
    if (renamingLabels.has(root)) return;
    setRenamingLabels(previous => new Set(previous).add(root));
    try {
      const project = projects.find((entry) => rootKeyOf(entry.root) === rootKeyOf(root));
      if (!project) throw new Error("This project is no longer in PAIGE's list.");
      await invoke("project_rename", { id: project.id, name });
      await refreshProjects();
    } catch (error) {
      setFolderNotice(String(error));
    } finally {
      setRenamingLabels(previous => {
        const next = new Set(previous);
        next.delete(root);
        return next;
      });
    }
  };

  const removeProject = (root: string) => void withChatAction(async () => {
    const project = projects.find((entry) => rootKeyOf(entry.root) === rootKeyOf(root));
    if (project) await invoke("project_remove", { id: project.id });
    setAddedFolder(null);
    setFolderNotice("Saved entry removed. Chat history and folders with file access remain visible.");
    setBookmarks(forgetFolder(root));
    await refreshProjects();
  });

  const [draftGeneration, setDraftGeneration] = useState(0);
  const staged = useAttachments({ chatId: activeChatId, project: pinnedWorkspace ?? pendingWorkspace,
    generation: draftGeneration, enabled: visible && historyLoaded && !ask.busy && !chatPending && !savedTask && !activeChat?.archived });
  const pickAttachments = async (folder: boolean) => {
    setComposerMenu(null);
    await staged.pick(folder);
    inputRef.current?.focus();
  };

  const pinDraftProject = async (pendingWorkspace: string) => {
      if (!selectedAccess || selectedRoot !== pendingWorkspace) {
        throw new Error("Your draft is here. Review access to its original folder before sending.");
      }
      const pinned = await invoke<Chat>("chat_pin_workspace", { id: null, root: pendingWorkspace, expectedRoot: null });
      if (!pinned?.id || pinned.project_roots.length !== 1 || pinned.project_roots[0] !== pendingWorkspace) {
        throw new Error("The project changed before connecting. Check your folder and try again.");
      }
      // This draft now belongs to the acknowledged chat, even if the next action fails.
      drafts.current.delete("");
      const transferred = desktopDrafts.adoptNew(pinned.id);
      setChats(prev => [pinned, ...prev.filter(c => c.id !== pinned.id)]);
      if (newChatModel) {
        setChatModels(prev => ({ ...prev, [pinned.id]: newChatModel }));
        setNewChatModel(null);
      }
      if (hasProjectFiles) setFileOrigin({ chat: pinned.id, root: pendingWorkspace });
      setActiveChatId(pinned.id);
      setPendingWorkspace(null);
      navigation?.navigate({ screen: "ask", chat: pinned.id, panel: askRoute?.panel }, true);
      if (!(await transferred)) throw Error("Nothing was sent. Check the drafts in New chat and this project before trying again.");
      return pinned.id;
  };

  const send = (override?: string, messageOnly = false) => void withChatAction(async () => {
    if (messageOnly && !canSendIsolated) return;
    if (switchingChat || staged.pending || staged.entries.length) return;
    const text = (override ?? input).trim();
    if (goBlock || !canSubmit || !historyLoaded || !text || projectPicker || ask.busy || runningChatId || activeChat?.archived) return;
    if (fileMismatch) throw new Error(fileNotice);
    if (scopedWorkflow && workflowRoot && workflowRoot !== selectedRoot) {
      throw new Error("This workflow refers to another folder. Check the folder and reselect the workflow files.");
    }
    if (!recheckActiveWebsiteDraft()) return;
    const expectedHostedScope = activeWebsiteDraft.current?.scope ?? undefined;
    const detectedIntent = !messageOnly && !hosted && !/^\/git(?:\s|$)/i.test(text) && !savedTask && !workflowDraft && (!selectedSkill || selectedSkill.design) && skipIntentText !== text
      ? resolveChatIntent(text, {
          chatDocuments: !!scopedModel && !pinnedWorkspace && !pendingWorkspace && !selectedSkill
            && !activeChat?.temporary && !activeChat?.specialists?.length,
          skills: skills.filter((skill) => enabledSkills.includes(skill.id)),
        specialists: activeChat?.specialists ?? [], attachments: [...attachments, ...contextRefs] })
      : null;
    const engineering = engineeringRequest(text);
    const privateAssignment = !messageOnly && !hosted && scopedModel && mode === "build" && !savedTask && !workflowDraft
      && !selectedSkill && skipIntentText !== text && !!grantedWorkspace && broker.status?.write
      && !attachments.length && !contextRefs.length && engineering.assignment;
    const engineeringIntent = detectedIntent?.kind === "workflow" && detectedIntent.template === "engineering_v1";
    const autoTests = detectedIntent?.kind === "skill" && detectedIntent.id === "regression-testing";
    let intent = !selectedSkill || (detectedIntent?.kind === "workflow" && detectedIntent.template === "visual_qa_v1")
      ? detectedIntent : null;
    if (mode === "plan" && (intent?.kind === "workflow" || intent?.kind === "choose_workflow" || autoTests)) {
      intent = null;
    } else if (engineering.restricted && (engineeringIntent || autoTests)) {
      intent = null;
    } else if (privateAssignment && (!detectedIntent || autoTests)) {
      intent = { kind: "workflow", template: "engineering_v1" };
    }
    if (intent?.kind === "unavailable") {
      setChatError(intent.message);
      return;
    }
    if (intent?.kind === "choose_workflow") {
      setWorkflowChoices(intent.templates);
      return;
    }

    const automatic = intent?.kind === "workflow" ? intent : null;
    const template = workflowDraft ?? automatic?.template;
    const fromChat = !!automatic || workflowIntentText === text;
    const capturesWindow = automatic ? automatic.captureWindow === true : captureWindow;
    const before = beforePng.trim() || automatic?.before || "";
    const css = workflowFile.trim() || automatic?.css || "";
    if (automatic) {
      setWorkflowDraft(automatic.template);
      setWorkflowIntentText(text);
      setVisualProposalOnly(automatic.proposalOnly === true);
      setBeforePng(before);
      setCaptureWindow(capturesWindow);
      setWorkflowFile(css);
      setRestartBeforeTests(false);
    }
    setWorkflowChoices([]);
    if (template && (!grantedWorkspace || !broker.status?.read || !broker.status.write || (fromChat && !pinnedWorkspace && (hosted || !!activeChatId || pendingWorkspace !== grantedWorkspace)))) {
      setChatError(pinnedWorkspace ? "Authorize this chat’s pinned project before starting the workflow."
        : "Choose a project for this workflow. Your request stays in the composer.");
      if (!pinnedWorkspace) setProjectPicker(true);
      return;
    }
    const visual = template === "visual_qa_v1";
    const proposalOnly = visual && (automatic?.proposalOnly ?? (fromChat && visualProposalOnly));
    if (visual && ((!capturesWindow && !before) || !css)) {
      requestAnimationFrame(() => (capturesWindow || before ? stylesheetRef.current : screenshotRef.current)?.focus());
      return;
    }
    const isVisualInput = (path: string) => visual && [before, css].some((selected) =>
      path.replace(/\\/g, "/").toLowerCase() === selected.replace(/\\/g, "/").toLowerCase());
    const composer: ComposerState = savedTask || messageOnly
      ? { mode: "plan", temporary: temporaryChat, attachments: [], contextRefs: [],
          messageOnly, modelChoice: messageOnly ? modelChoice : chatModelOverride }
      : { mode: template ? "build" : composerMode,
          explicitBuild: !hosted && !template && composerMode === "build" && !selectedSkill &&
            skipIntentText !== text && !!selectedRoot && !intent && !engineering.restricted,
          temporary: temporaryChat,
          attachments: attachments.filter((path) => !isVisualInput(path)),
          contextRefs: contextRefs.filter((path) => !isVisualInput(path)),
          modelChoice: chatModelOverride, skillId: selectedSkill?.id ?? (intent?.kind === "skill" ? intent.id : undefined),
          specialistHandle: intent?.kind === "specialist" ? intent.slug : undefined,
          workflow: template && grantedWorkspace
            ? { template, workspace_root: grantedWorkspace, word_report: template === "research_v1", selected_from_chat: fromChat,
                restart_before_tests: template === "engineering_v1" && restartBeforeTests,
                file_scope: template === "engineering_v1" && restartBeforeTests ? css || undefined : undefined,
                visual: visual ? { before: capturesWindow ? "" : before, css,
                  proposal_only: proposalOnly, capture_window: capturesWindow } : undefined } : undefined };
    // Authorize the first project turn before choosing any model. On a
    // refused send the new chat and its draft remain available for retry.
    let sendId = activeChat?.id ?? null;
    const keepTypedDraft = override !== undefined && !!input.trim() && input.trim() !== text;
    const clearTemporary = !hosted && activeChat?.temporary
      ? desktopDrafts.capture(sendId, true, input) : undefined;
    if (!hosted && !sendId && pendingWorkspace) {
      sendId = await pinDraftProject(pendingWorkspace);
    }
    setSlashOpen(false);
    setAtOpen(false);
    setAttachOpen(false);
    setComposerMenu(null);
    setApprovalPreview(null);
    setOpeningApproval(null);
    setApprovalError(null);
    const initiatingVoice = voiceOpen ? voiceSession.current : null;
    interruptedSend.current = false;
    sharedSpeech.stop();
    const startTurn = (revision?: string) => {
      setRunningChatId(sendId);
      return ask.send(text, composer, sendId, expectedHostedScope, selectedRoot, revision);
    };
    const started = !hosted && !activeChat?.temporary && input.trim() === text
      ? await desktopDrafts.submit(sendId, input, startTurn) : await startTurn();
    if (started?.chat_id) {
      if (!hosted) {
        if (keepTypedDraft && sendId === null) void desktopDrafts.adoptNew(started.chat_id);
        if (!keepTypedDraft && sendId === started.chat_id) clearTemporary?.();
      } else if (!keepTypedDraft || sendId !== started.chat_id) {
        clearComposerDraft(sessionStorage, composerDraftKey(getHostedConversationScope(), sendId));
        if (activeChatId === null) {
          writeTemporaryDraft(sessionStorage, temporaryDraftKey(getHostedConversationScope(), null), false);
        }
      }
      if (hosted && keepTypedDraft) writeComposerDraft(sessionStorage, composerDraftKey(getHostedConversationScope(), started.chat_id), input);
      finishActiveWebsiteDraft();
      const startedId = started.chat_id;
      // Never repopulate New chat from a snapshot taken before this send.
      if (!hosted && activeChatId === null) drafts.current.delete("");
      if (interruptedSend.current) void ask.cancel();
      else submittedVoice.current = { turn: started.turn_id, chat: startedId, voiceSession: initiatingVoice };
      if (activeChatId !== startedId) navigation?.navigate({ screen: "ask", chat: startedId, panel: askRoute?.panel }, true);
      if (!activeChatId && newChatModel) {
        setChatModels((previous) => ({ ...previous, [startedId]: newChatModel }));
        setNewChatModel(null);
      }
      // If the reader scrolled back during preparation, keep their place.
      if (hosted || activeChatId !== started.chat_id) {
        followLatest.current = true;
        setAwayFromLatest(false);
      }
      setProjectPicker(false);
      setActiveChatId(started.chat_id);
      setRunningChatId(started.chat_id);
      if (template) {
        if (!fromChat) setMode("build");
        setWorkflowDraft(null);
        setWorkflowIntentText(null);
        setBeforePng("");
        setCaptureWindow(false);
        setWorkflowFile("");
      }
      if (visual) {
        setAttachments((paths) => paths.filter((path) => !isVisualInput(path)));
        setContextRefs((paths) => paths.filter((path) => !isVisualInput(path)));
      }
      setSkipIntentText(null);
      if (hosted && !keepTypedDraft) setBrowserInput("");
      setSkillId(null);
      setShowArchived(false);
      setChatQuery("");
    } else {
      setRunningChatId(null);
      recheckActiveWebsiteDraft();
    }
    if (hosted) {
      if (started?.chat_id) await refreshChats(started.chat_id);
    } else {
      await refreshChats();
      await broker.refreshStatus();
    }
  });

  const resumeTask = (useOpenrouterFree = false, toModel?: string) => void withChatAction(async () => {
    if (!activeChat || !savedTask || ask.busy || savedTask.blocked || activeChat.archived || needsTaskFolder) return;
    setRunningChatId(activeChat.id);
    const workspace = waitingForWorkspace ? grantedWorkspace ?? undefined : undefined;
    if (!(await ask.resume(activeChat.id, workspace, useOpenrouterFree, undefined, toModel))) setRunningChatId(null);
    await refreshChats();
  });

  const restoreTaskWorkspace = () => {
    if (!savedTask?.root) return;
    const root = savedTask.root.toLowerCase();
    const preauthorized = broker.status?.allowed_roots.some((path) => {
      const allowed = path.toLowerCase().replace(/[\\/]+$/, "");
      return root === allowed || root.startsWith(allowed + "\\");
    });
    if (preauthorized) void broker.grantWorkspace(savedTask.root, savedTask.read, savedTask.write);
    else openProject(savedTask.root, true);
  };

  const acceptWorkflowArtifact = () => void withChatAction(async () => {
    if (!activeChat || !inspectTurn || ask.busy) return;
    await invoke("workflow_accept_artifact", { chatId: activeChat.id, turnId: inspectTurn });
    await refreshChats();
  });

  const retryVisualTest = () => void withChatAction(async () => {
    if (!activeChat || !inspectTurn || ask.busy) return;
    try {
      await invoke("workflow_retry_visual_test", { chatId: activeChat.id, turnId: inspectTurn });
    } finally {
      await refreshChats();
    }
  });

  const compareVisual = (path: string | null) => void withChatAction(async () => {
    if (!activeChat || !inspectTurn || ask.busy) return;
    await invoke("workflow_compare_visual", { chatId: activeChat.id, turnId: inspectTurn, path, captureWindow: path === null });
    await refreshChats();
  });

  const [savedWorkflow, setSavedWorkflow] = useState<{chat:string; turn:string; note:string}>();
  const workflowGeneration = useRef(0);
  useLayoutEffect(() => {
    setSavedWorkflow(undefined);
    return () => { workflowGeneration.current++; };
  }, [activeChat?.id, inspectTurn]);
  const saveWordCopy = (name: string) => void withChatAction(async () => {
    const generation = ++workflowGeneration.current;
    const current = () => generation === workflowGeneration.current;
    setSavedWorkflow(undefined);
    if (!activeChat || !inspectTurn) return;
    const bytes = await invoke<ArrayBuffer>("workflow_read_word", { chatId: activeChat.id, turnId: inspectTurn });
    const file = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    if (!current()) return;
    const note = await downloadBlob(file, name, current);
    if (current()) setSavedWorkflow({chat:activeChat.id,turn:inspectTurn,note});
  });

  const endTask = () => void withChatAction(async () => {
    if (!activeChat || !savedTask || ask.busy) return;
    await invoke("ask_end_task", { chatId: activeChat.id });
    ask.clearError();
    await refreshChats();
  });

  const evidenceOf = (m: ChatMessage): ExecutionEvent[] =>
    activeChat ? activeChat.execution.filter((e) => m.turn_id && e.turn_id === m.turn_id && e.kind !== "conversation") : [];

  const connectorReceiptOf = (message: ChatMessage) => {
    const isLookupReceipt = (event: ExecutionEvent) => event.turn_id === message.turn_id &&
      event.kind === "tool" && ((event.tool === "linear_get_issue" && event.gateway === "linear-mcp")
        || (event.tool === "notion_fetch_page" && event.gateway === "notion-mcp")
        || (event.tool === "github_issue_read" && event.gateway === "github-mcp")
        || (event.tool === "supabase_log_count" && event.gateway === "supabase-mcp")
        || (event.tool === "web_search"
          && (event.gateway === "public-web-search" || event.gateway === "omniroute-web"))
        || (event.tool === "read_public_url" && event.gateway === "direct-web-read")
        || (event.tool === "skills_search" && event.gateway === "skills-discovery"));
    return evidenceOf(message).find(isLookupReceipt) ??
      (runVisible ? ask.liveActivity.find(isLookupReceipt) : undefined);
  };

  const teamActivityOf = (message: ChatMessage): ExecutionEvent[] => {
    if (!message.turn_id) return [];
    const live = runVisible ? ask.liveActivity.filter((event) => event.turn_id === message.turn_id) : [];
    return mergeWorkflowEvidence(evidenceOf(message), live).filter((event) =>
      event.kind === "handoff" || (!hosted && event.kind === "approval" && event.tool === "delegate_to_subagent"));
  };

  const inspectedWorkflow = activeChat?.workflow_runs?.find((run) => run.turn_id === inspectTurn);
  const savedEvidence = activeChat?.execution.filter((event) => !inspectTurn || event.turn_id === inspectTurn) ?? [];
  const liveEvidence = runVisible ? ask.liveActivity.filter((event) => !inspectTurn || event.turn_id === inspectTurn) : [];
  const evidence = mergeWorkflowEvidence(savedEvidence, liveEvidence);
  const timeline = evidence.flatMap((event) => {
    const step = runStep(event);
    return step ? [{ event, step }] : [];
  }).reverse();
  const timelineEvents = new Set(timeline.map(({ event }) => event));
  const otherReceipts = evidence.filter((event) => !timelineEvents.has(event));
  const progressTurn = showLiveReply ? ask.activeTurnId
    : savedTask?.turn_id ?? (messages && messages[messages.length - 1]?.turn_id);
  const progressResults = progressTurn ? activeChat?.execution.filter((event) => event.turn_id === progressTurn)
    .map((event) => ({ event, step: runStep(event) })).reverse() : undefined;
  const latestResult = progressResults?.find(({ step }) => step && step.tab !== "Activity");
  const lastVerified = progressResults?.find(({ step }) => step?.tone === "success");
  const liveTools = hosted && showLiveReply && ask.activeTurnId
    ? ask.toolEvents.length ? streamedTools(ask.toolEvents)
      : recentTools(ask.liveActivity, ask.activeTurnId).map(event => ({tool: event.tool, status: activityText(event)}))
    : [];
  const livePlan = runVisible ? ask.liveActivity.slice().reverse().find(isWorkbenchPlan) : undefined;
  useEffect(() => {
    if (!livePlan || openedLivePlan.current === livePlan) return;
    openedLivePlan.current = livePlan;
    if (compact || (!hosted && !followLatest.current)) return;
    setInspectTurn(livePlan.turn_id ?? null);
    setApprovalPreview(null);
    setWorkbenchTab("Plan");
    setRightOpen(true);
  }, [livePlan, compact, hosted]);
  const showEvidence = (turnId: string | null, tab: WorkbenchTab = "Activity", origin: HTMLButtonElement | null = null) => {
    workbenchOrigin.current = origin;
    setInspectTurn(turnId);
    setApprovalPreview(null);
    setWorkbenchTab(tab);
    setRightOpen(true);
    requestAnimationFrame(() => document.getElementById("workbench-tab-" + tab)?.focus());
  };

  const reviewApproval = (origin?: HTMLButtonElement) => {
    if (!pendingApproval) return;
    workbenchOrigin.current = origin ?? null;
    setInspectTurn(pendingApproval.turn_id ?? null);
    setApprovalPreview(pendingApproval);
    setApprovalError(null);
    setWorkbenchTab("Changes");
    setRightOpen(true);
    requestAnimationFrame(() => {
      document.getElementById("ask-approval-review")?.scrollIntoView({ block: "nearest" });
      document.getElementById("workbench-tab-Changes")?.focus({ preventScroll: true });
    });
  };

  // Native confirmation closes outside React. Release the keyboard guard on
  // either settlement path, even if the user declined the Windows dialog.
  useEffect(() => {
    if (!ask.busy) setOpeningApproval(null);
  }, [ask.busy]);

  const openConfirmation = async () => {
    if (typeof requestId !== "string" || !pendingApproval?.turn_id || openingApproval === requestId) return;
    if (pendingApproval.tool === "visual_inspection" && visualPreviewId !== requestId) return;
    setApprovalError(null);
    setOpeningApproval(requestId);
    try {
      await invoke("ask_open_confirmation", { turnId: pendingApproval.turn_id, requestId });
    } catch (error) {
      setApprovalError(String(error));
      setOpeningApproval(null);
    }
  };

  const approvalCard = pendingApproval && <ApprovalCard event={pendingApproval}
              reviewed={approvalPreview !== null && approvalPreview.turn_id === pendingApproval.turn_id
                && readReceipt(approvalPreview).review_id === requestId}
              onReview={() => reviewApproval()} />;

  const workbenchVisible = rightOpen && !switchingChat && !reading && !teamPicker;
  const closeWorkbench = () => {
    // A hidden panel still belongs to the outgoing chat. Escape must not navigate back to it.
    if (switchingChat || reading) return;
    setDocumentFocus(undefined);
    setRightOpen(false);
    navigation?.navigate({ screen: "ask", chat: activeChatId });
    const approvalTrigger = approvalPreview && pendingApproval?.outcome === "awaiting_review"
      ? document.getElementById("ask-approval-review") : null;
    const origin = workbenchOrigin.current;
    workbenchOrigin.current = null;
    const target = origin?.isConnected ? origin : approvalTrigger ?? workbenchToggle.current;
    requestAnimationFrame(() => target?.focus({ preventScroll: true }));
  };

  // Focus mode keyboard: Alt+F toggles anywhere; Escape pops the Workbench display
  // first (keeping the open-up display behavior), then exits Focus — document-level so
  // it works regardless of where focus sits.
  const toggleFocus = () => setFocusMode((current) => {
    const next = !current;
    if (next) requestAnimationFrame(() => { if (document.activeElement === document.body) (inputRef.current ?? document.getElementById("ask-focus-toggle"))?.focus({ preventScroll: true }); });
    return next;
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!visible) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.repeat && (event.key === "f" || event.key === "F")) {
        event.preventDefault();
        toggleFocus();
        return;
      }
      if (event.key !== "Escape") return;
      if (projectPicker && !chatPending) {
        event.preventDefault();
        dismissFolderPicker();
        return;
      }
      if (focusMode && !event.defaultPrevented) {
        if (workbenchVisible && !projectPicker) closeWorkbench();
        else if (!teamPicker && !projectPicker) {
          setFocusMode(false);
          requestAnimationFrame(() => document.getElementById("ask-focus-toggle")?.focus({ preventScroll: true }));
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const handleInputChange = (value: string) => {
    if (!draftReady) return;
    if (!recheckActiveWebsiteDraft()) return;
    if (workflowIntentText && workflowIntentText !== value.trim()) {
      setWorkflowDraft(null);
      setWorkflowIntentText(null);
      setVisualProposalOnly(false);
      setRestartBeforeTests(false);
      setBeforePng("");
      setCaptureWindow(false);
      setWorkflowFile("");
    }
    setWorkflowChoices([]);
    if (skipIntentText !== value.trim()) setSkipIntentText(null);
    const draft = activeWebsiteDraft.current;
    const scope = getHostedConversationScope();
    if (draft && scope && draft.scope === scope) {
      const updated = retainWebsiteDraft(draft, scope, value);
      if (updated) activeWebsiteDraft.current = updated;
      else finishActiveWebsiteDraft();
    }
    setInput(value);
    if (hosted) writeComposerDraft(sessionStorage, composerDraftKey(getHostedConversationScope(), activeChatId), value);
    if (hosted && activeChatId === null) {
      writeTemporaryDraft(sessionStorage, temporaryDraftKey(getHostedConversationScope(), null), temporaryChat);
    }
    if (canDraftNext) return; // Plain draft only. No tool or file lookup during a turn.
    setSlashOpen(value.startsWith("/") && !value.includes(" "));
    const atMatch = value.match(/@([\w./-]*)$/);
    if (atMatch) { setAtOpen(true); setAtQuery(atMatch[1]); } else { setAtOpen(false); }
  };

  useImperativeHandle(preferenceDraft, () => (instruction: string) => {
    if (!historyLoaded || !canSubmit || chatPending || ask.busy || archivedChat || savedTask ||
        chatAction.current || workflowDraft || !recheckActiveWebsiteDraft() ||
        (hosted && (!getHostedConversationScope() || hasPendingHostedSend(activeChatId)))) return false;
    const next = input ? input + "\n\n" + instruction : instruction;
    if (new TextEncoder().encode(next).length > 8192) return false;
    handleInputChange(next);
    requestAnimationFrame(() => inputRef.current?.focus());
    return true;
  });

  const applySlash = (cmd: { cmd: string; prompt: string }) => {
    handleInputChange(cmd.prompt);
    setSkipIntentText(cmd.prompt.trim());
    setSlashOpen(false);
    inputRef.current?.focus();
  };

  const selectProjectFile = (path: string) => {
    if (chatAction.current || chatPending || ask.busy) return false;
    if (fileMismatch || !listMatches || !listing || !listing.files.some(item => item.rel_path === path)) {
      setChatError(fileNotice);
      return false;
    }
    setFileOrigin({ chat: listing.chat, root: listing.root });
    return true;
  };
  const addContextRef = (path: string) => {
    if (!selectProjectFile(path)) return;
    if (!contextRefs.includes(path)) setContextRefs((prev) => [...prev, path]);
    setInput(input.replace(/@([\w./-]*)$/, ""));
    setAtOpen(false);
    inputRef.current?.focus();
  };

  const addAttachment = (path: string) => {
    if (!selectProjectFile(path)) return;
    if (!attachments.includes(path)) setAttachments((prev) => [...prev, path]);
    setAttachOpen(false);
  };

  const changeModel = async (choice: string) => {
    if (activeChatId) setChatModels((previous) => ({ ...previous, [activeChatId]: choice }));
    else setNewChatModel(choice);
  };

  // --- Conversations (left panel) ------------------------------------------

  const rememberDraft = () => {
    drafts.current.set(activeChatId ?? "", {
      pendingRoot: activeChatId === null ? pendingWorkspace : null,
      explicitModel: activeChatId === null ? newChatModel : null,
      fileOrigin: hasProjectFiles ? fileOrigin : null,
      workflowRoot: scopedWorkflow ? workflowRoot : null,
      filesStaged: staged.pending || !!staged.entries.length,
      input, mode, temporary: temporaryDraft, skillId, attachments, contextRefs, workflowDraft, workflowIntentText,
      workflowChoices, skipIntentText, visualProposalOnly, restartBeforeTests, workflowFile, beforePng, captureWindow,
    });
  };

  const resumeDraftFolder = async (root: string) => {
    // Selecting another saved conversation parks the previous grant in Windows.
    // Restore only a still-authorized folder, never upgrade access or prompt here.
    try {
      await invoke("project_open_folder", { root, reuseOnly: true });
    } catch {
      // Expired grants are handled by the existing in-chat Review access action.
    }
    const status = await broker.refreshStatus();
    if (!status || status.scope_unverifiable) {
      throw new Error("Check access to the original folder before continuing.");
    }
    if (!status.granted || !status.read || status.root !== root) {
      setChatError("Your draft is here. Choose its original folder and review access before sending.");
    }
  };

  const restoreDraft = (id: string | null) => {
    const draft = drafts.current.get(id ?? "");
    if (hosted) setBrowserInput(draft?.input ?? readComposerDraft(sessionStorage, composerDraftKey(getHostedConversationScope(), id)));
    setMode(draft?.mode ?? "plan");
    setTemporaryDraft(draft ? draft.temporary
      : hosted && id === null && readTemporaryDraft(sessionStorage, temporaryDraftKey(getHostedConversationScope(), null)));
    setSkillId(draft?.skillId ?? null);
    if (!draft) return;
    setFileOrigin(draft.fileOrigin ?? null);
    setWorkflowRoot(draft.workflowRoot ?? null);
    if (id === null) {
      // Restore the user's choices only. Current grants, route eligibility and
      // the native folder check still control what can run on the first send.
      setPendingWorkspace(draft.pendingRoot ?? null);
      setNewChatModel(draft.explicitModel ?? null);
    }
    setAttachments(draft.attachments);
    setContextRefs(draft.contextRefs);
    setWorkflowDraft(draft.workflowDraft);
    setWorkflowIntentText(draft.workflowIntentText);
    setWorkflowChoices(draft.workflowChoices);
    setSkipIntentText(draft.skipIntentText);
    setVisualProposalOnly(draft.visualProposalOnly);
    setRestartBeforeTests(draft.restartBeforeTests);
    setWorkflowFile(draft.workflowFile);
    setBeforePng(draft.beforePng);
    setCaptureWindow(draft.captureWindow);
  };

  const clearComposer = (initialText = "") => {
    setProjectPicker(false);
    setListing(null);
    setWorkflowDraft(null);
    setVisualProposalOnly(false);
    setRestartBeforeTests(false);
    setWorkflowIntentText(null);
    setWorkflowChoices([]);
    setSkipIntentText(null);
    setBeforePng("");
    setCaptureWindow(false);
    setWorkflowFile("");
    setSkillId(null);
    setComposerMenu(null);
    setApprovalPreview(null);
    setOpeningApproval(null);
    setApprovalError(null);
    if (hosted) setBrowserInput(initialText);
    setFileOrigin(null);
    setWorkflowRoot(null);
    setAttachments([]);
    setContextRefs([]);
    setAttachOpen(false);
    setAtOpen(false);
    setSlashOpen(false);
    setEditingChatId(null);
    setOpenOptionsId(null);
    setExportMsg(null);
  };

  const reviewNotice = "This chat stayed open to protect your edits in Versions.";
  const showReviewNotice = workbenchVisible && workbenchTab === "Versions" && chatError === reviewNotice;
  const reviewNoticeRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (showReviewNotice) reviewNoticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [showReviewNotice]);
  const newChat = (initialText = "", websiteEntry: WebsiteDraft | null = null, fromHistory = false, temporary = false) => {
    if (!historyLoaded || websiteDraftRecovery !== null || chatAction.current || ask.busy) return false;
    if (!hosted && reviewWriteOpen(activeChatId)) {
      setChatError(reviewNotice);
      return false;
    }
    if (!hosted) {
      ask.clearError();
      setChatError(previous => previous === reviewNotice ? null : previous);
    }
    setTemporaryDraft(hosted && temporary);
    if (!activeChatId && !initialText && !websiteEntry) {
      if (!fromHistory) navigation?.navigate({ screen: "ask", chat: null });
      if (compactHistory) setLeftOpen(false);
      requestAnimationFrame(() => inputRef.current?.focus());
      return true;
    }
    sharedSpeech.stop();
    if (!activeChatId) staged.clear();
    setDraftGeneration((previous) => previous + 1);
    rememberDraft();
    if (compactHistory) setLeftOpen(false);
    setNewChatModel(null);
    setActiveChatId(null);
    if (hosted) {
      if (!websiteEntry) finishActiveWebsiteDraft();
      rememberHostedChatSelection(null);
      // A refreshed website draft can still have an unacknowledged first send.
      if (!websiteEntry?.scope) startNewHostedDraft();
    }
    setPendingWorkspace(null);
    setTeamPicker(false);
    setInspectTurn(null);
    setRightOpen(false);
    setShowArchived(false);
    setChatQuery("");
    clearComposer(initialText);
    setMode("plan");
    if (!initialText && !websiteEntry) {
      restoreDraft(null);
      const root = drafts.current.get("")?.pendingRoot;
      if (!hosted && root) void withChatAction(() => resumeDraftFolder(root));
    }
    // The explicit action wins over a restored draft intent.
    setTemporaryDraft(hosted && temporary);
    if (hosted) writeTemporaryDraft(sessionStorage, temporaryDraftKey(getHostedConversationScope(), null), temporary);
    if (!fromHistory) navigation?.navigate({ screen: "ask", chat: null });
    // An independent conversation opens immediately: no project palette, no
    // inherited project, and no persistent record until the first message is
    // actually sent (ask.send creates the conversation record).
    requestAnimationFrame(() => inputRef.current?.focus());
    return true;
  };
  // One explicit Temporary action: it reuses the ordinary new-conversation
  // path and only marks the draft intent. The server decides the mode.
  const newTemporaryChat = () => {
    if (hosted) newChat("", null, false, true);
  };
  const canOpenDraft = !running && !reading && historyLoaded && websiteDraftRecovery === null && !chatPending && !ask.busy && !teamPicker;
  const canDraftAlongside = running && !!activeChatId && historyLoaded && !chatPending
    && !teamPicker && !projectPicker && !voiceOpen && !openingApproval && !websiteDraftRecovery;
  const beginConversation = () => {
    if (!canDraftAlongside) return newChat();
    sharedSpeech.stop();
    setOpenOptionsId(null);
    if (compactHistory) setLeftOpen(false);
    setRightOpen(false);
    setReadingId("");
    if (readingNew) readingInput.current?.focus({ preventScroll: true });
    return true;
  };
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const commandBlocked = switchingChat || !!reading || !visible || teamPicker || projectPicker || voiceOpen || !!pendingApproval || !!openingApproval
    || !!editingChatId || !!renamingProjectRoot || !!openOptionsId || !!projectOptionsRoot;
  const newBlocked = canDraftAlongside ? "" : staged.pending || staged.entries.length ? "Finish attaching files first"
    : !canOpenDraft || runningChatId ? "Wait for the current action" : "";
  const gitBlocked = hosted || !activeChat || activeChat.archived || !pinnedWorkspace
    ? "Open a saved project chat to use Git."
    : savedTask || workflowDraft || selectedSkill ? "Finish the current task or remove the workflow or skill first."
    : mode !== "build" ? "Switch to Build to use Git."
    : !grantedWorkspace ? "Authorize this chat’s worktree first."
    : attachments.length || contextRefs.length ? "Remove attachments and references first."
    : input ? "Save or send your draft first."
    : ask.busy || chatPending || !historyLoaded || !canSubmit ? "Wait for the current action" : newBlocked;
  const chooseCommand = (command: ChatCommand) => {
    if (commandBlocked || (command === "new" && newBlocked) || (isGitCommand(command) && gitBlocked)) return;
    setCommandPaletteOpen(false);
    if (isGitCommand(command)) {
      handleInputChange(`/git ${command}`);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (command === "new") {
      if (beginConversation() && compact) setRightOpen(false);
    } else if (command === "search") {
      setFocusMode(false);
      if (compactHistory) setRightOpen(false);
      setLeftOpen(true);
      requestAnimationFrame(() => searchRef.current?.focus());
    } else {
      if (compactHistory) setLeftOpen(false);
      onNavigate(command);
    }
  };

  useEffect(() => {
    if (commandBlocked) setCommandPaletteOpen(false);
  }, [commandBlocked]);

  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    const action = chatShortcut(event, hosted);
    const draftShortcut = action === "new" && canDraftAlongside && visible && !editingChatId && !renamingProjectRoot && !openOptionsId && !projectOptionsRoot;
    if (!action || (commandBlocked && !draftShortcut) || commandPaletteOpen || composerMenu || slashOpen || atOpen || attachOpen) return;
    if (document.querySelector('dialog[open], [aria-modal="true"]:not([hidden]), .ask-model-panel, .ask-palette')) return;
    if (event.target instanceof Element && event.target !== inputRef.current && event.target !== searchRef.current && !(draftShortcut && event.target === readingInput.current) &&
        event.target.closest("input, textarea, select, [contenteditable], .terminal, [role=dialog]")) return;
    event.preventDefault();
    if (event.repeat) return;
    if (draftShortcut) beginConversation();
    else if (action === "palette") setCommandPaletteOpen(true);
    else chooseCommand(action);
  });
  useEffect(() => {
    if (!visible) return;
    const keydown = (event: KeyboardEvent) => handleShortcut(event);
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [visible]);
  const openRequestedDraft = useEffectEvent(newChat);
  useEffect(() => {
    onDraftAvailability(canOpenDraft);
  }, [canOpenDraft, onDraftAvailability]);
  useEffect(() => {
    if (!visible || !canOpenDraft || requestedChat !== null || !activeChatId) return;
    // A history traversal has already changed the address. A refused New
    // must return to the owner of the pending edit without adding a Back loop.
    if (!openRequestedDraft("", null, true) && !hosted) {
      navigation?.navigate({ screen: "ask", chat: activeChatId, panel: "Versions" }, true);
    }
  }, [visible, canOpenDraft, requestedChat, activeChatId, hosted, navigation]);
  useEffect(() => {
    if (!hosted || !visible || !canOpenDraft || !websiteDraft) return;
    const current = readWebsiteDraft();
    if (!current || current.stored !== websiteDraft.stored) {
      setWebsiteDraft(null);
      return;
    }
    const scope = getHostedConversationScope();
    const differentWorkspace = current.scope !== null && current.scope !== scope;
    const retained = scope && !differentWorkspace ? retainWebsiteDraft(current, scope) : null;
    if (!retained) {
      setWebsiteDraftRecovery({ reason: scope && differentWorkspace ? 403 : "retry", expiresAt: current.expiresAt });
      setWebsiteDraft(null);
      return;
    }
    if (!openRequestedDraft(retained.text, current)) return;
    activeWebsiteDraft.current = retained;
    setWebsiteDraft(null);
  }, [hosted, visible, canOpenDraft, websiteDraft]);

  const projectChangeBlocked = !!(chatPending || ask.busy || runningChatId || activeChat?.archived
    || addingFolder || (savedTask && (pinnedWorkspace || !waitingForWorkspace)) || (pinnedWorkspace && workflowDraft) || (pendingWorkspace && scopedWorkflow)
    || staged.pending || staged.entries.length || attachments.length
    || contextRefs.length || broker.status?.pending_proposals);
  // All callers hold withChatAction. Keep the editor read-only while waiting
  // for its last acknowledged write, before changing its key or authorization.
  const allowReviewTransition = async () => {
    if (hosted || !activeChatId || await finishReviewWrites(activeChatId)) return true;
    setChatError("The latest edit is still open. Check Versions before continuing.");
    navigation?.navigate({screen:"ask",chat:activeChatId,panel:"Versions"},true);
    return false;
  };

  const detachProject = () => void withChatAction(async () => {
    if (hosted || !activeChatId || !pinnedWorkspace || projectChangeBlocked) return;
    if (!(await allowReviewTransition())) return;
    const chat = await invoke<Chat>("chat_pin_workspace", {
      id: activeChatId, root: pinnedWorkspace, expectedRoot: pinnedWorkspace, detach: true,
    });
    if (chat.id !== activeChatId || !chat.no_project || chat.project_roots.length) {
      throw new Error("Reopen this conversation to check its project.");
    }
    // Keep normalized answers, saved results and checkpoint presentation.
    await refreshChats(chat.id);
    setPendingWorkspace(null);
    setProjectPicker(false);
    setListing(null);
    await broker.refreshStatus();
    requestAnimationFrame(() => inputRef.current?.focus());
  });

  const openProject = (folder?: string, authorizeOnly = false, request?: NonNullable<typeof accessRequest>) => void withChatAction(async () => {
    if (authorizeOnly && (!folder || (folder !== selectedRoot && folder !== savedTask?.root))) {
      throw new Error("Review access for the folder selected in this chat.");
    }
    if (broker.status?.pending_proposals || (!authorizeOnly && projectChangeBlocked)) {
      throw new Error("Finish the current task or clear staged items before connecting a project.");
    }
    if (ask.busy) return;
    // A saved Home entry only starts the Windows picker. A new Home selection
    // saves the bookmark and leaves this draft and any current grant untouched.
    const fromHome = !!folder && !authorizeOnly && isProjectHome(folder, projectHome);
    const root = fromHome ? await invoke<string | null>("project_pick_folder", { startInHome: true })
      : folder ?? await invoke<string | null>("project_pick_folder");
    if (!root || (!authorizeOnly && saveHome(root))) return;
    if (!(await allowReviewTransition())) return;
    if (request) {
      if (request !== accessRequest || request.root !== root || request.chat !== activeChatId ||
          request.previous !== selectedRoot || request.review !== authorizeOnly || !projectPicker ||
          !visible || hosted || runningChatId || activeChat?.archived) return;
      try {
        await requestFolderAccess(request, scopeMode);
      } catch (error) {
        const reason = String(error).replace(/^Error: /, "");
        setAccessRequest({ ...request, error: reason === "The new root was declined."
          ? "Access declined. Your conversation and draft are unchanged." : reason });
        return;
      }
      setAccessRequest(null);
    }
    try {
      if (!authorizeOnly && activeChatId) {
        const chat = await invoke<Chat>("chat_pin_workspace", { id: activeChatId, root, expectedRoot: pinnedWorkspace ?? null, openFolder: true });
        if (chat.id !== activeChatId || chat.project_roots.length !== 1 || chat.no_project) {
          throw new Error("Reopen the conversation to check its project.");
        }
        // The raw pin receipt omits the saved task and answer projection.
        await refreshChats(chat.id);
        setProjectPicker(false);
        setListing(null);
        saveBookmark(chat.project_roots[0]);
        await broker.refreshStatus();
        requestAnimationFrame(() => inputRef.current?.focus());
        return;
      }
      const grant = await invoke<BrokerStatus>("project_open_folder", { root });
      if (!grant.read || !grant.root || (authorizeOnly && grant.root !== root)) {
        throw Error("PAIGE couldn't verify access to the selected folder. Try choosing it again.");
      }
      if (!authorizeOnly && !activeChatId) {
        // A brand-new conversation keeps its draft: choosing a project holds it
        // as the pending workspace and pins it when the first message is sent.
        // No persistent record is created merely by picking a project.
        saveBookmark(grant.root);
        setPendingWorkspace(grant.root);
        setProjectPicker(false);
        await broker.refreshStatus();
        requestAnimationFrame(() => inputRef.current?.focus());
        return;
      }
      setProjectPicker(false);
      await broker.refreshStatus();
      requestAnimationFrame(() => inputRef.current?.focus());
    } catch (error) {
      const message = String(error).replace(/^Error: /, "");
      if (!request && !hosted && message === missingFolderAccess) {
        setAccessRequest({ root, chat: activeChatId, previous: selectedRoot, review: authorizeOnly,
          workspace: "personal", name: "", write: false, remember: false });
        setProjectPicker(true);
        return;
      }
      if (request) {
        setProjectPicker(false);
        setChatError("Folder access remains across chats " + (request.remember ? "until removed" : "until PAIGE closes") +
          ". You can remove it in Settings. " + message);
        return;
      }
      throw error;
    }
  });

  const openTeamPicker = () => void withChatAction(async () => {
    if (selectionFailed) throw new Error("Reconnect this conversation before adding specialists.");
    if (!hosted && !activeChatId && pendingWorkspace) {
      if (fileMismatch || (scopedWorkflow && workflowRoot && workflowRoot !== pendingWorkspace)) {
        throw new Error(fileNotice);
      }
      // Keep the draft and its files together when a team needs a saved chat before the first send.
      await pinDraftProject(pendingWorkspace);
    }
    setProjectPicker(false);
    setRightOpen(false);
    setTeamPicker(true);
  });

  const acceptTeam = (chat: Chat) => {
    if (!hosted && !activeChatId && !chat.temporary && !chat.archived) void desktopDrafts.adoptNew(chat.id);
    setChats((previous) => [chat, ...previous.filter((item) => item.id !== chat.id)]);
    setActiveChatId(chat.id);
    setShowArchived(false);
    setChatQuery("");
    setTeamPicker(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  // New chat has no id until its first send. chat_select(null) only validates
  // the current native owner, so it cannot undo an in-flight switch.
  const recoveryOwner = useRef<string | null>(null);
  const restoreSelection = async () => {
    const owner = activeChatId ?? recoveryOwner.current;
    if (!owner) throw new Error("Open the original conversation before returning to this draft.");
    await invoke("chat_select", { id: owner });
    const status = await broker.refreshStatus();
    if (!status || status.scope_unverifiable) throw new Error("Check folder access before continuing.");
    if (!activeChatId && pendingWorkspace && selectedRoot === pendingWorkspace &&
        (!status.granted || status.root !== pendingWorkspace || !status.read)) {
      // Reuse the existing grant via the same native check as the picker.
      // Never grant access, request persistence, or pin this draft on Back.
      if (!selectedAccess && !selectionFailed) {
        // A disconnected draft remains disconnected until the user reviews access.
        recoveryOwner.current = null;
        return;
      }
      await resumeDraftFolder(pendingWorkspace);
    } else if ((status.granted && status.root !== selectedRoot && (activeChatId || pendingWorkspace)) ||
        (!status.granted && selectedAccess)) {
      throw new Error("Reopen the original folder before continuing.");
    }
    recoveryOwner.current = null;
    setSelectionFailed(false);
  };

  const openSelectedChat = useEffectEvent((id: string) => void withChatAction(async () => {
    if (activeChatId !== id && !(await allowReviewTransition())) return;
    if (activeChatId === id) {
      if (compactHistory) setLeftOpen(false);
      if (compact) setRightOpen(false);
      requestAnimationFrame(() => transcriptRef.current?.focus());
      return;
    }
    if (hosted && chats.some((chat) => chat.id === id && chat.message_count !== undefined)) {
      const messages = decodeHostedMessages(await invoke("chat_select", { id }), id);
      setChats((previous) => previous.map((chat) => chat.id === id ? { ...chat, messages } : chat));
    } else if (hosted) {
      await invoke("chat_select", { id });
    } else {
      setSelectingNative(true);
      try {
        const priorOwner = activeChatId ?? (await readChatList()).active_id;
        if (currentChatRequest.current !== id) return;
        await invoke("chat_select", { id });
        if (currentChatRequest.current !== id) {
          // The native operation has already selected the now-stale destination.
          // Restore the displayed owner before making its controls available.
          try {
            if (compactHistory) setLeftOpen(false);
            recoveryOwner.current = priorOwner;
            await restoreSelection();
          } catch {
            setSelectionFailed(true);
            throw new Error("The conversation changed while opening. Reconnect before sending.");
          }
          return;
        }
        recoveryOwner.current = null;
        setSelectionFailed(false);
      } finally {
        setSelectingNative(false);
      }
    }
    if (currentChatRequest.current !== id) return;
    const editor = reading?.id === id ? readingInput.current : null;
    const caret = editor && editor === document.activeElement
      ? [editor.selectionStart, editor.selectionEnd] as const : null;
    const offset = reading?.id === id ? readingPane.current?.scrollTop : undefined;
    sharedSpeech.stop();
    rememberDraft();
    finishActiveWebsiteDraft();
    setReadingId(null);
    setActiveChatId(id);
    if (!hosted && !ask.busy) ask.clearError();
    setInspectTurn(null);
    clearComposer();
    restoreDraft(id);
    if (compact && !askRoute?.panel) setRightOpen(false);
    if (compactHistory) setLeftOpen(false);
    if (!hosted) await broker.refreshStatus();
    requestAnimationFrame(() => {
      if (currentChatRequest.current !== id) return;
      const transcript = transcriptRef.current;
      if (transcript && offset !== undefined) transcript.scrollTop = offset;
      if (caret && inputRef.current && !inputRef.current.disabled) {
        inputRef.current.focus({ preventScroll: true });
        inputRef.current.setSelectionRange(...caret);
      } else transcript?.focus({ preventScroll: true });
    });
  }));
  const selectChat = (id: string) => {
    if (activatingChat) return;
    if (running || reading) {
      if (!chats.some(chat => chat.id === id)) return;
      sharedSpeech.stop();
      setOpenOptionsId(null);
      if (compactHistory) setLeftOpen(false);
      if (compact) setRightOpen(false);
      setReadingId(id === activeChatId ? null : id);
      if (id === activeChatId) requestAnimationFrame(() => transcriptRef.current?.focus({preventScroll:true}));
      return;
    }
    if (activeChatId === id) {
      if (compactHistory) setLeftOpen(false);
      requestAnimationFrame(() => transcriptRef.current?.focus({ preventScroll: true }));
      return;
    }
    navigation?.navigate({ screen: "ask", chat: id });
  };
  // Only after settlement and refresh may the ordinary selection path change
  // the active project. Remain in the conversation the reader selected.
  useEffect(() => {
    if (readingId === null || running || chatPending || !visible) return;
    if (!reading || hosted || chatError || ask.error || ask.cancelNotice) {
      // If a send was refused, return to its untouched draft and error. Do
      // not let normal selection clear the failure while it is off-screen.
      setReadingId(null);
      if (reading && !hosted) {
        if (requestedChat !== activeChatId) navigation?.navigate({ screen: "ask", chat: activeChatId }, true);
        requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
      }
      return;
    }
    if (readingId === "") {
      // A clean settlement opens the normal composer. Never submit on behalf of
      // a reader. Failure above returns to the owning turn and retains the draft.
      const editor = readingInput.current;
      const caret = editor && document.activeElement === editor
        ? [editor.selectionStart, editor.selectionEnd] as const : null;
      setReadingId(null);
      if (openRequestedDraft() && caret) requestAnimationFrame(() =>
        inputRef.current?.setSelectionRange(...caret));
      return;
    }
    if (requestedChat !== readingId) {
      navigation?.navigate({ screen: "ask", chat: readingId });
      return;
    }
    openSelectedChat(readingId);
  }, [readingId, reading, running, chatPending, visible, requestedChat, navigation, hosted, chatError, ask.error, ask.cancelNotice, activeChatId]);
  const attemptedHistory = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!visible || !canOpenDraft || !requestedChat || activeChatId === requestedChat) return;
    if (!chats.some((chat) => chat.id === requestedChat)) {
      // The current session's list is the authority for which history can open.
      // An earlier selection error belongs to the current chat. Keep it
      // visible, but never apply the missing destination's panel or document.
      if (!hosted) navigation?.navigate({ screen: "ask", chat: activeChatId }, true);
      else if (!chatError) navigation?.navigate({ ...askRoute, screen: "ask", chat: activeChatId }, true);
      return;
    }
    if (attemptedHistory.current === requestedChat && chatError) {
      navigation?.navigate({screen:"ask",chat:activeChatId},true);
      attemptedHistory.current = undefined;
      return;
    }
    attemptedHistory.current = requestedChat;
    openSelectedChat(requestedChat);
  }, [activeChatId, askRoute, canOpenDraft, chatError, chats, hosted, navigation, requestedChat, visible]);
  useEffect(() => {
    if (visible && historyLoaded && askRoute && requestedChat === undefined) {
      navigation?.navigate({ ...askRoute, chat: activeChatId }, true);
    }
  }, [activeChatId, askRoute, historyLoaded, navigation, requestedChat, visible]);

  const reviewRequest = useRef(0);
  const [outputTarget, setOutputTarget] = useState<{ request: number; chat: string; turn: string; path: string; sha: string }>();
  // Only retain an opaque choice in memory. Re-verify on every return to Outputs.
  const outputScope = JSON.stringify([activeChatId, pinnedWorkspace, grantedWorkspace]);
  const outputChoice = useRef<{ scope: string; id: string } | null>(null);
  useEffect(() => { outputChoice.current = null; }, [outputScope]);
  const chooseWorkbench = (panel: WorkbenchTab, document?: string) => {
    if (panel === "Outputs") setOutputTarget(undefined);
    setWorkbenchTab(panel);
    setRightOpen(true);
    navigation?.navigate({ screen: "ask", chat: activeChatId, panel, document });
  };
  function reviewReport(file: { turn: string; path: string; sha: string }, origin?: HTMLButtonElement) {
    if (!activeChat || hosted || activeChat.archived || activeChat.temporary) return;
    if (origin) workbenchOrigin.current = origin;
    outputChoice.current = null;
    chooseWorkbench("Outputs");
    setOutputTarget({ ...file, chat: activeChat.id, request: ++reviewRequest.current });
    requestAnimationFrame(() => document.getElementById("workbench-tab-Outputs")?.focus());
  }
  const panel = askRoute?.panel;
  const versionsKey = activeChatId ?? "draft-" + draftGeneration;
  useEffect(() => {
    if (!visible) return;
    if (panel && workbenchTabs.includes(panel)) {
      setWorkbenchTab(panel);
      setRightOpen(true);
      if (compactHistory) setLeftOpen(false);
    } else setRightOpen(false);
  }, [visible, panel, workbenchTabs, compactHistory]);

  const chooseWorkflow = (template: WorkflowTemplate, fromChat = false) => {
    setWorkflowChoices([]);
    setWorkflowIntentText(fromChat ? input.trim() : null);
    setVisualProposalOnly(fromChat && template === "visual_qa_v1" && requestsVisualProposal(input));
    setRestartBeforeTests(false);
    setWorkflowFile("");
    setBeforePng("");
    setCaptureWindow(false);
    setWorkflowDraft(template);
    setComposerMenu(null);
    setChatError(null);
    // Focus before the customer can move into a workflow field. A later
    // frame can steal a path typed in that field and submit it as chat text.
    inputRef.current?.focus();
  };

  const startRename = (chat: Chat) => {
    setOpenOptionsId(null);
    setEditingChatId(chat.id);
    setRenameValue(chat.title);
  };

  const finishRename = () => {
    const inHeader = editingChatId === activeChatId;
    setEditingChatId(null);
    if (inHeader) requestAnimationFrame(() => document.getElementById("ask-header-rename")?.focus());
  };

  const confirmRename = () => void withChatAction(async () => {
    const value = renameValue.trim();
    if (!editingChatId || !value) return;
    await invoke("chat_rename", { id: editingChatId, title: value });
    finishRename();
    await refreshChats();
  });

  const renameEditor = () => (
    <form className="ask-rename-form" onSubmit={(event) => {
      event.preventDefault();
      confirmRename();
    }} onKeyDown={(event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finishRename();
      }
    }}>
      <input
        id="ask-chat-rename"
        className="ask-chat-rename"
        aria-label="Conversation title"
        value={renameValue}
        onChange={(event) => setRenameValue(event.target.value)}
        onFocus={(event) => event.target.select()}
        autoFocus
      />
      <Button type="submit" variant="primary" size="sm" disabled={chatPending || !renameValue.trim()}>Save</Button>
      <Button type="button" variant="ghost" size="sm" onClick={finishRename}>Cancel</Button>
    </form>
  );

  const setArchived = (id: string | null, archived: boolean) => void withChatAction(async () => {
    if (!id) return;
    if (id === activeChatId && !(await allowReviewTransition())) return;
    if (!hosted && archived && !(await desktopDrafts.settled(id))) {
      setChatError("This chat wasn’t archived. Check its unsaved draft and try again.");
      return;
    }
    await invoke("chat_archive", { id, archived });
    setOpenOptionsId(null);
    if (id === activeChatId) setShowArchived(archived);
    else if (!archived && chats.filter((chat) => chat.archived).length === 1) setShowArchived(false);
    await refreshChats();
  });

  const deleteChat = (id: string) => void withChatAction(async () => {
    if (!id) return;
    if (!confirm("Delete this chat and its history? This cannot be undone.")) return;
    if (id === activeChatId && !(await allowReviewTransition())) return;
    await invoke("chat_delete", { id });
    drafts.current.delete(id);
    if (!hosted) desktopDrafts.forget(id);
    setChatModels((previous) => Object.fromEntries(Object.entries(previous).filter(([chatId]) => chatId !== id)));
    const res = await refreshChats();
    if (id === activeChatId) {
      const next = res.chats.find((c) => c.id === res.active_id);
      setActiveChatId(next?.id ?? null);
      setShowArchived(next?.archived ?? false);
      clearComposer();
      restoreDraft(next?.id ?? null);
      const root = drafts.current.get("")?.pendingRoot;
      if (!hosted && !next && root) await resumeDraftFolder(root);
      setInspectTurn(null);
      if (compact) setRightOpen(false);
      await broker.refreshStatus();
      requestAnimationFrame(() => transcriptRef.current?.focus({ preventScroll: true }));
    } else if (!res.chats.some((chat) => chat.archived)) {
      setShowArchived(false);
    }
  });

  const exportChat = (id: string) => void withChatAction(async () => {
    const text = await invoke<string>("chat_export", { id });
    try {
      await navigator.clipboard.writeText(text);
      setExportMsg({ id, text: "Chat JSON copied to clipboard." });
    } catch {
      setExportMsg({ id, text: "Clipboard unavailable." });
    }
  });

  const renderChatRows = (chats: Chat[]) => chats.map((c) => (
    <div
      key={c.id}
      className="ask-chat-row"
      onContextMenu={(event) => { event.preventDefault(); setOpenOptionsId(c.id); }}
      onKeyDown={(event) => { if (event.key === "Escape") setOpenOptionsId(null); }}
    >
      <button
        type="button"
        className={`ask-chat-item${c.id === (reading?.id ?? activeChatId) ? " active" : ""}`}
        onClick={() => selectChat(c.id)}
        aria-current={c.id === (reading?.id ?? activeChatId) ? "true" : undefined}
        disabled={activatingChat || (chatPending && !running) || teamPicker}
      >
        {c.temporary ? <ClockIcon className="ask-chat-item-icon" width={14} height={14} aria-hidden />
          : c.archived ? <FolderIcon className="ask-chat-item-icon" width={14} height={14} aria-hidden />
          : <FileTextIcon className="ask-chat-item-icon" width={14} height={14} aria-hidden />}
        <span className="ask-chat-item-text">
          <span className="ask-chat-item-title">{c.title}</span>
          <span className="ask-chat-item-meta">{running && c.id === activeChatId ? (pendingApproval ? "Needs approval · " : "Working · ") : ""}{c.temporary ? "Temporary · " : ""}{c.team ? `Team · ${c.team.members.length} specialists` : `${c.message_count ?? c.messages.length} ${(c.message_count ?? c.messages.length) === 1 ? "message" : "messages"} · ${fmtTs(c.updated_at)}`}</span>
        </span>
        {c.id === activeChatId && pendingApproval && <span className="ask-project-approval" aria-label="Approval required" />}
      </button>
      {!hosted && <button type="button" className="ask-chat-more" disabled={teamPicker}
        aria-label={`Options for ${c.title}`} aria-expanded={openOptionsId === c.id}
        onClick={() => setOpenOptionsId((previous) => previous === c.id ? null : c.id)}>⋯</button>}
      {!hosted && openOptionsId === c.id && (
        <div className="ask-chat-options">
          <Button variant="ghost" size="sm" onClick={() => startRename(c)} disabled={chatPending}>Rename</Button>
          <Button variant="ghost" size="sm" onClick={() => setArchived(c.id, !c.archived)} disabled={ask.busy || chatPending}>{c.archived ? "Unarchive" : "Archive"}</Button>
          <Button variant="ghost" size="sm" onClick={() => exportChat(c.id)} disabled={chatPending}>Export</Button>
          <Button variant="ghost" size="sm" onClick={() => deleteChat(c.id)} disabled={ask.busy || chatPending}>Delete</Button>
          {exportMsg?.id === c.id && <div className="ask-export-msg" role="status">{exportMsg.text}</div>}
        </div>
      )}
    </div>
  ));

  const sendError = ask.error !== pauseExplanation ? ask.error : null;
  // Governed worktree transition (Owner Customer Zero 2026-12-27): the
  // Engineering gate refuses a primary checkout. Instead of dead-ending the
  // conversation, offer to create an isolated linked worktree from the pinned
  // primary (HEAD only, primary untouched), then re-pin this chat to it.
  const worktreeGate = !hosted && !!pinnedWorkspace && !ask.busy
    && (sendError ?? "").includes("linked Git worktree");
  const provisionWorktree = () => void withChatAction(async () => {
    if (hasProjectFiles || scopedWorkflow || !pinnedWorkspace || !(await allowReviewTransition())) return;
    setProvisioning(true);
    let created: string | undefined;
    try {
      const base = (activeChat?.title ?? "engineering").toLowerCase()
        .replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "engineering";
      const branch = `paige/${base}-${Date.now().toString(36)}`;
      created = await invoke<string>("project_provision_worktree", {
        root: pinnedWorkspace, branch,
      });
      const chat = await invoke<Chat>("chat_pin_workspace", { id: activeChatId, root: created, expectedRoot: pinnedWorkspace ?? null, openFolder: true });
      if (chat.id !== activeChatId || chat.project_roots.length !== 1 || chat.no_project
        || folderKey(chat.project_roots[0]) !== folderKey(created)) {
        throw new Error("Check which folder the conversation is using.");
      }
      ask.clearError();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setChatError(created ? `Worktree created at ${created}. Check the active folder before continuing. ${detail}` : detail);
    } finally {
      setProvisioning(false);
      setListing(null);
      if (created) {
        saveBookmark(created);
        await Promise.all([refreshChats(activeChatId), refreshProjects(), broker.refreshStatus()]);
      } else {
        await broker.refreshStatus();
      }
    }
  });
  // Match the mode the existing send path uses, including workflow and paused-task overrides.
  const displayedMode = savedTask ? "plan" : workflowDraft ? "build" : composerMode;
  // A legacy default remains visible but cannot become consent for this chat.
  // Without the owner's assertion Go is Plan-only and project-free. With it, the same
  // route may be pinned in Build, on a project chat, or to continue a saved task; the
  // backend enforces the identical rule, so the control never offers what a send refuses.
  const goTrusted = ask.status?.go_project_work === true;
  const goChat = goTrusted
    ? displayedMode === "plan" || displayedMode === "build"
    : displayedMode === "plan" && !pinnedWorkspace && !pendingWorkspace && !savedTask;
  const goBlock = hosted ? null : goSelectionBlock(ask.statusFailure ? null : ask.status,
    modelChoice, chatModelOverride, goChat, ask.checkingModelRoutes.includes("opencode-go"));
  const scopedModel = modelChoice === "auto" || modelChoice?.startsWith("sovereign::");
  const historyRefused = /earlier messages|paused task|task is paused/i.test(sendError ?? "");
  const recoveryNeeded = !!savedTask || !pinnedReady || historyRefused;
  const plainPrivateDraft = !hosted && scopedModel && activeChat?.id === activeChatId
    && !!activeChat && !activeChat.archived && !activeChat.temporary && !team
    && visible && !switchingChat && !reading && !voiceOpen && !approvalPreview && !openingApproval
    && !projectPicker && !teamPicker && !workflowDraft && !selectedSkill && !pendingWorkspace
    && !attachments.length && !contextRefs.length && !staged.pending && !staged.entries.length
    && !/^\s*[/@]/.test(input) && !chatPending && canSubmit;
  const canSendIsolated = plainPrivateDraft && !pendingApproval && !ask.busy && !runningChatId;
  const canAskAlone = recoveryNeeded && canSendIsolated;
  // A queue entry is a revocable instruction for this exact, already durable draft.
  // Never persist an unattended resend or take the current approval/turn lock.
  const [followUp, setFollowUp] = useState<{
    turn: string; chat: string; root: typeof selectedRoot; model: string; text: string;
  } | null>(null);
  const [held, setHeld] = useState(false);
  const sendFollowUp = useEffectEvent(() => send(undefined, true));
  useEffect(() => {
    if (!followUp) return;
    const unchanged = plainPrivateDraft && activeChat?.id === followUp.chat
      && modelChoice === followUp.model && input === followUp.text && selectedRoot === followUp.root
      && !chatError && !ask.error && !ask.cancelNotice && !ask.stopping;
    if (unchanged && ask.busy && ask.activeTurnId === followUp.turn) return;
    if (unchanged && !ask.busy && runningChatId === followUp.chat && ask.settledTurn === followUp.turn) return;
    setFollowUp(null);
    const completed = activeChat?.execution.some(e => e.turn_id === followUp.turn && e.tool === "final_answer"
      && e.outcome === "complete" && e.actor === "agent");
    if (unchanged && completed && canSendIsolated && ask.settledTurn === followUp.turn
      && activeChat?.recorded_turn_ids.includes(followUp.turn) && !chatAction.current) {
      sendFollowUp();
    } else {
      setHeld(true);
    }
  }, [followUp, plainPrivateDraft, activeChat, modelChoice, input, selectedRoot, ask.busy,
    ask.activeTurnId, ask.settledTurn, ask.error, ask.cancelNotice, ask.stopping, chatError, runningChatId, canSendIsolated]);
  useEffect(() => setHeld(false), [activeChatId, input]);
  // Derive snapshots from this chat only. Never append them to the imported-file cache.
  const savedReplies = useMemo(() => {
    const replies = new Map<string, {turnId: string; text: string}>();
    if (hosted || !activeChat || activeChat.archived || activeChat.temporary) return replies;
    const recorded = new Set(activeChat.recorded_turn_ids);
    for (const run of activeChat.workflow_runs ?? []) recorded.delete(run.turn_id);
    const complete = new Map(activeChat.execution.filter(e => e.kind === "model_turn" && e.tool === "final_answer"
      && e.outcome === "complete" && e.gateway === "sovereign").map(e => [e.turn_id, e.model]));
    for (const m of activeChat.messages) {
      if (m.role === "assistant" && m.gateway === "sovereign" && m.model && m.turn_id && m.text.trim()
        && recorded.has(m.turn_id) && complete.get(m.turn_id) === m.model) {
        replies.set(m.turn_id, {turnId: m.turn_id, text: m.text});
      }
    }
    return replies;
  }, [activeChat, hosted]);
  const [documentFocus, setDocumentFocus] = useState<{id:string}>();
  const revisionBlock = ask.busy || chatPending || runningChatId ? "Wait for the current request to finish."
    : !draftReady ? "Open your draft before revising."
    : savedTask ? "Finish the paused task before revising."
    : projectPicker ? "Close the project picker before revising."
    : workflowDraft ? "Finish or close the current workflow before revising."
    : selectedSkill ? "Exit the current skill before revising."
    : staged.pending ? "Wait for files to finish attaching."
    : staged.entries.length || attachments.length || contextRefs.length ? "Resolve the files in your message before revising."
    : input ? "Your draft is still in the composer. Send it or save it first."
    : !scopedModel ? "Choose PAIGE Auto or Sovereign for this reply."
    : undefined;
  const canReviseReply = !revisionBlock;
  const modeHint = savedTask ? "Mode locked while this task is paused."
    : workflowDraft ? workflowDraft === "visual_qa_v1" && visualProposalOnly
      ? "Visual QA locks this mode for a proposal only."
      : "The selected workflow locks this mode."
    : displayedMode === "plan"
      ? scopedModel ? "Ask questions or inspect a named file in an authorized project. No edits."
        : "Ask questions or inspect available information without editing files."
      : !scopedWorkspace ? "Build is on, but no project is attached yet. Just ask her \u2014 \u201cwork in the ask-paige repo\u201d or \u201cset up a folder for this\u201d \u2014 and she will find it and ask you to approve it. You can also pick a folder above."
      : scopedModel ? "Ask questions or propose changes. Applying edits and running commands require approved tools."
        : "Ask questions or prepare changes within the selected model’s permissions.";
  const switchMode = (next: AskMode) => {
    setMode(next);
    // Dismiss only this Build preflight. Keep connection, tool and permission failures visible.
    if (next === "plan" && ask.error === "Build needs a connected PAIGE Sovereign model for private work. Your draft is here.") {
      ask.clearError();
    }
  };

  return (
    <div className={hosted ? "ask ask-hosted" : "ask"} aria-busy={(!historyLoaded && !chatError) || undefined} data-focus={focusMode ? "true" : undefined} onKeyDown={(event) => {
      if (event.key !== "Escape" || event.defaultPrevented || focusMode || projectPicker) return;
      if (compactHistory && leftOpen) {
        setLeftOpen(false);
        historyToggle.current?.focus();
      } else if (workbenchVisible) closeWorkbench();
    }}>
      {!hosted && commandPaletteOpen && !commandBlocked &&
        <ChatCommandPalette onDismiss={() => setCommandPaletteOpen(false)} onChoose={chooseCommand} newBlocked={newBlocked} gitBlocked={gitBlocked} />}
      <header className="ask-topbar">
        {!focusMode && !hosted && <div className="ask-brand"><strong>Ask PAIGE</strong></div>}
        {!focusMode && <button
          id="ask-left-toggle"
          ref={historyToggle}
          type="button"
          className="ask-history-toggle"
          onClick={() => {
            if (!leftOpen && compactHistory) setRightOpen(false);
            setLeftOpen(!leftOpen);
            if (!leftOpen) requestAnimationFrame(() => searchRef.current?.focus());
          }}
          title={leftOpen ? "Hide conversations" : "Show conversations"}
          aria-label={leftOpen ? "Hide conversations" : "Show conversations"}
          aria-expanded={leftOpen}
          aria-controls="ask-left-panel"
        >
          <SidebarIcon width={18} height={18} aria-hidden />
        </button>}
        <WorkspaceHistoryButtons />
        <div className="ask-topbar-conversation" aria-busy={switchingChat || undefined}>
          {reading || switchingChat ? <h1 className="ask-topbar-title" title={headerTitle}>{headerTitle}</h1> : <>
          {!hosted && <span className="ask-scope-chip" title={`Computer access setting: ${scopeLabel}. ${workspaceAccess}. ${scopeNote}`}
            data-mode={projectWarning ? "" : scopeMode ?? ""}>{projectWarning ?? scopeLabel}</span>}
          {pinnedWorkspace && <span className="ask-breadcrumb" title={pinnedWorkspace}>
            <FolderIcon width={14} height={14} aria-hidden /> <span>{folderName(pinnedWorkspace)}</span>
            <ChevronRightIcon width={12} height={12} aria-hidden />
          </span>}
          {activeChat && editingChatId === activeChat.id ? renameEditor() : <>
            <h1 className="ask-topbar-title" title={activeChat?.title}>{activeChat?.title ?? (hosted ? "New conversation" : "Ask PAIGE")}</h1>
            {!hosted && activeChat && <Button id="ask-header-rename" type="button" variant="ghost" size="sm"
              aria-label="Rename conversation" onClick={() => startRename(activeChat)} disabled={chatPending}>
              Rename
            </Button>}
          </>}
          </>}
        </div>
        <button id="ask-focus-toggle" type="button" className="ask-workbench-toggle" onClick={toggleFocus}
          aria-label="Focus" title={focusMode ? "Exit focus (Esc)" : "Focus mode (Alt+F)"} aria-pressed={focusMode}>
          <ConversationIcon width={16} height={16} aria-hidden /> <span>Focus</span>
        </button>
        <button id="ask-right-toggle" type="button" ref={workbenchToggle} className="ask-workbench-toggle"
          onClick={() => {
            if (rightOpen) closeWorkbench();
            else {
              if (compactHistory) setLeftOpen(false);
              chooseWorkbench(workbenchTab);
              requestAnimationFrame(() => document.getElementById("workbench-tab-" + workbenchTab)?.focus());
            }
          }}
          disabled={switchingChat || !!reading || teamPicker || projectPicker}
          title="Workbench" aria-label="Workbench" aria-expanded={workbenchVisible} aria-controls="ask-right-panel">
          <ActivityIcon width={16} height={16} aria-hidden /> <span>Workbench</span>
        </button>
        {!hosted && !focusMode && <button type="button" className="ask-theme-toggle" onClick={onToggleTheme} title="Switch theme" aria-label="Switch theme">
          {document.documentElement.dataset.theme === "dark" ? <SunIcon width={16} height={16} aria-hidden /> : <MoonIcon width={16} height={16} aria-hidden />}
        </button>}
        {hosted && <button type="button" className="ask-theme-toggle" onClick={onToggleTheme}
          title="Switch light / dark theme" aria-label="Switch light or dark theme">
          {document.documentElement.dataset.theme === "dark" ? <SunIcon width={16} height={16} aria-hidden /> : <MoonIcon width={16} height={16} aria-hidden />}
        </button>}
      </header>
      {visible && voiceOpen && <VoiceConversation open owner={voiceOwner}
        onClose={() => { voiceSession.current += 1; setVoiceOpen(false); }} busy={ask.busy || chatPending}
        unavailable={!canSubmit || !historyLoaded || activeChat?.archived ? "Chat is unavailable here. Return to chat for recovery options."
          : staged.pending || staged.entries.length > 0 ? "Clear the staged attachments to send a voice message." : undefined}
        onSend={(text) => send(text)} onCancel={() => {
          interruptedSend.current = true;
          submittedVoice.current = null;
          void ask.cancel();
        }} />}

      <div className="ask-layout">
        {/* LEFT — Conversations */}
        {!focusMode && compactHistory && leftOpen && <button type="button" className="ask-history-scrim" tabIndex={-1}
          aria-label="Close conversations" onClick={() => { setLeftOpen(false); historyToggle.current?.focus(); }} />}
        {hosted && !leftOpen && !compactHistory && !focusMode && (
          <aside className="ask-left ask-left-rail" aria-label="Navigation">
            <div className="ask-left-brand">
              <PaigeCommandMark className="ask-left-brand-mark" plated={false} label={null} />
            </div>
            <div className="ask-left-head">
              <button type="button" className="ask-new-chat ask-rail-btn" onClick={() => newChat()} disabled={!canOpenDraft} title="New conversation" aria-label="New conversation">
                <NewChatIcon width={18} height={18} aria-hidden />
              </button>
              <button type="button" className="ask-new-chat ask-rail-btn" onClick={newTemporaryChat} disabled={!canOpenDraft} title="New temporary chat" aria-label="New temporary chat">
                <ClockIcon width={18} height={18} aria-hidden />
              </button>
            </div>
            <div className="ask-rail-spacer" aria-hidden="true" />
            <nav className="ask-left-nav-hosted ask-rail-nav" aria-label="App navigation">
              <button type="button" title="Projects" aria-label="Projects" onClick={() => onNavigate("projects")}><FolderIcon aria-hidden /></button>
              <button type="button" title="Library" aria-label="Library" onClick={() => onNavigate("library")}><BookIcon aria-hidden /></button>
              <button type="button" title="Connections" aria-label="Connections" onClick={() => onNavigate("models")}><CpuIcon aria-hidden /></button>
              <button type="button" title="Settings" aria-label="Settings" onClick={() => onNavigate("settings")}><SettingsIcon aria-hidden /></button>
            </nav>
            <div className="ask-left-footer ask-rail-footer">
              {owner?.ownerAccount && <button type="button" className="ask-left-signout ask-rail-btn" disabled={owner.ownerSigningOut} onClick={() => owner.onOwnerSignOut()} title={owner.ownerSigningOut ? "Signing out…" : "Sign out"} aria-label={owner.ownerSigningOut ? "Signing out" : "Sign out"}>
                <SignOutIcon width={18} height={18} aria-hidden />
              </button>}
            </div>
          </aside>
        )}
        {leftOpen && !focusMode && (
          <aside className="ask-left" id="ask-left-panel" inert={compact && rightOpen && !teamPicker} aria-label="Projects and conversations" data-workspace-scroll="conversations">
            {hosted && <div className="ask-left-brand">
              <PaigeCommandMark className="ask-left-brand-mark" plated={false} label={null} />
              <span className="ask-left-brand-name">Ask <b>PAIGE</b></span>
            </div>}
            <div className="ask-left-head">
              <button type="button" className="ask-new-chat" onClick={beginConversation} disabled={!canOpenDraft && !canDraftAlongside}
                aria-keyshortcuts={hosted ? undefined : "Control+N Meta+N"}>
                <NewChatIcon width={16} height={16} aria-hidden />
                {hosted ? "New conversation" : "New chat"}
              </button>
              {hosted && <button type="button" className="ask-new-chat ask-new-temporary" onClick={newTemporaryChat} disabled={!canOpenDraft}>
                <ClockIcon width={16} height={16} aria-hidden />
                New temporary chat
              </button>}
              {!hosted && <button type="button" className="ask-add-project" onClick={addProject} disabled={!historyLoaded || chatPending || addingFolder || teamPicker}>
                <FolderIcon width={16} height={16} aria-hidden />
                Add project
              </button>}
              {!hosted && folderNotice && <small role="status" className="ask-folder-notice">{folderNotice}</small>}
              {!hosted && addedFolder && folderNotice && !projectPicker && <button type="button" className="ask-add-project"
                disabled={projectChangeBlocked || teamPicker} title={addedFolder} onClick={() => {
                  if (compactHistory) setLeftOpen(false);
                  setAddedFolder(null);
                  setFolderNotice("");
                  openProject(addedFolder, !!pinnedWorkspace && addedFolder === pinnedWorkspace);
                }}>Use {folderName(addedFolder)} in this chat</button>}
              {!hosted && homeSaved && projectHome && (
                <button type="button" className="ask-add-project" title="Starting folder only. Access requires a separate project selection."
                  disabled={!historyLoaded || chatPending || ask.busy || teamPicker ||
                    (!pinnedWorkspace && !savedTask && !activeChat?.archived && projectChangeBlocked)}
                  onClick={() => {
                    if (pinnedWorkspace || savedTask || activeChat?.archived) {
                      if (compactHistory) setLeftOpen(false);
                      onNavigate("projects");
                    } else openProject(projectHome);
                  }}>
                  <FolderIcon width={16} height={16} aria-hidden />
                  {pinnedWorkspace || savedTask || activeChat?.archived ? "Home in Projects" : "Browse Home…"}
                </button>
              )}
            </div>
            <input
              id="ask-chat-search"
              ref={searchRef}
              className="ask-chat-search"
              placeholder="Search conversations…"
              value={chatQuery}
              onChange={(e) => setChatQuery(e.target.value)}
              title="Search chat titles and messages"
              aria-label="Search chat titles and messages"
              aria-keyshortcuts="Control+Shift+F"
            />
            {hasArchived && <div className="ask-left-actions">
              <Button variant="secondary" size="sm" aria-pressed={!showArchived} onClick={() => setShowArchived(false)}>Saved</Button>
              <Button variant="secondary" size="sm" aria-pressed={showArchived} onClick={() => setShowArchived(true)}>Archived</Button>
            </div>}
            {editingChatId && editingChatId !== activeChat?.id && renameEditor()}
            <div className="ask-left-list">
              {filteredChats.length === 0 && !(chatError && !chats.length) && (
                <div className="ask-sidepanel-empty">{!historyLoaded ? "Loading conversations…"
                  : chatQuery ? "No matching conversations." : showArchived ? "No archived conversations." : "No saved conversations."}</div>
              )}
              {independentChats.length > 0 && <div className="ask-project-label">{hosted ? "Recent conversations" : "Chats"}</div>}
              {renderChatRows(independentChats)}
              {temporaryChats.length > 0 && <>
                <div className="ask-project-label">Temporary</div>
                {renderChatRows(temporaryChats)}
              </>}
              {projectGroups.length > 0 && <>
                <div className="ask-project-label">Projects</div>
                {projectGroups.map(([key, group]) => (
                  <details className="ask-project-group" key={key + (chatQuery.trim() ? ":search" : "")}
                    open={!closedProjects.has(key)}
                    onToggle={(event) => setClosedProjects((previous) => {
                      const next = new Set(previous);
                      const target = event.target as HTMLDetailsElement;
                      if (target.open) next.delete(key); else next.add(key);
                      return next;
                    })}>
                    <summary title={group.root}>
                      <FolderIcon width={15} height={15} aria-hidden />
                      <span>{group.name ?? folderName(group.root)}
                        {projectGroups.some(([otherKey, other]) => otherKey !== key
                          && (other.name ?? folderName(other.root)) === (group.name ?? folderName(group.root)))
                          && <small className="ask-project-parent">{group.root}</small>}
                      </span>
                      {!hosted && <button type="button" className="ask-chat-more ask-project-more"
                        aria-label={`Options for ${group.name ?? folderName(group.root)} · ${group.root}`}
                        aria-expanded={projectOptionsRoot === group.root}
                        onClick={(event) => { event.preventDefault(); event.stopPropagation(); event.currentTarget.closest("details")?.setAttribute("open", ""); setProjectOptionsRoot((previous) => previous === group.root ? null : group.root); }}>⋯</button>}
                      <ChevronRightIcon width={13} height={13} aria-hidden />
                    </summary>
                    {!hosted && projectOptionsRoot === group.root && (
                      <div className="ask-chat-options ask-project-options">
                        {renamingProjectRoot === group.root ? (
                          <form className="ask-project-rename" onSubmit={(event) => {
                            event.preventDefault();
                            const field = event.currentTarget.elements.namedItem("project-name") as HTMLInputElement | null;
                            const name = field?.value.trim() ?? "";
                            if (!name) return;
                            void renameProject(group.root, name);
                            setRenamingProjectRoot(null);
                          }}>
                            <input name="project-name" defaultValue={group.name ?? folderName(group.root)} maxLength={80} autoFocus
                              aria-label="Project name"
                              onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setRenamingProjectRoot(null); } }} />
                            <Button size="sm" type="submit">Save</Button>
                            <Button size="sm" variant="ghost" onClick={() => setRenamingProjectRoot(null)}>Cancel</Button>
                          </form>
                        ) : <>
                          <Button variant="ghost" size="sm" disabled={projectChangeBlocked}
                            onClick={() => { setProjectOptionsRoot(null); if (compactHistory) setLeftOpen(false); openProject(group.root, group.root === pinnedWorkspace); }}>
                            {group.root === pinnedWorkspace ? "Review access" : "Use in this chat"}
                          </Button>
                          {projects.some(row => !row.workflow_only && folderKey(row.root) === key)
                            ? <Button variant="ghost" size="sm" disabled={renamingLabels.has(group.root)} onClick={() => setRenamingProjectRoot(group.root)}>Rename project</Button>
                            : <Button variant="ghost" size="sm" disabled={!!runningChatId || ask.busy} onClick={() => registerRepository(group.root)}>Register Git repository</Button>}
                          <Button variant="ghost" size="sm" disabled={ask.busy || !!runningChatId || chatPending} onClick={() => {
                            if (window.confirm(`Remove "${group.name ?? folderName(group.root)}" from the saved list?\n${group.root}\nThis also removes its Git registration, if present. File access and conversations are kept. Connected folders remain visible.`)) {
                              setProjectOptionsRoot(null);
                              void removeProject(group.root);
                            }
                          }}>Remove from list</Button>
                        </>}
                      </div>
                    )}
                    <div className="ask-project-chats">
                      {renderChatRows(group.chats)}
                      {group.chats.length === 0 && <div className="ask-sidepanel-empty">No conversations in this project yet.</div>}
                    </div>
                  </details>
                ))}
              </>}
            </div>
            {!hosted && <nav className="ask-left-nav" aria-label="Ask PAIGE">
              <button type="button" onClick={() => { if (compactHistory) setLeftOpen(false); onNavigate("projects"); }}><FolderIcon aria-hidden /> Projects</button>
              <button type="button" onClick={() => { if (compactHistory) setLeftOpen(false); onNavigate("models"); }}><CpuIcon aria-hidden /> Models &amp; Connections</button>
            </nav>}
            {hosted && <>
              <nav className="ask-left-nav ask-left-nav-hosted" aria-label="Workspace destinations">
                <button type="button" onClick={() => { if (compactHistory) setLeftOpen(false); onNavigate("projects"); }}><FolderIcon aria-hidden /> Projects</button>
                <button type="button" onClick={() => { if (compactHistory) setLeftOpen(false); onNavigate("library"); }}><BookIcon aria-hidden /> Library</button>
                <button type="button" onClick={() => { if (compactHistory) setLeftOpen(false); onNavigate("models"); }}><CpuIcon aria-hidden /> Connections</button>
                <button type="button" onClick={() => { if (compactHistory) setLeftOpen(false); onNavigate("settings"); }}><SettingsIcon aria-hidden /> Settings</button>
              </nav>
              <div className="ask-left-footer">
                {owner?.ownerAccount && <div className="ask-left-account">
                  <span className="ask-left-avatar" aria-hidden="true">{owner.ownerAccount.slice(3, 5)}</span>
                  <button type="button" className="ask-left-account-meta ws-account-link" aria-label="Account"
                    onClick={() => {
                      if (compactHistory) setLeftOpen(false);
                      navigation?.navigate({ screen: "settings", section: "account" });
                    }}>
                    <span className="ask-left-account-label">Account</span>
                    <code className="ask-left-account-number">{owner.ownerAccount}</code>
                  </button>
                </div>}
                {owner?.ownerAccount && <button type="button" className="ask-left-signout" disabled={owner.ownerSigningOut} onClick={() => owner.onOwnerSignOut()}>
                  <SignOutIcon width={15} height={15} aria-hidden /> {owner.ownerSigningOut ? "Signing out…" : "Sign out"}
                </button>}
                {owner?.ownerStatus && <p className="ask-left-status" role="status">{owner.ownerStatus}</p>}
              </div>
            </>}
          </aside>
        )}

        {/* CENTER — Ask PAIGE */}
        {reading && <section className="ask-main ask-reading" data-new-draft={readingNew || undefined} key={reading.id}
          aria-label="Conversation" inert={!focusMode && compactHistory && leftOpen}>
          <button type="button" className="ask-return-run" disabled={activatingChat} onClick={() => {
            setReadingId(null);
            if (readerCanReview) reviewApproval();
            else requestAnimationFrame(() => transcriptRef.current?.focus({preventScroll:true}));
          }}>
            <span>{activeChat?.title ? "Return to " + activeChat.title : "Return to request"}</span>
            <strong role="status">{activatingChat ? "Opening conversation…" : readerCanReview ? "Review request"
              : pendingApproval?.outcome === "awaiting_confirmation" ? "Confirm in Windows"
              : pendingApproval ? "Needs approval"
              : ask.liveText && !ask.stopping && !phase && !activeStep && !refreshingReply ? "Replying…" : inlineStatus}</strong>
          </button>
          {!readingNew && <div className="ask-transcript-shell">
            <div className="ask-transcript" ref={readingPane} tabIndex={-1}
              onScroll={event => readingOffsets.current.set(reading.id,event.currentTarget.scrollTop)}>
              <h2 className="ask-transcript-heading">Conversation messages</h2>
              {reading.messages.length === 0 && <p>No messages yet.</p>}
              {reading.messages.map((m, i) => <div className="ask-turn" key={i}>
                <div className={"ask-msg ask-msg-" + m.role}>
                  <div className="ask-msg-role">{m.role === "assistant" ? "PAIGE" : "You"}</div>
                  {m.role === "assistant" && !connectorReceiptLabels[m.gateway ?? ""] && m.gateway !== "file-broker"
                    ? <ResponseBody text={m.text} />
                    : <div className="ask-msg-text">{m.text}</div>}
                </div>
              </div>)}
            </div>
          </div>}
          {!reading.archived && <div className="ask-reading-draft">
            {reviewScope && <div className="ask-folder-review">
              <span>Current folder: <bdi>{destinationRoot ?? "No project"}</bdi></span>
              {!!reviewChoices.length && <label>Folder to review
                <select disabled={chatPending || activatingChat || selectionFailed} value={proposedFolder ?? ""}
                  onChange={event => setFolderReview(event.target.value
                    ? { scope: reviewScope, root: event.target.value } : null)}>
                  <option value="">Keep current folder</option>
                  {reviewChoices.map(root => <option key={root} value={root}>{root}</option>)}
                </select>
              </label>}
              {proposedFolder && <span role="status">Review <bdi>{proposedFolder}</bdi> when this chat opens. No access has changed.</span>}
            </div>}
            <textarea ref={readingInput} aria-label={readingNew ? "Draft a new message" : "Draft a reply"}
              placeholder={readingNew ? "What would you like to work on?" : "Draft a reply…"}
              rows={readingNew ? 6 : 2}
              readOnly={reviewReadingDraft || !readingReady || chatPending}
              value={desktopDrafts.body(reading.id || null, reading.temporary)}
              onChange={event => {
                if (!readingReady || chatPending) return;
                const text = event.currentTarget.value;
                const draft = drafts.current.get(reading.id);
                if (needsDraftReview(draft)) return;
                drafts.current.set(reading.id, plainReadingDraft(text, draft));
                void desktopDrafts.change(reading.id || null, text, reading.temporary);
              }} />
            {desktopDrafts.error(reading.id || null) ? <span role="alert">{desktopDrafts.error(reading.id || null)}
              {desktopDrafts.retryable(reading.id || null) && <button type="button" className="ask-edit-unsent"
                disabled={chatPending || activatingChat}
                onClick={() => void desktopDrafts.open(reading.id || null, reading.temporary)}>Retry draft</button>}
            </span>
              : !readingReady ? "Opening draft…"
              : pendingDraft && savingDraft ? "Saving draft…"
              : reviewReadingDraft ? "Review this draft’s files or actions in the full composer when the current request finishes."
              : readingNew ? "Draft only. Choose a project or send when the current request finishes."
              : "You can send this draft when the current request finishes."}
          </div>}
        </section>}
        {switchingChat && <div className="ask-main" role="status">Opening conversation…</div>}
        <section hidden={!!reading || switchingChat} className="ask-main" aria-label="Conversation" inert={switchingChat || (compact && rightOpen && !teamPicker) || (!focusMode && compactHistory && leftOpen)}>
          {skillHandoffError && <div className="ask-error-banner" role="alert">
            {skillHandoffError}
            <Button variant="ghost" size="sm" onClick={() => setSkillHandoffError(null)}>Dismiss</Button>
          </div>}
          {teamPicker ? <TeamPicker chatId={activeChatId} project={activeChat?.project_roots[0] ?? null} model={modelLabel(modelChoice)} onCreate={acceptTeam} onCancel={() => setTeamPicker(false)} /> : <>
          {specialists.length > 0 && <div className="ask-team-roster" aria-label="Chat specialists">
            <strong>Specialists</strong>
            {specialists.map((member) => <button type="button" key={member.slug} title={`Mention @${member.slug}`}
              className="ask-chip" disabled={ask.busy || !!activeChat?.archived}
              onClick={() => { setInput(`${input.trimEnd()}${input.trim() ? " " : ""}@${member.slug} `); inputRef.current?.focus(); }}>
              {member.name}
            </button>)}
          </div>}
          <div className="ask-transcript-shell">
          <div className="ask-transcript" id="ask-transcript" ref={transcriptRef}
            data-workspace-scroll={"thread-" + (activeChatId ?? "new")}
            data-reading-ready={!hosted && historyLoaded ? "true" : undefined}
            role="region" aria-label="Conversation messages" tabIndex={0} onScroll={onTranscriptScroll}>
            {!hosted && activeChat && <header className="ask-conversation-heading">
              <h2 className="ask-transcript-heading">Conversation messages</h2>
              {pinnedWorkspace && !pinnedReady && <div className="ask-context-strip" aria-label="Working context">
                <FolderIcon width={14} height={14} aria-hidden />
                <span title={pinnedWorkspace}>{folderName(pinnedWorkspace)} · {workspaceAccess}</span>
                {!needsSavedWorkspace && !activeChat.archived && !activeChat.temporary &&
                  <button type="button" disabled={chatPending || ask.busy} onClick={() => openProject(pinnedWorkspace, true)}>Review project access</button>}
              </div>}
            </header>}
            {(hosted || (historyLoaded && !chatError)) && (!messages?.length && !showLiveReply && !runVisible) && (
              hosted ? <Welcome hosted onSeed={(seed) => { handleInputChange(seed); inputRef.current?.focus(); }}
                recent={chats.filter((c) => !c.archived).slice(0, 3).map((c) => ({ id: c.id, title: c.title, updated_at: c.updated_at }))}
                onOpen={(id) => selectChat(id)} />
                : <Welcome onSeed={(seed) => { handleInputChange(seed); inputRef.current?.focus(); }} />
            )}
            {messages?.map((m, i) => {
              const connectorReceipt = m.role === "user" ? connectorReceiptOf(m) : undefined;
              const skillSearch = connectorReceipt?.gateway === "skills-discovery" && connectorReceipt.outcome === "ok"
                ? readReceipt(connectorReceipt).discovery as SkillSearch | undefined : undefined;
              const evidence = evidenceOf(m);
              const interrupted = !hosted && m.role === "user" && !!m.turn_id &&
                interruptedWithoutReply(evidence,replyTurns,m.turn_id,showLiveReply ? ask.activeTurnId : null);
              const records = !hosted && (m.role === "assistant" || interrupted) && m.turn_id ? savedRows(evidence,m.turn_id) : [];
              const turnEvidence = m.role === "user" ? evidence : [];
              const tools = m.role === "assistant" ? toolNamesOf(evidence) : [];
              const windowed = m.role === "assistant" && evidence.some(event => {
                if (event.kind !== "model_turn" || event.tool !== "model_round" || event.outcome !== "answered") return false;
                const skipped = readReceipt(event).omitted_history_pairs;
                return typeof skipped === "number" && skipped > 0;
              });
              const imageReceipt = m.role === "assistant" && m.gateway === "chat-images"
                ? evidence.find((event) => event.tool === "chat_image" && event.kind === "tool" && event.outcome === "verified")
                : undefined;
              const imageData = imageReceipt ? readReceipt(imageReceipt) : undefined;
              const imagePath = imageData?.image && typeof imageData.image === "object" && "path" in imageData.image
                && typeof imageData.image.path === "string" ? imageData.image.path : undefined;
              const imageLabel = imageData?.source === "screenshot" ? "Ask PAIGE screenshot"
                : imageData?.source === "generated" ? "Generated image" : imagePath?.split("/").pop() ?? "Project PNG";
              const commandResults = m.role === "assistant" ? evidence.filter(event =>
                event.kind === "tool" && event.tool === "run_command") : [];
              const hasCommands = turnEvidence.some((event) => event.kind === "tool" && event.tool === "run_command");
              const hasPlan = turnEvidence.some(isWorkbenchPlan);
              const savedReport = !hosted && m.role === "assistant" && m.turn_id && activeChat &&
                !activeChat.temporary && !activeChat.archived && activeChat.recorded_turn_ids.includes(m.turn_id)
                ? artifactPreview(evidenceOf(m)) : null;
              const hasReport = turnEvidence.some((event) => ["create_word_report", "create_excel_workbook", "create_pdf_document"].includes(event.tool)
                && event.kind === "tool" && ["committed_verified", "target_verified"].includes(event.outcome));
              const selectedWorkflow = turnEvidence.find((event) => event.tool === "workflow_selected" && event.outcome === "selected");
              const selectedTemplate = selectedWorkflow && readReceipt(selectedWorkflow).template as WorkflowTemplate | undefined;
              const hasVisual = turnEvidence.some((event) => event.tool === "visual_before" && event.outcome === "verified");
              const hasComparison = turnEvidence.some((event) => event.tool === "visual_comparison" && event.outcome === "verified");
              const hasChanges = turnEvidence.some((event) => (event.kind === "tool" && event.tool === "git_diff") || hasWritePreview(event));
              return (
              <div className="ask-turn" data-read-index={hosted ? undefined : i} key={`${m.turn_id ?? ""}-${i}`}>
              <div className={`ask-msg ask-msg-${m.role}`}>
                {m.role === "assistant" ? (
                  <div className="ask-msg-heading">
                    <div className="ask-msg-role">PAIGE</div>
                  </div>
                ) : <div className="ask-msg-role">You</div>}
                {m.role === "assistant" && !connectorReceiptLabels[m.gateway ?? ""] && m.gateway !== "file-broker" ? (
                  <ResponseBody text={m.text} />
                ) : <div className="ask-msg-text">{m.text}</div>}
                {imageReceipt && activeChat && m.turn_id && (
                  <VerifiedPng chatId={activeChat.id} turnId={m.turn_id} label={imageLabel} alt={imageLabel}
                    onDisplay={() => { if (followLatest.current) transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight }); }} />
                )}
                {m.role === "assistant" && m.model_label && (
                  <div className="ask-msg-model">{m.gateway === "sovereign" && m.model
                    ? `PAIGE Sovereign · ${modelLabel("sovereign::" + m.model)}`
                    : m.model_label}
                    {tools.length > 0
                      ? <span className="ask-msg-evidence-dot" aria-hidden="true">·</span>
                      : !m.tool_events?.length && turnRanNoTools(evidence) ? " · no tools executed" : null}
                  </div>
                )}
                {windowed && <div className="ask-download-status">Used recent messages for this reply. Your full chat is saved.</div>}
                {!hosted && m.turn_id && activeChat && (interrupted || (m.role === "assistant" && activeChat.recorded_turn_ids.includes(m.turn_id))) &&
                  <TurnActivity key={JSON.stringify(["activity",activeChat.id,m.turn_id])} interrupted={interrupted} rows={records.length ? records : legacyRows(m.tool_events ?? [])}
                    inspect={!interrupted && records.length ? button=>showEvidence(m.turn_id ?? null,"Activity",button) : undefined} />}
                {hosted && tools.length > 0 && (
                  <div className="ask-msg-evidence-inline" title={tools.join(", ")}>Confirmed tools: {tools.join(", ")}</div>
                )}
                {hosted && m.tool_events && m.tool_events.length > 0 && (
                  <div className="ask-msg-tools">
                    {m.tool_events.map((t, j) => (
                      <div key={j} className={`ask-tool ${t.ok ? "ok" : "err"}`}>
                        <span className="ask-tool-name">{t.tool}</span>
                        <span className="ask-tool-summary">{t.summary}</span>
                      </div>
                    ))}
                  </div>
                )}
                {hosted && commandResults.length > 0 && (
                  <div className="ask-inline-command-output" role="group" aria-label="Command results">
                    {commandResults.map((event, index) => (
                      <div key={index} className="ask-activity-row">
                        <span className="ask-tool-name">{event.tool}</span>
                        <span>{activityText(event)}</span>
                      </div>
                    ))}
                  </div>
                )}
                {!hosted && m.role === "assistant" && m.turn_id && activeChat &&
                  <InlineDiffReceipts key={JSON.stringify(["diff",activeChat.id, m.turn_id])} events={evidence} />}
                {!!m.turn_id && turnEvidence.length > 0 && (
                  <div className="ask-turn-links">
                    <button className="ask-whatpdid-toggle" onClick={() => showEvidence(m.turn_id ?? null)}>
                      What PAIGE did ({turnEvidence.length})
                    </button>
                    {selectedTemplate && workflowTemplates[selectedTemplate] && <button className="ask-whatpdid-toggle"
                      onClick={(event) => showEvidence(m.turn_id ?? null, "Activity", event.currentTarget)}>
                      {workflowTemplates[selectedTemplate].name} · selected from chat
                    </button>}
                    {hasPlan && <button className="ask-whatpdid-toggle" onClick={(event) => showEvidence(m.turn_id ?? null, "Plan", event.currentTarget)}>View plan</button>}
                    {hasChanges && <button className="ask-whatpdid-toggle" onClick={() => showEvidence(m.turn_id ?? null, "Changes")}>View changes</button>}
                    {hasReport && <button className="ask-whatpdid-toggle" onClick={(event) => showEvidence(m.turn_id ?? null, "Activity", event.currentTarget)}>{hosted ? "View report" : "Report activity"}</button>}
                    {hasVisual && <button className="ask-whatpdid-toggle" onClick={(event) => showEvidence(m.turn_id ?? null, "Activity", event.currentTarget)}>
                      {hasComparison ? "View comparison" : "View Visual QA"}
                    </button>}
                    {hasCommands && <button className="ask-whatpdid-toggle" onClick={() => showEvidence(m.turn_id ?? null, "Terminal")}>View command output</button>}
                  </div>
                )}
                {!interrupted && m.role === "user" && m.turn_id?.split("-").length === 4 && !runVisible && savedTask?.turn_id !== m.turn_id &&
                  !activeChat?.recorded_turn_ids.includes(m.turn_id) && (
                  <div className="ask-msg-model">Turn interrupted. Check the recorded activity before retrying.</div>
                )}
                {savedReport && m.turn_id && <button type="button" className="ask-file-link paige-deliverable"
                  onClick={event => reviewReport({ turn: m.turn_id!, path: savedReport.path, sha: savedReport.sha }, event.currentTarget)}>
                  <FileTextIcon width={16} height={16} aria-hidden />
                  <span>
                    <small>{savedReport.kind === "word" ? "Word document" : savedReport.kind === "excel" ? "Excel workbook" : "PDF document"}</small>
                    Review <bdi>{savedReport.path.split(/[\\/]/).pop()}</bdi>
                  </span>
                  <ChevronRightIcon width={14} height={14} aria-hidden />
                </button>}
                {activeChat && m.turn_id && showsDocumentCopy({
                    isAssistant: m.role === "assistant", turnId: m.turn_id,
                    replySaved: savedReplies.has(m.turn_id),
                    hasCommittedDocument: hasReport, savedReport: savedReport || null,
                }) &&
                  // An export affordance under every reply implies a document under every reply.
                  // It now appears only when the turn produced or committed one, or when a real saved
                  // artifact exists - the same authority the "Review <file>" link already uses
                  // (Owner direction 2026-12-28).
                  <DocumentCopy key={JSON.stringify(["copy",activeChat.id,m.turn_id])} chatId={activeChat.id} turnId={m.turn_id}
                    text={m.text} disabled={ask.busy || chatPending}
                    onOpen={(button) => {
                      const id = "reply:" + m.turn_id;
                      workbenchOrigin.current = button;
                      setDocumentFocus({id});
                      chooseWorkbench("Versions", id);
                    }} />}
                {m.role === "assistant" && <ReplyActions text={m.text} playbackOwner={autoVoiceTurn && m.turn_id === autoVoiceTurn ? autoVoiceOwner : undefined}
                  onActivity={m.turn_id && evidenceOf(m).some((event) => event.kind === "tool" || event.kind === "handoff")
                  ? (trigger) => showEvidence(m.turn_id ?? null, "Activity", trigger) : undefined} />}
              </div>
              {connectorReceipt && (
                <button type="button" className="ask-inline-receipt"
                  onClick={() => showEvidence(m.turn_id ?? null)}>
                  <ActivityIcon width={16} height={16} aria-hidden />
                  <span>
                    <strong>{connectorReceiptLabels[connectorReceipt.gateway]}</strong>
                    <span>{[connectorReceipt.summary, receiptElapsed(connectorReceipt)].filter(Boolean).join(" · ")}</span>
                  </span>
                  <ChevronRightIcon width={14} height={14} aria-hidden />
                </button>
              )}
              {(connectorReceipt?.gateway === "public-web-search" || connectorReceipt?.gateway === "omniroute-web")
                && <SearchResults event={connectorReceipt} />}
              {skillSearch && <SkillDiscovery initial={skillSearch} onInstalled={onInstalled} onUse={onUseInstalled} />}
              {(!hosted || specialists.length > 0) && m.role === "user" && <TeamActivity events={teamActivityOf(m)}
                running={runVisible && ask.busy && ask.activeTurnId === m.turn_id} />}
              </div>
              );
            })}
            {(showLiveReply || refreshingReply) && (
              <div className="ask-msg ask-msg-assistant">
                <div className="ask-msg-role">
                  PAIGE{!hosted && <TurnElapsed since={startedAt} />}
                  {replying && <span className="ask-streaming-caret" aria-hidden="true" />}
                </div>
                {replying && <span role="status" className="pta-status">PAIGE is replying</span>}
                {hosted && startingReply && !ask.liveText ? (
                  <div className="ask-starting" role="status" aria-label="PAIGE is starting a reply">
                    <span aria-hidden="true" /><span aria-hidden="true" /><span aria-hidden="true" />
                  </div>
                ) : null}
                {!hosted && !pendingApproval && (!ask.liveText || ask.stopping || refreshingReply || activeStep || phase) && (
                  <div className="ask-run-summary">
                    <span className="ask-run-indicator" data-tone={waitTone} aria-hidden="true" />
                    <small role="status" aria-atomic="true">{inlineStatus}</small>
                    {showLiveReply && progressTurn && !startingReply && lastActivity && lastActivity.turn_id === progressTurn &&
                      <Button size="sm" variant="ghost" onClick={(event) => showEvidence(progressTurn, "Activity", event.currentTarget)}>View activity</Button>}
                  </div>
                )}
                {!hosted && showLiveReply && runVisible && ask.activeTurnId &&
                  <TurnActivity live key={ask.activeTurnId} rows={liveRows(ask.activity, ask.activeTurnId)} />}
                {ask.liveText ? (
                  <ResponseBody text={ask.liveText} streaming />
                ) : null}
                {livePlan && <button type="button" className="ask-whatpdid-toggle"
                  onClick={(event) => showEvidence(livePlan.turn_id ?? null, "Plan", event.currentTarget)}>View plan</button>}
                {liveTools.length > 0 && (
                  <div className="ask-live-activity" role="status" aria-live="polite" aria-label="Recent tool activity">
                    {liveTools.map((event, index) => (
                      <div key={index} className="ask-activity-row">
                        <span className="ask-tool-name">{hosted ? event.tool : liveToolName(event.tool)}</span>
                        <span>{event.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {hosted && approvalCard}
            {hosted && sendError && <div className="ask-error-banner">{sendError}</div>}
            {ask.cancelNotice && <div className="ask-hosted-status" role="status">{ask.cancelNotice}</div>}
            {selectionFailed && <Button size="sm" variant="secondary" disabled={chatPending || ask.busy}
              onClick={() => void withChatAction(async () => {
                await restoreSelection();
              })}>Reconnect conversation</Button>}
            {chatError && !showReviewNotice && websiteDraftRecovery === null && (
              <div className="ask-error-banner" role="alert">
                {!chats.length && (hosted || !historyLoaded) ? "Saved conversations couldn’t be loaded." : chatError}
                {chatError === reviewNotice ?
                  <Button variant="ghost" size="sm" onClick={() => {
                    setChatError(null);
                    chooseWorkbench("Versions");
                  }}>Review edits</Button> :
                  chatError.startsWith("Folder access remains") ?
                  <Button variant="ghost" size="sm" onClick={() => setChatError(null)}>Dismiss</Button> :
                  <Button variant="ghost" size="sm" onClick={reloadConversations} disabled={chatPending}>
                    Reload conversations
                  </Button>}
              </div>
            )}
          </div>
          {awayFromLatest && (
            <button type="button" className="ask-jump-latest ask-round-control" aria-label="Jump to latest message"
              title="Jump to latest message" aria-controls="ask-transcript" onClick={jumpToLatest}>
              <ArrowUpIcon width={18} height={18} aria-hidden />
            </button>
          )}
          </div>

          <div className="ask-composer" inert={!hosted && !historyLoaded}>
            {/* Keep desktop failures next to the draft without moving the reader's transcript position. */}
            {activeDraftAllowed && desktopDrafts.error(activeChatId) &&
              <div className="ask-error-banner ask-draft-error" role="alert">
                <span>{desktopDrafts.error(activeChatId)}</span>
                {desktopDrafts.retryable(activeChatId) && <button type="button" className="ask-edit-unsent"
                  onClick={() => void desktopDrafts.open(activeChatId, activeChat?.temporary)}>Retry</button>}
              </div>}
            {proposedFolder && !reading && !running && !selectionFailed && !projectPicker && !switchingChat &&
              <div className="ask-folder-review" role="group" aria-label="Review folder change">
                <span>Current folder: <bdi>{selectedRoot ?? "No project"}</bdi></span>
                <span>Switch folder to <bdi>{proposedFolder}</bdi>?</span>
                <div>
                  <Button size="sm" disabled={projectChangeBlocked} onClick={() => openProject(proposedFolder)}>Use folder</Button>
                  <Button size="sm" variant="ghost" onClick={() => setFolderReview(null)}>Keep current folder</Button>
                </div>
              </div>}
            {held && !!input.trim() && <div className="ask-hosted-status" role="status">Follow-up held. Review your draft before sending.</div>}
            {followUp ? <div className="ask-hosted-status" role="status">
              <span>Queued for Sovereign after this turn succeeds. Editing or leaving cancels the send.</span>
              <Button size="sm" variant="secondary" onClick={() => setFollowUp(null)}>Keep as draft</Button>
            </div> : canDraftNext && plainPrivateDraft && !!input.trim() && !ask.stopping && !ask.error &&
              <div className="ask-hosted-status">
                <span id="ask-follow-note">Ask Sovereign next without history, files or tools. Any approval stays separate.</span>
                <Button size="sm" variant="secondary" aria-describedby="ask-follow-note" onClick={() => {
                  if (activeChatId && ask.activeTurnId && modelChoice) {
                    setHeld(false);
                    setFollowUp({ turn: ask.activeTurnId, chat: activeChatId, root: selectedRoot, model: modelChoice, text: input });
                  }
                }}>Queue this message</Button>
              </div>}
            {canAskAlone && <div className="ask-hosted-status" role="status">
              <span id="ask-alone-note">{historyRefused ? "Earlier context couldn’t be verified. Your draft is here. "
                : savedTask ? "Your task stays paused. " : "Your folder selection stays in place. "}
                Ask Sovereign without history, files or tools.</span>
              <Button size="sm" variant="secondary" aria-describedby="ask-alone-note" disabled={!input.trim()}
                onClick={() => send(undefined, true)}>Send this message only</Button>
            </div>}
            {!hosted && sendError && !(canAskAlone && historyRefused) && <div className="ask-error-banner ask-draft-error" role="alert">
              <span>{connectionMessage(sendError)}</span>
              {!!input.trim() && !chatPending && !ask.busy && !activeChat?.archived && !projectPicker && !websiteDraftRecovery && <button type="button" className="ask-edit-unsent" onClick={() => inputRef.current?.focus()}>Edit draft</button>}
            </div>}
            {worktreeGate && <div className="ask-hosted-status" role="alert">
              <span>Your folder is the main checkout. Engineering needs an isolated linked worktree; PAIGE can create one from the current commit without touching your files.</span>
              <Button variant="secondary" size="sm" onClick={provisionWorktree} disabled={provisioning || chatPending || hasProjectFiles || scopedWorkflow}>
                {provisioning ? "Creating worktree..." : "Create isolated worktree"}
              </Button>
            </div>}
            {websiteDraftRecovery !== null ? <div className="ask-hosted-status" id="ask-hosted-status" role="alert">
              <span>{websiteDraftRecoveryCopy[websiteDraftRecovery.reason].message}</span>
              {websiteDraftRecovery.reason === "retry"
                ? <Button variant="secondary" size="sm" onClick={retryWebsiteDraft} disabled={chatPending}>
                    {websiteDraftRecoveryCopy.retry.action}
                  </Button>
                : <a className="pd-button pd-button-secondary pd-button-sm"
                    href={websiteDraftRecovery.reason === "expired" ? "/" : "/account.html"}
                    onClick={(event) => {
                      if (websiteDraftRecovery.reason === "expired" || readWebsiteDraft()) return;
                      event.preventDefault();
                      setWebsiteDraftRecovery(expiredWebsiteDraft);
                    }}>
                    {websiteDraftRecoveryCopy[websiteDraftRecovery.reason].action}
                  </a>}
            </div> : hosted && !canSubmit && <div className="ask-hosted-status" id="ask-hosted-status" role="status">
              <span>{ask.statusFailure === "access" ? "This session can’t access the conversation service. Sign out and sign back in."
                : ask.statusFailure === "unavailable" ? "The conversation service is currently unavailable. Your message is safe — try again in a moment."
                : ask.status && historyLoaded ? "Reload conversations to verify this workspace before sending."
                : "Checking the conversation service…"}</span>
              {ask.statusFailure ? <Button variant="ghost" size="sm" onClick={() => void ask.refresh()}>Retry</Button>
                : ask.status && historyLoaded && <Button variant="ghost" size="sm" onClick={reloadConversations} disabled={chatPending}>Reload conversations</Button>}
            </div>}
            {hosted && canSendOnHost && historyLoaded && !chatError && !ask.busy && !chatPending &&
              hasPendingHostedSend(activeChatId) && <div className="ask-hosted-status" role="status">
                A previous send wasn’t confirmed. Enter the same message and send it again to recover that request.
              </div>}
            {!hosted && approvalCard && <div key={JSON.stringify([pendingApproval.turn_id, requestId, pendingApproval.outcome])} aria-live="polite" className="ask-approval-scroll">
              {approvalCard}
            </div>}
            {showLiveReply && hosted && <section className="ask-run-progress" aria-label="Task progress">
              <div className="ask-run-summary" role="status" aria-atomic="true">
                <span className="ask-run-indicator" data-tone={pendingApproval ? "warning" : "neutral"} aria-hidden="true" />
                <strong>{pendingApproval ? pendingApproval.outcome === "awaiting_confirmation" ? "Waiting for Windows confirmation" : "Waiting for your approval" : liveMessage}</strong>
              </div>
              {pendingApproval?.outcome === "awaiting_review"
                ? <Button size="sm" onClick={(event) => reviewApproval(event.currentTarget)}>{hasWritePreview(pendingApproval) ? "Review changes" : "Review action"}</Button>
                : <Button size="sm" variant="ghost" onClick={(event) => showEvidence(progressTurn ?? null, "Activity", event.currentTarget)}>View activity</Button>}
            </section>}
            {savedTask && !runVisible && (
              <section className="ask-run-progress" aria-label="Saved coding task">
                <div className="ask-run-summary" role="status" aria-atomic="true">
                  <span className="ask-run-indicator" data-tone="warning" aria-hidden="true" />
                  <div><strong>{savedTask.blocked ? "Task needs attention"
                    : needsTaskFolder ? "Choose a project to continue"
                    : needsSavedWorkspace ? "Workspace access needs attention"
                    : waitingForWorkspace ? "Ready to continue with this folder"
                    : savedTask.restart_waiting && !savedTask.restart_ready ? "Restart PAIGE to run the saved tests"
                    : savedTask.restart_ready ? "Saved tests are ready to run"
                    : "Paused at a saved checkpoint"}</strong>
                    {lastVerified?.step && <small>Last verified step · {lastVerified.step.title}</small>}
                    {(savedTask.blocked || pauseExplanation) && <small>{savedTask.blocked || pauseExplanation}</small>}
                  </div>
                </div>
                <div className="ask-progress-actions">
                {needsTaskFolder ? (
                  <Button size="sm" onClick={() => {
                    setProjectPicker(true);
                  }}>Choose project</Button>
                ) : needsSavedWorkspace ? (
                  <Button size="sm" onClick={restoreTaskWorkspace} disabled={ask.busy || chatPending || broker.busy || !!activeChat?.archived}>Restore workspace access</Button>
                ) : savedTask.restart_waiting && !savedTask.restart_ready ? null : (
                  <Button size="sm" onClick={() => resumeTask()} disabled={ask.busy || chatPending || !!savedTask.blocked || !!activeChat?.archived}>
                    {waitingForWorkspace ? "Continue with this folder" : "Resume task"}
                  </Button>
                )}
                {savedTask.can_retry_openrouter_free && !needsSavedWorkspace && !waitingForWorkspace && !savedTask.restart_waiting && !savedTask.blocked && (
                  <Button size="sm" onClick={() => resumeTask(true)} disabled={ask.busy || chatPending || !!activeChat?.archived}
                    title="Send this saved task’s context to OpenRouter Free for this task only">
                    Resume with OpenRouter Free
                  </Button>
                )}
                <details className="ask-progress-options"><summary>Task options</summary>
                  {!savedTask.blocked && <>
                    <Button size="sm" variant="ghost"
                      onClick={(event) => { routeTrigger.current = event.currentTarget; setRoutePicker((open) => !open); }}
                      aria-expanded={routePicker} aria-controls="ask-route-options"
                      disabled={ask.busy || chatPending}
                      title="Continue this same saved Work on another qualified route">Continue on another route…</Button>
                    {routePicker && <div className="ask-route-list" id="ask-route-options" ref={routeList}
                      role="group" aria-label="Qualified continuation routes">
                      {(ask.status?.catalog ?? [])
                        .filter((m) => m.tools
                          && !(m.gateway === savedTask.model_gateway && m.id === savedTask.model_id)
                          && (m.gateway === "sovereign"
                            || (m.gateway === "openrouter-direct" && (m.id === "openrouter/free" || m.id.endsWith(":free")))))
                        .slice(0, 6).map((m) => (
                        <Button key={`${m.gateway}::${m.id}`} size="sm" variant="ghost"
                          disabled={ask.busy || chatPending}
                          title="Only this conversation's model context goes to that route; files, Work and receipts stay local. Zero-cost routes only."
                          onClick={() => { setRoutePicker(false); resumeTask(false, `${m.gateway}::${m.id}`); }}>
                          {`${m.id} · ${m.gateway === "sovereign" ? "PAIGE Sovereign" : m.gateway === "openrouter-direct" ? "OpenRouter" : m.gateway}`}
                        </Button>
                      ))}
                      <p className="ask-route-note">Each switch is confirmed and receipted; your files, Work and evidence stay on this machine.</p>
                    </div>}
                  </>}
                  <Button size="sm" variant="ghost" onClick={(event) => showEvidence(savedTask.turn_id, lastVerified?.step?.tab ?? "Activity", event.currentTarget)}>View activity</Button>
                  <Button size="sm" variant="ghost" onClick={endTask} disabled={ask.busy || chatPending}>End task</Button>
                </details>
                </div>
              </section>
            )}
            {!showLiveReply && !savedTask && latestResult?.step && <section className="ask-run-progress" aria-label="Latest recorded result">
              <div className="ask-run-summary">
                <span className="ask-run-indicator" data-tone={latestResult.step.tone} aria-hidden="true" />
                <div><strong>{latestResult.step.title}</strong>{latestResult.step.detail && <small>{latestResult.step.detail}</small>}</div>
              </div>
              <Button size="sm" variant="ghost" onClick={(event) => showEvidence(latestResult.event.turn_id ?? null,
                latestResult.step?.tab ?? "Activity", event.currentTarget)}>
                {latestResult.step.tab === "Terminal" ? "View command receipt" : latestResult.step.tab === "Plan" ? "View plan" : "View changes"}
              </Button>
            </section>}
            {workflowChoices.length > 0 && <div className="ask-workflow-draft" aria-label="Choose a workflow">
              <div>
                <strong>This request fits more than one workflow. Which should I start?</strong>
                <div className="ask-word-actions">
                  {workflowChoices.map((template) => <Button key={template} size="sm" variant="secondary"
                    onClick={() => chooseWorkflow(template, true)}>{workflowTemplates[template].name}</Button>)}
                </div>
              </div>
              <Button size="sm" variant="ghost" onClick={() => {
                setWorkflowChoices([]);
                setSkipIntentText(input.trim());
                inputRef.current?.focus();
              }}>Keep chatting</Button>
            </div>}
            {workflowDraft && <div className="ask-workflow-draft">
              <div>
                <strong>{workflowTemplates[workflowDraft].name}</strong>
                {workflowIntentText ? <small role="status">Selected from your request</small>
                  : <small>{workflowTemplates[workflowDraft].prompt}</small>}
                {workflowIntentText && !visualProposalOnly && <small>Send to start this workflow in Build.</small>}
                {workflowDraft === "engineering_v1" && <small>PAIGE checks project access and requests approval for changes and commands.</small>}
                {workflowDraft === "engineering_v1" && <label>
                  <input type="checkbox" checked={restartBeforeTests} disabled={ask.busy}
                    onChange={event => setRestartBeforeTests(event.target.checked)} /> Run saved offline Cargo tests after restart
                </label>}
                {workflowDraft === "visual_qa_v1" && <div className="ask-visual-fields">
                  <label>
                    <input type="checkbox" checked={captureWindow} disabled={ask.busy}
                      onChange={event => setCaptureWindow(event.target.checked)} /> Capture PAIGE’s window
                  </label>
                  {!captureWindow && <label>Before screenshot
                    <input ref={screenshotRef} type="text" value={beforePng} disabled={ask.busy} placeholder="screenshots/before.png"
                      onChange={event => setBeforePng(event.target.value)} />
                  </label>}
                  <label>CSS file
                    <input ref={stylesheetRef} type="text" value={workflowFile} disabled={ask.busy} placeholder="src/styles.css"
                      onChange={event => setWorkflowFile(event.target.value)} />
                  </label>
                  <small>{captureWindow ? "Windows will ask before capturing the visible PAIGE window. Use a stylesheet path relative to this chat’s worktree."
                    : (!beforePng.trim() && !workflowFile.trim() ? "Which PNG and stylesheet should I use?"
                    : !beforePng.trim() ? "Which PNG should I inspect?"
                    : !workflowFile.trim() ? "Which stylesheet should I review?" : "Send when ready.") + " Use paths relative to this chat’s worktree."}</small>
                  <small>{visualProposalOnly ? "PAIGE will stop at a proposed diff." : "PAIGE will request approval before making an edit."} Screenshot sharing requires approval.</small>
                </div>}
                {workflowDraft === "engineering_v1" && restartBeforeTests && <label>
                  Limit this run to one file (optional)
                  <input type="text" value={workflowFile} disabled={ask.busy} placeholder="src/path.rs"
                    onChange={event => setWorkflowFile(event.target.value)} />
                </label>}
              </div>
              <Button variant="ghost" size="sm" onClick={() => {
                setSkipIntentText(input.trim());
                setWorkflowDraft(null);
                setWorkflowIntentText(null);
                setBeforePng("");
                setCaptureWindow(false);
                setWorkflowFile("");
                inputRef.current?.focus();
              }} disabled={ask.busy}>{workflowIntentText ? "Keep chatting" : "Remove"}</Button>
            </div>}
            {/* Chips */}
            {projectPicker && <div className="ask-palette ask-project-picker" role="dialog" aria-labelledby="ask-folder-title">
              <h3 className="ask-palette-title" id="ask-folder-title" tabIndex={-1}>{accessRequest ? "Connect a folder" : "Folders for this chat"}</h3>
              {accessRequest ? <FolderAccess accessRequest={accessRequest} setAccessRequest={setAccessRequest}
                chatPending={chatPending} scopeMode={scopeMode} inChat
                blocked={ask.busy || !!runningChatId || (!accessRequest.review && projectChangeBlocked)}
                onReview={() => openProject(accessRequest.root, accessRequest.review, accessRequest)} onBack={() => setAccessRequest(null)} /> : <>
              <small>{projectChangeBlocked
                ? hasProjectFiles ? "Remove attached files and references before switching folders."
                : scopedWorkflow ? "Clear the workflow file paths before switching folders."
                : "Finish active work and clear staged items before switching. You can still save folders from Add project."
                : "Choose where PAIGE works next. Previous connections and messages stay in this chat."}</small>
              {registryUnavailable && <small role="status">Couldn’t load registered repositories. Browse to find a folder.</small>}
              {homeSaved && projectHome && (
                <button type="button" className="ask-palette-item ask-project-choice"
                  disabled={projectChangeBlocked} onClick={() => openProject(projectHome)}>
                  <FolderIcon width={16} height={16} aria-hidden />
                  <span><strong>Browse Home…</strong><small>Choose a specific folder. Home access is not granted.</small></span>
                </button>
              )}
              {folderChoices([selectedRoot], activeChat?.project_connections ?? [], projects.map(row => row.root),
                bookmarks, broker.status?.remembered_roots ?? [], [authorizedWorkspace])
                .filter(root => !isProjectHome(root, projectHome)).map(root => {
                  const key = folderKey(root);
                  const current = !!selectedRoot && folderKey(selectedRoot) === key;
                  const name = projects.find(row => folderKey(row.root) === key)?.name ?? folderName(root);
                  const connected = activeChat?.project_connections?.some(path => folderKey(path) === key);
                  return <button key={key} type="button" className="ask-palette-item ask-project-choice"
                    aria-current={current ? "true" : undefined}
                    disabled={current ? selectedAccess || ask.busy || chatPending || !!runningChatId : projectChangeBlocked}
                    onClick={() => openProject(current ? selectedRoot! : root, current)}>
                    <FolderIcon width={16} height={16} aria-hidden />
                    <span><strong>{name}</strong>{current ? selectedAccess ? " · Current" : " · Review access"
                      : connected ? " · In this chat" : ""}<small>{root}</small></span>
                  </button>;
                })}
              <div className="ask-project-picker-actions">
                <Button variant="secondary" size="sm" disabled={projectChangeBlocked} onClick={() => openProject()}>Browse…</Button>
                {pinnedWorkspace ? <Button variant="ghost" size="sm" disabled={projectChangeBlocked}
                  onClick={detachProject}>Disconnect from this chat</Button>
                : <Button variant="ghost" size="sm" disabled={projectChangeBlocked} onClick={() => {
                  if (projectChangeBlocked || chatAction.current) return;
                  setPendingWorkspace(null);
                  setProjectPicker(false);
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}>Continue without a project</Button>}
                <Button variant="ghost" size="sm" disabled={chatPending} onClick={() => {
                  dismissFolderPicker();
                }}>Cancel</Button>
              </div>
              </>}
            </div>}
            {!savedTask && <AttachmentTray items={staged.entries}
              hint={staged.dragging ? "Drop to check and stage these files" : staged.notice}
              pending={staged.pending} onRetry={staged.retry} onRemove={(path) => {
                staged.remove(path);
                inputRef.current?.focus();
              }} />}
            <div className="ask-chips">
              {selectedSkill && !savedTask && <span className="ask-chip ask-skill-chip">
                <span id="ask-active-skill">{selectedSkill.name}</span>
                <button type="button" className="ask-chip-x" aria-label={`Remove ${selectedSkill.name} skill`}
                  disabled={ask.busy} onClick={() => { setSkillId(null); inputRef.current?.focus(); }}>×</button>
              </span>}
              {!savedTask && fileMismatch && <small role="alert">{fileNotice}</small>}
              {!savedTask && attachments.map((a) => (
                <span key={a} className="ask-chip ask-chip-attach" title={`Attached: ${a}`}>
                  📎 {a}
                  <button className="ask-chip-x" aria-label={`Remove attachment ${a}`} onClick={() => setAttachments((p) => p.filter((x) => x !== a))}>×</button>
                </span>
              ))}
              {!savedTask && contextRefs.map((c) => (
                <span key={c} className="ask-chip ask-chip-ctx" title={`Context: ${c}`}>
                  @ {c}
                  <button className="ask-chip-x" aria-label={`Remove reference ${c}`} onClick={() => setContextRefs((p) => p.filter((x) => x !== c))}>×</button>
                </span>
              ))}
            </div>

            {slashOpen && (
              <Card className="ask-palette">
                {SLASH_COMMANDS.map((c) => (
                  <button key={c.cmd} className="ask-palette-item" onClick={() => applySlash(c)}>
                    <code>{c.cmd}</code>
                    <span>{c.label}</span>
                  </button>
                ))}
              </Card>
            )}

            {atOpen && specialists.length > 0 && (
              <Card className="ask-palette">
                <div className="ask-palette-title">Mention a specialist</div>
                {specialists.filter((member) => `${member.slug} ${member.name}`.toLowerCase().includes(atQuery.toLowerCase())).map((member) => (
                  <button type="button" key={member.slug} className="ask-palette-item" onClick={() => {
                    setInput(input.replace(/@[\w-]*$/, `@${member.slug} `));
                    setAtOpen(false);
                    inputRef.current?.focus();
                  }}>
                    <code>@{member.slug}</code> <span>{member.name}</span>
                  </button>
                ))}
              </Card>
            )}
            {atOpen && !savedTask && (
              <Card className="ask-palette">
                <div className="ask-palette-title">Reference a file (@)</div>
                {!brokerGranted && (
                  <div className="ask-palette-hint">Choose a project above the message box to reference its files.</div>
                )}
                {brokerGranted && filteredFiles.map((f) => (
                  <button key={f.rel_path} className="ask-palette-item" onClick={() => addContextRef(f.rel_path)}>
                    <code>@ {f.rel_path}</code>
                  </button>
                ))}
                {brokerGranted && filteredFiles.length === 0 && (
                  <div className="ask-palette-hint">No files match “{atQuery}”.</div>
                )}
              </Card>
            )}

            {attachOpen && !savedTask && (
              <Card className="ask-palette">
                <div className="ask-palette-title">Attach a file</div>
                <input className="ask-palette-search" placeholder="Filter files…" value={attachQuery} onChange={(e) => setAttachQuery(e.target.value)} autoFocus />
                {!brokerGranted && (
                  <div className="ask-palette-hint">Choose a project above the message box to attach its files.</div>
                )}
                {brokerGranted && filteredAttach.map((f) => (
                  <button key={f.rel_path} className="ask-palette-item" onClick={() => addAttachment(f.rel_path)}>
                    <code>📎 {f.rel_path}</code>
                    <span>{Math.ceil(f.size / 1024)} KB</span>
                  </button>
                ))}
              </Card>
            )}

            {composerMenu && <div className="pd-card ask-palette ask-composer-menu" id="ask-composer-options"
              onKeyDown={(event) => {
                if (event.key === "Escape") { event.stopPropagation(); setComposerMenu(null); menuButton.current?.focus(); }
              }}>
              {composerMenu === "options" && <>
                <button type="button" className="ask-palette-item" onClick={() => {
                  setComposerMenu(null); setAttachOpen(true);
                }}>Attach a project file</button>
                <button type="button" className="ask-palette-item" disabled={staged.pending}
                  onClick={() => { if (hosted) { staged.pickWeb(); setComposerMenu(null); inputRef.current?.focus(); } else void pickAttachments(false); }}>Choose files…</button>
                {!hosted && <button type="button" className="ask-palette-item" disabled={staged.pending}
                  onClick={() => void pickAttachments(true)}>Choose a folder…</button>}
                <button type="button" className="ask-palette-item" onClick={() => {
                  setSkillQuery(""); setComposerMenu("skills");
                }}>Use a skill…</button>
                <button type="button" className="ask-palette-item" onClick={() => setComposerMenu("workflows")}>Run a workflow…</button>
                {!hosted && <button type="button" className="ask-palette-item" aria-keyshortcuts="Control+K Meta+K"
                  disabled={commandBlocked} onClick={() => {
                    menuButton.current?.focus();
                    setComposerMenu(null);
                    setCommandPaletteOpen(true);
                  }}>Chat commands <kbd>Ctrl+K</kbd></button>}
              </>}
              {composerMenu === "skills" && <>
                <input className="ask-palette-search" type="search" placeholder="Search skills…" aria-label="Search skills"
                  autoFocus value={skillQuery} onChange={(event) => setSkillQuery(event.target.value)} />
                {matchingSkills.map((skill) => (
                  <button type="button" className="ask-palette-item ask-option-description" key={skill.id} onClick={() => {
                    setSkillId(skill.id); setComposerMenu(null); inputRef.current?.focus();
                  }}><strong>{skill.name}</strong><small>{skill.description}</small></button>
                ))}
                {!matchingSkills.length && <p className="ask-palette-hint">{enabledSkills.length ? "No matching skills." : "No skills enabled."}</p>}
                <button type="button" className="ask-palette-item" onClick={() => {
                  setComposerMenu(null);
                  window.dispatchEvent(new CustomEvent("paige-navigate", { detail: "settings" }));
                }}>Manage skills in Settings</button>
                <button type="button" className="ask-palette-item" onClick={() => {
                  setComposerMenu(null);
                  setSkillId(null);
                  setInput(skillQuery.trim() ? "Find a GitHub skill for " + skillQuery.trim() : "Find a GitHub skill for ");
                  inputRef.current?.focus();
                }}>Find skills on GitHub</button>
              </>}
              {composerMenu === "workflows" && (Object.keys(workflowTemplates) as WorkflowTemplate[]).map((id) => (
                <button type="button" className="ask-palette-item ask-option-description" key={id}
                  onClick={() => chooseWorkflow(id)}>
                  <strong>{workflowTemplates[id].name}</strong>
                  <small>{workflowTemplates[id].description}</small>
                </button>
              ))}
            </div>}
            {hosted && owner?.ownerAccount && /^(?:remember this|forget that|don['’]t remember that|what do you (?:know|remember) about me|why did you remember that|that['’]s no longer correct|keep this within this project)\b/i.test(input.trim()) && (
              <div><Button size="sm" variant="secondary" onClick={() => navigation?.navigate({ screen: "settings", section: "memory" })}>
                Manage saved memories
              </Button></div>
            )}
            <div className="ap-inputrow">
              <Composer
                hosted={hosted}
                input={input}
                inputRef={inputRef}
                inputPlaceholder={activeChat?.archived ? "Unarchive this chat to send a message"
                  : !draftReady ? desktopDrafts.error(activeChatId) ? "Draft unavailable" : "Opening draft…"
                  : canDraftNext ? "Draft a follow-up to send when this reply finishes…"
                  : ask.busy ? hosted ? "PAIGE is working..." : "Message Ask PAIGE…"
                  : savedTask ? "Write a question while your task stays paused"
                  : !hosted && scopedModel && selectedAccess && !workflowDraft && displayedMode === "build"
                    ? "Ask a question or try “Read src/example.ts and propose a change”"
                  : hosted ? "Message Ask PAIGE…" : "Message Ask PAIGE, or @mention a specialist..."}
                inputAriaDescribedBy={hosted && !canSubmit ? "ask-hosted-status"
                  : temporaryChat ? "ask-temporary-status"
                  : selectedSkill && !savedTask ? "ask-active-skill" : undefined}
                inputDisabled={!draftReady || websiteDraftRecovery !== null || projectPicker || (ask.busy && !canDraftNext) || chatPending || !!activeChat?.archived}
                onInputChange={handleInputChange}
                onSend={() => send()}
                busy={ask.busy}
                onCancel={() => { if (!ask.stopping) void ask.cancel(); }}
                cancelLabel={ask.stopping ? "Stopping…" : !preparingTurn && mode === "build" && (hosted || (ask.selection?.selected && ask.selection.selected.gateway !== "sovereign")) ? "Pause" : "Cancel"}
                sendDisabled={!canSubmit || !input.trim() || !historyLoaded || !!goBlock || preparingTurn || chatPending || !!runningChatId || projectPicker || !!activeChat?.archived || staged.pending || staged.entries.length > 0}
                mode={displayedMode}
                onSetMode={switchMode}
                modeLocked={!!workflowDraft}
                modeHint={goBlock ?? (savedTask ? "This paused task keeps the mode it was saved with. Your choice here applies to the next turn." : modeHint)}
                onOpenVoice={hosted ? () => setVoiceOpen(true) : undefined}
                onPickFiles={hosted ? () => void staged.pickWeb() : undefined}
                workspaceLabel={(pinnedWorkspace ?? pendingWorkspace) ? "▦ " + folderName((pinnedWorkspace ?? pendingWorkspace) as string) : "◇ No project"}
                onWorkspaceOpen={() => {
                  if (pinnedWorkspace && !needsSavedWorkspace) {
                    setProjectPicker(open => !open);
                    return;
                  }
                  if (needsSavedWorkspace && savedTask?.root) {
                    restoreTaskWorkspace();
                  }
                  else setProjectPicker((open) => !open);
                }}
                projectPickerOpen={projectPicker}
                accessLabel={projectWarning ?? (scopeMode === "full" ? "Full access"
                  : scopeMode === "observe" ? "Observe — read only"
                  : scopeMode === "selected" ? "Selected access" : "Access unavailable")}
                accessFull={scopeMode === "full" && !projectWarning}
                accessTitle={`Computer access setting: ${scopeLabel}. ${workspaceAccess}. ${scopeNote}`}
                menuTriggerNode={!hosted && <><button type="button" ref={menuButton} className="ap-btn icon" aria-label="More message options"
                  aria-expanded={composerMenu !== null} aria-controls="ask-composer-options"
                  disabled={!historyLoaded || ask.busy || chatPending || !!savedTask || !!activeChat?.archived}
                  onClick={() => { setComposerMenu((menu) => menu ? null : "options"); setAttachOpen(false); }}>＋</button>
                  <Button variant="ghost" size="sm" onClick={openTeamPicker} aria-label={specialists.length ? "Manage specialists" : "Add specialists"}
                    title={specialists.length ? "Manage specialists" : pendingWorkspace ? "Save this chat with its project and choose specialists" : "Add specialists"}
                    disabled={ask.busy || chatPending || !!activeChat?.archived}>Team{specialists.length ? " (" + specialists.length + ")" : ""}</Button></>}
                modelNode={!hosted && <div className="ask-composer-model"><ModelPicker status={ask.statusFailure ? null : ask.status} choice={modelChoice} onChange={changeModel}
                  onOpen={() => void ask.refreshPicker(false, true)} onRefresh={() => ask.refreshPicker(true, true)}
                  refreshing={ask.checkingModelRoutes.length > 0} checkingRoutes={ask.checkingModelRoutes} refreshFailed={!!ask.statusFailure}
                  canPinGo={goChat} inheritedGo={chatModelOverride === null && !!savedModel?.startsWith("opencode-go::")}
                  onConnections={() => onNavigate("models")} disabled={ask.busy} />
                  <ReasoningPill status={ask.statusFailure ? null : ask.status} choice={modelChoice} disabled={ask.busy || !ask.status}
                    onSet={ask.setReasoningLevel} /></div>}
                routeLine={<>
                  {pendingDraft && savingDraft && <div className="ap-status-line" role="status">Saving draft…</div>}
                  {temporaryChat && <div className="ap-status-line ask-temporary-status" id="ask-temporary-status" role="status">
                    Temporary conversation · Memory is skipped for this chat.
                  </div>}
                  {ask.busy && ask.selection?.selected && <div className="ask-selected-line">
                    {ask.selection.selected.gateway === "sovereign"
                      ? `PAIGE Sovereign · ${modelLabel("sovereign::" + ask.selection.selected.id)}`
                      : `${ask.selection.selected.id} · ${ask.selection.selected.gateway}`}
                  </div>}
                </>}
              />
            </div>

          </div>
          </>}
        </section>

        {/* RIGHT — Project tools and receipts */}
          {!reading && !switchingChat && compact && rightOpen && !teamPicker && <button className="ask-workbench-scrim" type="button" tabIndex={-1}
            aria-label="Dismiss Workbench" onClick={closeWorkbench} />}
          <aside className="ask-right" id="ask-right-panel" aria-label="Workbench" hidden={!workbenchVisible} data-workspace-scroll="workbench">
            <div className="ask-workbench-header">
              <h2><ActivityIcon width={16} height={16} aria-hidden /> Workbench</h2>
              <button type="button" aria-label="Close Workbench" onClick={closeWorkbench}>×</button>
            </div>
            <div className="ask-workbench-tabs" role="tablist" aria-label="Workbench views"
              onKeyDown={(event) => {
                const index = workbenchTabs.indexOf(workbenchTab);
                const next = event.key === "ArrowRight" ? workbenchTabs[(index + 1) % workbenchTabs.length]
                  : event.key === "ArrowLeft" ? workbenchTabs[(index + workbenchTabs.length - 1) % workbenchTabs.length]
                  : event.key === "Home" ? workbenchTabs[0] : event.key === "End" ? workbenchTabs[workbenchTabs.length - 1] : null;
                if (next) {
                  event.preventDefault();
                  chooseWorkbench(next);
                  document.getElementById("workbench-tab-" + next)?.focus();
                }
              }}>
              {workbenchTabs.map((tab) => <button type="button" key={tab} id={"workbench-tab-" + tab}
                role="tab" aria-selected={workbenchTab === tab} aria-controls={"workbench-view-" + tab}
                tabIndex={workbenchTab === tab ? 0 : -1} onClick={() => chooseWorkbench(tab)}>{tab}</button>)}
            </div>
            <div className="ask-workbench-view" role="tabpanel" id="workbench-view-Plan" aria-labelledby="workbench-tab-Plan" hidden={workbenchTab !== "Plan"}>
              <WorkbenchPlan events={evidence} preparing={runVisible && ask.busy} />
            </div>
            <div className="ask-workbench-view" role="tabpanel" id="workbench-view-Versions"
              aria-labelledby="workbench-tab-Versions" hidden={workbenchTab !== "Versions"}>
              {showReviewNotice && <div ref={reviewNoticeRef} className="ask-hosted-status" role="status">
                {reviewNotice}
                <Button variant="ghost" size="sm" onClick={() => {
                  setChatError(null);
                  document.getElementById("workbench-tab-Versions")?.focus();
                }}>Dismiss</Button>
              </div>}
              <WorkbenchVersions key={JSON.stringify([versionsKey, activeChat?.created_at,activeChat?.archived,pinnedWorkspace,grantedWorkspace,noProject,owner?.ownerAccount])} versionsCache={versionCache.current} conversationKey={versionsKey}
                selectedDocument={workbenchTab === "Versions" ? askRoute?.document : undefined}
                replies={savedReplies} chatId={activeChat?.temporary || activeChat?.archived ? undefined : activeChat?.id} revisionBlock={revisionBlock}
                focusRequest={documentFocus} onFocused={() => setDocumentFocus(undefined)} disabled={ask.busy || chatPending}
                onRevise={canReviseReply ? (turn) => {
                  const reply = savedReplies.get(turn);
                  if (!reply || inputRef.current?.value) return;
                  const number = Array.from(savedReplies.keys()).indexOf(turn) + 1;
                  handleInputChange("Revise your reply " + number + " in this chat (“" +
                    reply.text.trim().split("\n")[0].slice(0, 90) +
                    "”). Return the complete revised document. Changes: ");
                  if (compact) closeWorkbench();
                  requestAnimationFrame(() => inputRef.current?.focus());
                } : undefined}
                onSelectDocument={(id) => chooseWorkbench("Versions", id)} />
            </div>
            {!hosted && <div className="ask-workbench-view" role="tabpanel" id="workbench-view-Outputs"
              aria-labelledby="workbench-tab-Outputs" hidden={workbenchTab !== "Outputs"}>
              {visible && rightOpen && !teamPicker && workbenchTab === "Outputs" && (
                <WorkbenchOutputs key={JSON.stringify([activeChatId, pinnedWorkspace, grantedWorkspace, activeChat?.recorded_turn_ids.length, outputTarget?.chat === activeChatId ? outputTarget : null])}
                  onProject={!chatPending && !ask.busy && !needsSavedWorkspace && (!pinnedWorkspace || !pinnedReady) ? () => {
                    closeWorkbench();
                    if (pinnedWorkspace) openProject(pinnedWorkspace, true);
                    else {
                      setProjectPicker(true);
                      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".ask-project-picker button:enabled")?.focus());
                    }
                  } : undefined}
                  previousId={outputChoice.current?.scope === outputScope ? outputChoice.current.id : undefined}
                  onSelectFile={id => { outputChoice.current = { scope: outputScope, id }; }}
                  onReset={() => { outputChoice.current = null; setOutputTarget(undefined); }}
                  target={outputTarget?.chat === activeChatId ? outputTarget : undefined}
                  needsProject={!pinnedWorkspace && activeChat?.execution.some(e => e.kind === "tool" &&
                    ["write_file", "create_word_report", "create_excel_workbook", "create_pdf_document"].includes(e.tool) &&
                    ["committed_verified", "target_verified"].includes(e.outcome))}
                  chatId={activeChat && !activeChat.archived && !activeChat.temporary ? activeChat.id : null}
                  onDecision={() => { void refreshChats().catch(() =>
                    setChatError("Your decision was saved. Reopen this conversation to refresh its status.")); }} />
              )}
            </div>}
            <div className="ask-workbench-view" role="tabpanel" id="workbench-view-Files" aria-labelledby="workbench-tab-Files" hidden={workbenchTab !== "Files"}>
              {grantedWorkspace && rightOpen && workbenchTab === "Files"
                ? <Files key={grantedWorkspace} workspaceRoot={grantedWorkspace} />
                : <p className="ask-sidepanel-empty">{hosted ? "No authorized project files are available in this conversation."
                  : "Choose and authorize a project in this chat to browse its files."}</p>}
            </div>
            <div className="ask-workbench-view" role="tabpanel" id="workbench-view-Terminal" aria-labelledby="workbench-tab-Terminal" hidden={workbenchTab !== "Terminal"}>
              {inspectTurn && evidence.some((event) => event.kind === "tool" && event.tool === "run_command")
                ? <><div className="ask-workbench-header"><strong>Recorded command output</strong>
                    <Button size="sm" variant="ghost" onClick={() => setInspectTurn(null)}>Open terminal</Button></div>
                    {evidence.filter((event) => event.kind === "tool" && event.tool === "run_command").map((event, index) => {
                      const output = readReceipt(event);
                      return <article className="ask-artifact" key={index}>
                        <strong>{event.summary}</strong>
                        {typeof output.exit_code === "number" && <span>Exit code {output.exit_code}</span>}
                        {typeof output.cwd === "string" && <span className="ask-wrap-path">{output.cwd}</span>}
                        <pre className="ask-artifact-details ask-terminal-output">{[output.stdout, output.stderr, output.error].filter((part) => typeof part === "string").join("\n") || event.summary}</pre>
                      </article>;
                    })}</>
                : null}
              {terminalRoots.map((root) => <div className="ask-workbench-terminal" key={root}
                hidden={root !== terminalWorkspace || (!!inspectTurn && evidence.some((event) => event.kind === "tool" && event.tool === "run_command"))}>
                <Terminal workspaceRoot={root} />
              </div>)}
              {!terminalWorkspace && !inspectTurn && <p className="ask-sidepanel-empty">{hosted ? "No command output is recorded for this conversation." : grantedWorkspace
                ? "This project is outside the terminal’s authorized roots."
                : "Choose and authorize a project in this chat to use the terminal."}</p>}
            </div>
            <div className="ask-workbench-view" role="tabpanel" id="workbench-view-Changes" aria-labelledby="workbench-tab-Changes" hidden={workbenchTab !== "Changes"}>
              {approvalPreview && (/^git_(fetch|pull|push)$/.test(approvalPreview.tool)
                ? <section className="ask-artifact" aria-label="Git review">
                    <strong>Review Git {approvalPreview.tool.slice(4)}</strong>
                    <pre className="ask-git-review">{approvalPreview.summary}</pre>
                  </section>
                : <ProposedAction event={approvalPreview} />)}
              {approvalPreview?.tool === "visual_inspection" && activeChat && approvalPreview.turn_id
                && <VisualScreenshot key={String(requestId)} chatId={activeChat.id} turnId={approvalPreview.turn_id} stage="before"
                  onDisplay={() => { if (typeof requestId === "string") setVisualPreviewId(requestId); }} />}
              {typeof requestId === "string" && pendingApproval?.outcome === "awaiting_review" && approvalPreview
                && approvalPreview.turn_id === pendingApproval.turn_id && readReceipt(approvalPreview).review_id === requestId
                && <div className="ask-confirm-action">
                  <Button type="button" size="sm" variant="primary" onClick={() => void openConfirmation()}
                    disabled={openingApproval === requestId || (pendingApproval.tool === "visual_inspection" && visualPreviewId !== requestId)}>
                    {openingApproval === requestId ? "Opening…" : "Open Windows confirmation"}
                  </Button>
                  {approvalError && <p className="ask-error-banner" role="alert">{approvalError}</p>}
                </div>}
              {!approvalPreview && !evidence.some((event) => event.tool === "git_diff" || hasWritePreview(event))
                && <p className="ask-sidepanel-empty">No changes recorded for this conversation.</p>}
              {evidence.filter((event) => event.kind === "tool" && event.tool === "git_diff").map((event, index) => (
                <Receipt event={event} key={index} />
              ))}
              {!approvalPreview && evidence.filter(hasWritePreview).map((event, index) => <ProposedAction event={event} key={index} />)}
            </div>
            <div className="ask-workbench-view" role="tabpanel" id="workbench-view-Activity" aria-labelledby="workbench-tab-Activity" hidden={workbenchTab !== "Activity"}>
            {inspectedWorkflow && activeChat && <WorkflowDetails chat={activeChat} run={inspectedWorkflow}
              running={ask.activeTurnId === inspectedWorkflow.turn_id} events={evidence}
              deciding={chatPending || ask.busy} onAccept={acceptWorkflowArtifact}
              onReviewOutput={hosted || activeChat.archived || activeChat.temporary ? undefined : reviewReport} downloadNote={savedWorkflow && savedWorkflow.chat === activeChat.id && savedWorkflow.turn === inspectTurn ? savedWorkflow.note : undefined} onSaveWord={saveWordCopy} onCompareVisual={compareVisual} onRetryVisualTest={retryVisualTest} />}
            <div className="ask-right-head">Run timeline</div>
            {inspectTurn && <Button variant="secondary" size="sm" onClick={() => setInspectTurn(null)}>All conversation activity</Button>}
            {runVisible && ask.activeTurnId && (!inspectTurn || inspectTurn === ask.activeTurnId) &&
              <div className="ask-right-activity">
                <div className="ask-right-activity-title">Live notifications</div>
                <div className="ask-right-activity-list">
                  {liveRows(ask.activity.filter(a=>"report" in a),ask.activeTurnId).map(row =>
                    <div className="ask-activity-event" key={row.index}>
                      <span className="ask-activity-tool">{row.title}</span>
                      <span className="ask-activity-summary">{row.conflict?"Review · ":""}{row.state}</span>
                    </div>)}
                </div>
              </div>}
            {timeline.length > 0 && <ol className="ask-run-timeline">
              {timeline.map(({ event, step }, index) => <li key={event.turn_id + ":" + event.timestamp + ":" + index}>
                <details>
                  <summary>
                    <span className="ask-run-indicator" data-tone={step.tone} aria-hidden="true" />
                    <span><strong>{step.title}</strong>{step.detail && <small>{step.detail}</small>}</span>
                    <ChevronRightIcon width={12} height={12} aria-hidden />
                  </summary>
                  <Receipt event={event} />
                </details>
</li>)}
            </ol>}
            {otherReceipts.length > 0 && <details className="ask-run-extra">
              <summary>{timeline.length ? "Other receipts" : "Recorded receipts"} ({otherReceipts.length})</summary>
              <div className="ask-right-artifacts">{otherReceipts.map((event, index) => <Receipt key={index} event={event} />)}</div>
            </details>}
            {evidence.length === 0 && <p className="ask-sidepanel-empty">No recorded activity for this conversation.</p>}
            </div>
          </aside>
      </div>
    </div>
  );
}

