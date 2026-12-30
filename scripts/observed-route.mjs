// Provider assertions are evidence to reconcile, never a permission grant.
function details(event) {
  try { return JSON.parse(event.details) ?? {}; } catch { return {}; }
}

export function observedRoute(events, gateway, requested, {artifact = false, artifactTool = "create_excel_workbook"} = {}) {
  const rounds=events.filter(e=>e.kind==="model_turn" && e.tool==="model_round").map(details);
  const label=s=>typeof s==="string" && /^[a-zA-Z0-9 ._:/-]{1,128}$/.test(s) && s.trim() ? s : null;
  const models=[...new Set(rounds.map(r=>label(r.reported_model)))];
  const providers=[...new Set(rounds.map(r=>label(r.provider)))];
  const identity=!rounds.length || models.includes(null) ? "unknown" :
    models.length===1 && models[0]===requested ? "exact" : "unreconciled";
  const provider=providers.length===1 ? providers[0] : null;
  const needsProvider=["omniroute","openrouter-direct","opencode-go"].includes(gateway);
  const counts=rounds.length>0 && rounds.every(r=>Number.isSafeInteger(r.returned_tool_calls)
    && r.returned_tool_calls>=0);
  const calls=counts ? rounds.reduce((sum,r)=>sum+r.returned_tool_calls,0) : null;
  let pending = 0;
  let active = null;
  const ids = new Set();
  let answered = false;
  const ordered = events.every(event => {
    if (event.kind === "tool_start") {
      const id = details(event).call_id;
      if (answered || pending <= 0 || active !== null || event.outcome !== "started"
          || !event.tool || typeof id !== "string" || !id.trim() || ids.has(id)) return false;
      ids.add(id);
      active = event.tool;
      pending--;
    } else if (event.kind === "tool" || event.kind === "plan") {
      if (active === null || event.tool !== active) return false;
      active = null;
    } else if (event.kind === "model_turn" && event.tool === "model_round") {
      if (pending !== 0 || active !== null || answered) return false;
      const round = details(event);
      if (round.http_status != null && round.http_status !== 200) return false;
      pending = round.returned_tool_calls;
      if (event.outcome === "tools_returned") return pending > 0 && round.finish_reason === "tool_calls";
      answered = event.outcome === "answered" && pending === 0 && round.finish_reason === "stop";
      return answered;
    }
    return true;
  });
  // Office saves end at the verified write. Requiring another model round here
  // would reward a fabricated answer and reject the native completion.
  const write=events.at(-2), final=events.at(-1);
  const terminal=artifact ? !answered && write?.kind==="tool" &&
    ["create_excel_workbook","create_word_report"].includes(artifactTool) && write.tool===artifactTool
    && write.outcome==="committed_verified" && final.kind==="workflow" && final.tool==="final_answer"
    && final.outcome==="complete" && !!final.turn_id && events.every(e=>e.turn_id===final.turn_id
      && e.gateway===gateway && e.model===requested && (e.tool!=="final_answer" || e===final))
    : answered;
  const complete=identity==="exact" && providers.length===1 && (!needsProvider || !!provider)
    && ordered && terminal && counts && pending===0 && active===null;
  return {identity,reported_models:models,reported_provider:provider,reported_calls:calls,complete};
}
