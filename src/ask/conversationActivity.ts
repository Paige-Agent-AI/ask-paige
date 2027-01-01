// ANT-195. UI selector over already authorized, native-owned snapshots only.
// No authorization, state storage, scheduling, event synthesis or IPC.
const fields = ["tenant", "actor", "chat_id", "work_id", "turn_id", "attempt",
  "workspace", "grant", "mode", "pin", "route", "model", "session"] as const;
export type Scope = Readonly<Record<typeof fields[number], string>>;
export const labels = {
  queued: "Queued for capacity", active: "Working", waiting: "Waiting for a reply",
  approval: "Review needed", stopping: "Stopping", interrupted: "Interrupted",
  recovering: "Checking saved work", paused: "Paused", cancelled: "Cancelled",
  complete: "Finished", failed: "Couldn’t finish",
} as const;
type Phase = keyof typeof labels;
type Link = Readonly<{ key: Scope; id: string }>;
export type Activity = Readonly<{
  key: Scope; revision: number; phase: Phase; receipts: readonly Link[];
  ticket?: Link; cancel?: Link; checkpoint?: Link;
  // Native-owned live dispatch and verified, openable output projections.
  executing?: Link & { kind: "model" | "tool" };
  verifiedResult?: Link & { sha256: string };
}>;
type Action = "review" | "cancel" | "inspect" | "recover";
export type Intent = Readonly<{key: Scope; revision: number; phase: Phase; action: Action; id: string}>;
export type ResultIntent = Readonly<{ key: Scope; revision: number; id: string; sha256: string }>;
const valid = (value: unknown): value is string =>
  typeof value === "string" && value.trim() === value && value.length > 0;
const same = (a: Scope, b: Scope) =>
  fields.every(field => valid(a?.[field]) && a[field] === b?.[field]);
const settled = new Set<Phase>(["cancelled", "complete", "failed"]);
const receiptFor = (key: Scope, link?: Link): link is Link =>
  !!link && valid(link.id) && same(key, link.key);
const copyKey = (key: Scope) =>
  Object.freeze(Object.fromEntries(fields.map(field => [field, key[field]]))) as Scope;

export function projectActivity(expected: Scope, snapshot: Activity | undefined) {
  if (!snapshot || !same(expected, snapshot.key) ||
      typeof snapshot.phase !== "string" || !Array.isArray(snapshot.receipts) ||
      !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
      !Object.prototype.hasOwnProperty.call(labels, snapshot.phase)) return null;
  const {revision, phase, receipts, ticket, cancel, checkpoint} = snapshot;
  const key = copyKey(expected);
  const intent = (action: Action, link?: Link): Intent | undefined =>
    receiptFor(key, link)
      ? Object.freeze({key, revision, phase, action, id: link.id}) : undefined;
  const ids = new Set<string>();
  const visible = receipts.flatMap(link => {
    const next = intent("inspect", link);
    if (!next || ids.has(next.id)) return [];
    ids.add(next.id);
    return [next];
  });
  const review = phase === "approval" ? intent("review", ticket) : undefined;
  const recover = phase === "interrupted" || phase === "paused"
    ? intent("recover", checkpoint) : undefined;
  const stop = ["active","waiting","approval","queued"].includes(phase)
    ? intent("cancel", cancel) : undefined;
  return {
    label: phase === "approval" && !review ? "Checking approval" : labels[phase],
    phase, visible, review, recover, stop,
    incomplete: visible.length !== receipts.length || (phase === "approval" && !review),
  };
}

export function projectConversationListActivity(expected: Scope, snapshot: Activity | undefined) {
  const view = projectActivity(expected, snapshot);
  if (!snapshot || !view) return null;
  const {phase, revision, executing, verifiedResult} = snapshot;
  if (phase === "approval" && view.review) return {label: "Needs approval"} as const;
  if (phase === "active" && receiptFor(expected, executing) &&
      (executing.kind === "model" || executing.kind === "tool")) return {label: "Working"} as const;
  if (phase === "complete" && receiptFor(expected, verifiedResult) &&
      typeof verifiedResult.sha256 === "string" && /^[a-f0-9]{64}$/i.test(verifiedResult.sha256)) {
    const result: ResultIntent = Object.freeze({
      key: copyKey(expected), revision, id: verifiedResult.id, sha256: verifiedResult.sha256,
    });
    return {label: "Result ready", result} as const;
  }
  return null;
}

export function isCurrentConversationResult(intent: ResultIntent, snapshot: Activity | undefined): boolean {
  const view = projectConversationListActivity(intent.key, snapshot);
  return view?.label === "Result ready" && view.result.revision === intent.revision &&
    view.result.id === intent.id && view.result.sha256 === intent.sha256;
}

// Only this chat can hold its own turn. An empty entry means the authorized
// snapshot explicitly identifies an idle chat. Unknown state is not idle.
type ComposerState = {draftBlockedByActivity:false; switchBlockedByActivity:false; needsTurnResolution:boolean};
type ChatIdentity = Pick<Scope, "actor" | "tenant" | "chat_id">;
export function composerState(expected: ChatIdentity, current: null): ComposerState;
export function composerState(expected: Scope, current: Activity | null | undefined): ComposerState;
export function composerState(expected: ChatIdentity, current: Activity | null | undefined): ComposerState {
  const selected = current && projectActivity(expected as Scope, current);
  const idle = current === null || (!!selected && settled.has(selected.phase));
  return {draftBlockedByActivity:false, switchBlockedByActivity:false,
    needsTurnResolution:!valid(expected?.actor) || !valid(expected?.tenant) || !valid(expected?.chat_id) || !idle};
}

// Recheck against the latest authorized snapshot at activation. The receiving
// native handler must revalidate atomically even after this predicate succeeds.
export function stillCurrent(i: Intent, now: Activity | undefined): boolean {
  if (!i) return false;
  const row = projectActivity(i.key, now);
  if (!row || row.phase !== i.phase) return false;
  return [row.review, row.recover, row.stop, ...row.visible].some(
    x => x && x.action === i.action && x.id === i.id && x.revision === i.revision);
}
