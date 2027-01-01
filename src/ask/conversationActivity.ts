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
}>;
type Action = "review" | "cancel" | "inspect" | "recover";
export type Intent = Readonly<{key: Scope; revision: number; action: Action; id: string}>;
const valid = (value: unknown): value is string =>
  typeof value === "string" && value.trim() === value && value.length > 0;
const same = (a: Scope, b: Scope) =>
  fields.every(field => valid(a?.[field]) && a[field] === b?.[field]);
const settled = new Set<Phase>(["cancelled", "complete", "failed"]);

export function projectActivity(expected: Scope, snapshot: Activity | undefined) {
  if (!snapshot || !same(expected, snapshot.key) ||
      !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
      !Object.prototype.hasOwnProperty.call(labels, snapshot.phase)) return null;
  const {revision, phase, receipts, ticket, cancel, checkpoint} = snapshot;
  const key = Object.freeze(Object.fromEntries(fields.map(k => [k, expected[k]]))) as Scope;
  const intent = (action: Action, link?: Link): Intent | undefined =>
    link && valid(link.id) && same(key, link.key)
      ? Object.freeze({key, revision, action, id: link.id}) : undefined;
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

// Only this chat can hold its own turn. An empty entry means the authorized
// snapshot explicitly identifies an idle chat. Unknown state is not idle.
export function composerState(chat: string, current: Activity | null | undefined) {
  const idle = current === null || (!!current && current.key.chat_id === chat &&
    !!projectActivity(current.key,current) && settled.has(current.phase));
  return {draftBlockedByActivity:false, switchBlockedByActivity:false,
    needsTurnResolution:!valid(chat) || !idle};
}

// Recheck against the latest authorized snapshot at activation. The receiving
// native handler must revalidate atomically even after this predicate succeeds.
export function stillCurrent(i: Intent, now: Activity | undefined): boolean {
  const row = projectActivity(i.key, now);
  if (!row) return false;
  return [row.review, row.recover, row.stop, ...row.visible].some(
    x => x && x.action === i.action && x.id === i.id && x.revision === i.revision);
}

