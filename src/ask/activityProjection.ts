import type { AskReceipt, ToolResultEvent } from "../types/ask";
import type { ExecutionEvent } from "../types/chats";

type Start = Pick<ToolResultEvent, "turn_id" | "tool" | "call_id">;
export type Report = Start & { summary: string; ok: boolean; timestamp: number; stage: "start" | "result"; pair?: number; conflict?: boolean };
export type Notice = {report: Report} | {receipt: AskReceipt; update?: string};
export type ActivityRow = { update?: string; index: number; title: string; state: string; attention: boolean; conflict?: boolean };

const id = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.trim() === v && v.length <= 512;

// One listener lifetime. Forget transient comparisons at settlement or unmount.
// Equality is limited to a single observed start and the complete native result
// envelope. Missing IDs, new starts and ambiguous reports survive unchanged.
export function notificationWindow() {
  const open = new Map<string, {pair: number; seen: ToolResultEvent[]; ambiguous: boolean}>();
  let counter = 0;
  function key(p: Start) {
    return [p.turn_id, p.call_id, p.tool].every(id) ? JSON.stringify([p.turn_id, p.call_id, p.tool]) : null;
  }
  return {
    clear() { open.clear(); },
    start(p: Start): Report {
      const k = key(p);
      const pair = ++counter;
      if (k) {
        const old = open.get(k);
        open.set(k, {pair, seen: [], ambiguous: !!old});
      }
      return {stage:"start", turn_id:p.turn_id, tool:p.tool, call_id:p.call_id, pair,
        timestamp:Date.now(), summary:"Started", ok:false};
    },
    result(p: ToolResultEvent): Report | undefined {
      const k = key(p);
      const entry = k ? open.get(k) : undefined;
      const keys = Object.keys(p);
      const strict = typeof p.ok === "boolean" && typeof p.summary === "string" && typeof p.output === "string"
        && keys.filter(key => key !== "attempt").length === 6
        && keys.every(key => ["turn_id","tool","call_id","ok","summary","output"].includes(key)
          || (key === "attempt" && typeof (p as unknown as {attempt?: unknown}).attempt === "string"
            && (p as unknown as {attempt?: string}).attempt!.length > 0));
      const pair = entry?.pair;
      if (entry && !strict) entry.ambiguous = true;
      const matched = entry && !entry.ambiguous && strict;
      if (matched && entry.seen.some(e => e.ok === p.ok && e.summary === p.summary && e.output === p.output)) return;
      const conflict = matched && entry.seen.length > 0;
      if (matched) entry.seen.push({...p});
      return {stage:"result", turn_id:p.turn_id, tool:p.tool, call_id:p.call_id, pair:matched ? pair : undefined,
        timestamp:Date.now(), summary:typeof p.summary === "string" ? p.summary : "", ok:p.ok === true, conflict};
    },
  };
}

const actions = new Map(Object.entries({
  terminal_run:"Terminal command", terminal_status:"Command status",
  discover_projects:"Project search", attach_project:"Project connection",
  list_files:"File list", read_file:"Read file", search_files:"File search",
  capabilities_status:"Access check", read_acceptance_register:"Register lookup",
  git_status:"Git status", git_log:"Git history", git_worktrees:"Git worktrees",
  git_branches:"Git branches", git_commit:"Git commit", git_push:"Git push", git_pull:"Git pull", git_fetch:"Git fetch",
  run_command:"Project command", write_file:"File edit", replace_in_file:"File edit",
  read_official_source:"Reference", read_public_url:"Web page", web_search:"Web search", search_public_web:"Web search",
  submit_workbench_plan:"Workbench plan", create_excel_workbook:"Excel workbook",
  create_word_report:"Word report", create_pdf_document:"PDF document", skills_search:"Skill search",
  task_paused:"Work", turn_ended:"Work", final_answer:"Final check", visual_proposal:"Visual change",
}));
const states = new Map(Object.entries({
  awaiting_confirmation:"Approval requested", awaiting_review:"Approval requested", dispatch_pending:"Pending",
  dispatch_attempted:"Request sent", committed_unverified:"Needs verification", unverified:"Needs verification",
  cancelled_before_apply:"Cancelled before change", paused:"Paused", interrupted:"Interrupted", not_started:"Not started",
  cancelled:"Cancelled", blocked:"Blocked", declined:"Declined", error:"Failed", failed:"Failed",
  test_failed:"Test failed", test_unverified:"Test unverified", answered_at_limit:"Limit reached", proposed:"Proposed",
  started:"Requested", requested:"Requested", queued:"Queued"
}));
const neutral = new Set(["Requested","Request sent","Result received","Read complete","Plan saved","Saved and checked",
  "Target verified","Approval requested","Confirmation received","Apply requested","Proposed","Pending","Queued","Exit code 0"]);
function row(index:number, tool:string, state:string): ActivityRow {
  return {index,title:actions.get(tool) ?? "Tool activity",state,attention:!neutral.has(state)};
}

function contradicts(data:Record<string, unknown>, outcome:string) {
  return !data || typeof data !== "object" || Array.isArray(data) || data.error != null ||
    (data.success !== undefined && data.success !== true) || (data.ok !== undefined && data.ok !== true) ||
    (data.cancelled !== undefined && data.cancelled !== false) || (data.killed !== undefined && data.killed !== false) ||
    (data.outcome !== undefined && data.outcome !== outcome) ||
    (data.status !== undefined && data.status !== outcome && data.status !== "ok");
}

// Native interruption receipts may precede a final reply by an entire restart.
// Never infer a pause, cancellation or recovery from generated prose.
function interrupted(e:ExecutionEvent) {
  return e.kind === "model_turn" && (
    (e.tool === "task_paused" && e.outcome === "paused") ||
    (e.tool === "turn_ended" && (e.outcome === "cancelled" || e.outcome === "failed")));
}

export function interruptedWithoutReply(events:readonly ExecutionEvent[], replies:ReadonlySet<string>,
  turn:string, liveTurn?:string|null) {
  return id(turn) && turn !== liveTurn && !replies.has(turn) &&
    events.some(e => e.turn_id === turn && interrupted(e));
}

const specialistStages = new Map(Object.entries({
  requested: "Prepared", dispatching: "Send started", assigned: "Assigned",
  replied: "Reply received", completed: "Result returned", unavailable: "Unavailable",
  unverified: "Delivery unverified", not_sent: "Not sent", failed: "Failed",
  awaiting_review: "Review requested", awaiting_confirmation: "Confirmation requested",
  review_closed: "Review closed", confirmed: "Confirmation received",
  declined: "Declined", cancelled: "Cancelled",
}));

export function specialistStage(e: ExecutionEvent) {
  return specialistStages.get(e.outcome) ?? "Status unconfirmed";
}

function fromReceipt(e:ExecutionEvent, index:number): ActivityRow | undefined {
  if (e.kind === "model_turn") {
    if (interrupted(e)) return row(index,e.tool,states.get(e.outcome)!);
    if (e.tool === "model_recovery" && e.outcome === "retrying")
      return {index,title:"Reply",state:"Retry requested",attention:false};
    return;
  }
  if (e.kind === "workflow" && e.tool === "final_answer" && ["complete","answered"].includes(e.outcome)) return;
  if (!["tool_start","tool","plan","approval","handoff","recovery"].includes(e.kind) &&
      !(e.kind === "workflow" && ["task_paused","turn_ended","final_answer","visual_proposal"].includes(e.tool))) return;
  let state = states.get(e.outcome) ?? "Unconfirmed";
  const result = e.kind === "tool" || e.kind === "plan";
  if (e.kind === "approval") {
    if (e.outcome === "confirmed") state = "Confirmation received";
    if (e.outcome === "applying") state = "Apply requested";
  }
  if (result && e.outcome === "ok") {
    state = "Result received";
    if (e.kind === "plan" && e.tool === "submit_workbench_plan") state = "Plan saved";
    if (e.tool === "read_file" || e.tool === "run_command") {
      let data;
      try { data = JSON.parse(e.details); } catch { /* incomplete evidence */ }
      if (e.tool === "read_file") {
        state = data?.complete === false || data?.truncated === true ? "Partial read" : "Result received";
      } else {
        state = data?.cancelled === true ? "Cancelled" : data?.timed_out === true ? "Timed out"
          : data?.timed_out !== false || !Number.isSafeInteger(data?.exit_code) || contradicts(data,e.outcome)
            || data.killed !== false || data.cancelled !== false || data.output_complete !== true
            || data.output_redacted !== false || data.truncated === true || data.redacted === true
            || data.complete === false || data.exit_code < 0
            ? "Exit unconfirmed" : "Exit code " + data.exit_code;
      }
    }
  }
  if (e.kind === "tool" && ["committed_verified","target_verified"].includes(e.outcome)
      && ["write_file","create_excel_workbook","create_word_report","create_pdf_document"].includes(e.tool)) {
    try {
      const data = JSON.parse(e.details);
      if (data?.readback_verified === true && typeof data.path === "string" && data.path.trim()
          && typeof data.after_sha256 === "string" && /^[a-f0-9]{64}$/i.test(data.after_sha256)
          && !contradicts(data,e.outcome))
        state = e.outcome === "target_verified" ? "Target verified" : "Saved and checked";
    } catch { /* A status without the matching receipt cannot verify a save. */ }
  }
  const record = row(index,e.tool,state);
  if (e.kind === "handoff") {
    record.title = "Specialist handoff";
    record.state = specialistStage(e);
    record.attention = !["requested","assigned","dispatching","completed","replied"].includes(e.outcome);
  }
  if (e.kind === "approval") record.title = "Approval";
  return record;
}

// Reproject the saved stream independently. Never join an ID-less saved result
// to an earlier notification by tool name, timestamp, identical output or order.
export function savedRows(events:readonly ExecutionEvent[], turn:string) {
  const rows:ActivityRow[]=[];
  if (id(turn)) for (const event of events) {
    if (event.turn_id !== turn) continue;
    const item=fromReceipt(event,rows.length);
    if (item) rows.push(item);
  }
  return rows;
}
export function liveRows(events:readonly Notice[], turn:string) {
  const rows:ActivityRow[]=[];
  const last = new Map<number,ActivityRow>();
  if (id(turn)) for (const event of events) {
    if ("receipt" in event) {
      if(event.receipt.turn_id !== turn) continue;
      if (event.receipt.kind === "model_turn" && event.receipt.tool === "model_round"
          && event.receipt.outcome === "tools_returned" && event.update?.trim()) {
        rows.push({index:rows.length,title:"PAIGE",state:"Progress update",attention:false,update:event.update});
      }
      const item=fromReceipt(event.receipt,rows.length);
      if(item) rows.push(item);
      continue;
    }
    const p=event.report;
    if(p.turn_id!==turn) continue;
    const prev=p.pair===undefined?undefined:last.get(p.pair);
    const item=row(rows.length,p.tool,p.stage==="start"?"Requested":p.ok?"Result received":"Not confirmed");
    if(prev && prev.state==="Requested" && prev===rows[rows.length-1]){
      rows.pop();
      item.index=prev.index;
    }
    if(p.conflict){
      item.conflict=true;
      if(prev) prev.conflict=true;
    }
    if(p.pair!==undefined) last.set(p.pair,item);
    rows.push(item);
  }
  return rows;
}

export function legacyRows(events: readonly {tool:string;ok:boolean}[]) {
  return events.map((e,i)=>row(i,e.tool,e.ok===true?"Reported result":"Not confirmed"));
}
