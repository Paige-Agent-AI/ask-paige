import { Button } from "../components/Button";
import { isCurrentConversationResult, projectActivity, stillCurrent } from "./conversationActivity";
import type { Scope, Activity, Intent, ResultIntent } from "./conversationActivity";
import "./ConversationActivity.css";

type Props = {
  title: string;
  expected: Scope;
  snapshot?: Activity;
  // Resolve the current live assignment in the trusted native projection.
  // Never look up historical status by attempt or fall back to the foreground chat.
  latest: (scope: Scope) => Activity | undefined;
  onReviewRequest: (intent: Intent) => void;
  onStale: (scope: Scope) => void;
};

type ListResultProps = Pick<Props, "title" | "latest" | "onStale"> & {
  result: ResultIntent;
  onOpenResult: (result: ResultIntent) => void;
};

// A sibling of the chat navigation button. Opening never changes Work state.
export function ConversationListResult(p: ListResultProps) {
  return <Button type="button" variant="ghost" size="sm" aria-label={"Open result — " + p.title}
    onClick={() => {
      if (isCurrentConversationResult(p.result, p.latest(p.result.key))) p.onOpenResult(p.result);
      else p.onStale(p.result.key);
    }}>Open result</Button>;
}

// Mount outside the chat navigation button. Requests open the existing review,
// evidence, stop or recovery surface. No tool, grant, approval or retry here.
export function ConversationActivity(p: Props) {
  const view = projectActivity(p.expected, p.snapshot);
  const request = (i: Intent) => {
    if (stillCurrent(i, p.latest(i.key))) p.onReviewRequest(i);
    else p.onStale(i.key);
  };
  const action = (i: Intent | undefined, label: string) => i &&
    <Button type="button" variant="ghost" size="sm"
      aria-label={label + " — " + p.title} onClick={() => request(i)}>{label}</Button>;
  return <div className="ask-conversation-activity" role="group" aria-label={p.title}>
    <span role="status" aria-atomic="true">
      <span className="ask-activity-owner">{p.title}. </span>
      {view?.label ?? "Checking status"}
    </span>
    {view && <>
      {action(view.review,"Review request")}
      {action(view.recover,"Review saved work")}
      {action(view.stop, view.phase === "queued" ? "Withdraw" : "Cancel")}
      {view.visible.length > 0 && action(view.visible[view.visible.length - 1],
        "View evidence (" + view.visible.length + ")")}
      {view.incomplete && <span>Some details are unavailable.</span>}
    </>}
  </div>;
}
