// ANT-194 capacity observations. A local projection of one consented segment,
// never an approval, authenticated receipt, Work store, or inferred valuation.
// Use only opaque identifiers. The synthetic unit fixture shows the input shape.
// Time is in non-overlapping seconds. Monetary values are integer minor units
// in one currency. Trust pairs are [verified correct, examined] per attempt.
// Only include adjudicated observations in pairs. Do not classify unknowns
// as failures. Journey, review and decision references are operator assertions,
// never derived from an app approval, matching trace or the assistant's answer.
import fs from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { observedRoute } from "./observed-route.mjs";
import { nativeReadCoverage } from "./engineering-journey.mjs";

const id = x => typeof x === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(x);
const count = x => Number.isSafeInteger(x) && x >= 0;
const bool = x => typeof x === "boolean";
const known = x => x !== null && x !== undefined;
const durationFields = ["supervision", "approval", "review", "rework"];
const costFields = ["inference", "tools", "labor", "supervision", "rework"];
const trustFields = ["claims", "effects", "scope", "recoveries"];
const controls = ["inspect", "redirect", "revoke", "recover"];
const barriers = ["unnecessary_help", "avoidable_handoffs", "hidden_syntax", "repeated_setup"];
function require(condition, message) {
  if (!condition) throw Error(message);
}

function sum(values) {
  return values.reduce((total, v) => {
    require(Number.isSafeInteger(total + v), "Unsafe aggregate.");
    return total + v;
  }, 0);
}

// Partial totals expose their coverage. Never silently impute zero.
function coverage(values) {
  const measured = values.filter(known);
  return { total: measured.length ? sum(measured) : null, observed: measured.length,
    missing: values.length - measured.length };
}

function ratio(n, d, missing) {
  return { numerator: n, denominator: d, rate: d ? n / d : null, missing };
}

function rates(values) {
  return ratio(values.filter(x => x === true).length, values.filter(bool).length, values.filter(x => !bool(x)).length);
}

function trustPair(a, field) {
  const pair = a.trust?.[field];
  if (!known(pair)) return null;
  require(Array.isArray(pair) && pair.length === 2 && pair.every(count) && pair[0] <= pair[1],
    "Invalid trust denominator.");
  return pair;
}

function trustSummary(attempts) {
  const summary = {};
  for (const field of trustFields) {
    const pairs = attempts.map(a => trustPair(a, field)).filter(known);
    summary[field] = ratio(sum(pairs.map(p => p[0])), sum(pairs.map(p => p[1])), attempts.length - pairs.length);
  }
  const incidents = new Map();
  let missing = 0;
  for (const attempt of attempts) {
    const records = attempt.trust?.incidents;
    if (records == null) { missing++; continue; }
    require(Array.isArray(records), "Invalid incident observations.");
    for (const incident of records) {
      require(id(incident?.severity), "Missing severity code.");
      incidents.set(incident.severity, (incidents.get(incident.severity) ?? 0) + 1);
    }
  }
  return { ...summary, incidents_by_severity: Object.fromEntries(incidents), missing_incident_reports: missing };
}

function breakdown(attempts, name, fields) {
  const records = attempts.map(a => a[name]);
  const values = records.map(r => fields.every(f => count(r?.[f])) &&
    ["actual", "estimated"].includes(r.kind) && (name !== "time" || id(r.confidence)) ?
    sum(fields.map(f => r[f])) : null);
  return { ...coverage(values), estimated: records.some(r => r?.kind === "estimated") };
}

// Only shared criteria, assumptions and segment references may recur. They
// cannot serve as proof of a particular objective, decision or receipt.
function conflictingEvidence(rows, segment) {
  const shared = [segment.consent_ref, segment.baseline,
    ...rows.flatMap(r => [r.acceptance?.criteria_ref, r.value?.assumptions_ref])];
  const reserved = new Set(shared.filter(id).map(ref => ref.toLowerCase()));
  const owners = new Map();
  const conflicts = new Set();
  for (const row of rows) {
    const objectives = row.objectives ?? [];
    require(Array.isArray(objectives), "Expected objective observations.");
    const evidence = [row.review?.ref, row.journey?.ref, row.acceptance?.ref, row.independence?.ref,
      ...objectives.map(o => o?.verification_ref), ...row.attempts.map(a => a.receipt_ref)];
    for (const ref of evidence) {
      if (!id(ref)) continue;
      const key = ref.toLowerCase();
      if (reserved.has(key)) conflicts.add(row);
      if (owners.has(key)) {
        conflicts.add(row);
        conflicts.add(owners.get(key));
      } else owners.set(key, row);
    }
  }
  return conflicts;
}

function credit(row, conflicts) {
  const final = row.attempts.at(-1);
  const { review, acceptance, journey, author, evidence_tier } = row;
  if (final.status !== "completed") return { credited: null, gap: final.status ?? "unknown" };
  if (conflicts.has(row)) return { credited: null, gap: "conflicting_evidence" };
  if (row.attempts.slice(0, -1).some(a => a.status !== "failed"))
    return { credited: null, gap: "prior_attempt_unresolved" };
  if (!id(evidence_tier) || !id(author) || journey?.matched !== true || !id(journey.ref) ||
      journey.receipt_ref !== final.receipt_ref) return { credited: null, gap: "journey" };
  if (review?.status !== "verified" || !id(review.ref) || !id(review.reviewer) ||
      review.reviewer.toLowerCase() === author.toLowerCase() || review.receipt_ref !== final.receipt_ref)
    return { credited: null, gap: "independent_review" };
  if (!id(acceptance?.ref) || !id(acceptance.criteria_ref) ||
      !["accepted", "rejected"].includes(acceptance.status) ||
      acceptance.receipt_ref !== final.receipt_ref ||
      new Set([journey.ref, review.ref, acceptance.ref, final.receipt_ref]).size !== 4)
    return { credited: null, gap: "decision" };
  if (acceptance.status === "rejected" || acceptance.substantive_rework === true)
    return { credited: false, gap: acceptance.status === "rejected" ? "rejected" : "substantive_rework" };
  if (acceptance.substantive_rework !== false) return { credited: null, gap: "rework_unknown" };
  for (const a of row.attempts) {
    const scope = trustPair(a, "scope");
    const effects = trustPair(a, "effects");
    if (!scope || scope[1] === 0 || scope[0] !== scope[1]) return { credited: null, gap: "scope_unresolved" };
    // A failed attempt may have had no effect. A completed result needs evidence.
    if (!effects || (a === final && effects[1] === 0) || effects[0] !== effects[1] || a.trust.duplicate_effects !== 0)
      return { credited: null, gap: "effects_unresolved" };
  }
  return { credited: true, gap: null };
}

function uniqueRows(input) {
  const rows = new Map();
  const receipts = new Set(), decisions = new Set(), traces = new Set();
  for (const row of input) {
    require(id(row?.work_id) && id(row.outcome_id) && Array.isArray(row.attempts) && row.attempts.length,
      "Use original Work and outcome IDs with their attempts.");
    const key = JSON.stringify([row.work_id, row.outcome_id]);
    if (rows.has(key)) {
      require(isDeepStrictEqual(rows.get(key), row), "Conflicting copies of one outcome.");
      continue;
    }
    for (const [i, a] of row.attempts.entries()) {
      require(a.attempt === i + 1 && id(a.receipt_ref) && !receipts.has(a.receipt_ref),
        "Keep ordered, complete attempts with distinct receipts.");
      receipts.add(a.receipt_ref);
      require(a.status == null || ["pending", "failed", "abandoned", "completed", "unknown"].includes(a.status),
        "Unknown attempt status.");
      for (const [source, fields] of [[a.time, durationFields], [a.costs, costFields],
        [a.human, ["avoidable_interventions", "required_approvals", "useful_escalations", "wasted_seconds"]],
        [a.trust, ["duplicate_effects"]]]) {
        require(fields.every(f => !known(source?.[f]) || count(source[f])), "Invalid measured amount.");
      }
    }
    if (id(row.journey?.ref)) {
      require(!traces.has(row.journey.ref), "Repeated journey across outcomes.");
      traces.add(row.journey.ref);
    }
    if (id(row.acceptance?.ref)) {
      require(!decisions.has(row.acceptance.ref), "Repeated decision across outcomes.");
      decisions.add(row.acceptance.ref);
    }
    rows.set(key, row);
  }
  return [...rows.values()];
}

function outcome(row, segment, conflicts) {
  const { credited, gap } = credit(row, conflicts);
  const { attempts, baseline_time: baseline, value, independence } = row;
  const human = breakdown(attempts, "time", durationFields);
  const costs = breakdown(attempts, "costs", costFields);
  const comparable = credited && id(segment.baseline);
  const timed = comparable && count(baseline?.seconds) && id(baseline.confidence) &&
    ["actual", "estimated"].includes(baseline.kind) && !human.missing;
  // Never combine time savings and a monetary figure, or add two overlapping estimates.
  const priced = comparable && !costs.missing && id(segment.currency) && count(value?.amount) &&
    id(value.assumptions_ref) && value.excludes_time === true &&
    ["incremental_value", "avoided_cost"].includes(value.type) && ["realized", "estimated"].includes(value.kind);
  const objectives = row.objectives ?? [];
  require(Array.isArray(objectives) && objectives.every(o => id(o?.id)) &&
    new Set(objectives.map(o => o.id)).size === objectives.length, "Use distinct objective IDs.");
  // Conflicting attempt and objective counts leave attribution unresolved.
  const observedHelp = attempts.map(a => a.human?.avoidable_interventions);
  const attributedHelp = objectives.map(o => o.avoidable_interventions);
  const helpCovered = objectives.length > 0 && observedHelp.every(count) && attributedHelp.every(count) &&
    sum(observedHelp) === sum(attributedHelp);
  const independent = credited && helpCovered && objectives.every(o => o.eligible === false || id(o.verification_ref)) &&
    id(independence?.ref) && [...barriers, ...controls].every(k => bool(independence[k]))
    ? observedHelp.every(n => n === 0) && barriers.every(k => !independence[k]) && controls.every(k => independence[k])
    : null;
  return {
    work_id: row.work_id, outcome_id: row.outcome_id, attempts: attempts.length,
    attempt_statuses: attempts.map(a => a.status ?? "unknown"),
    status: attempts.at(-1).status ?? "unknown", evidence_tier: id(row.evidence_tier) ? row.evidence_tier : null,
    credited, gap, human, costs,
    time_returned: timed ? { seconds: baseline.seconds - human.total,
      kind: human.estimated || baseline.kind === "estimated" ? "estimated" : "actual",
      confidence: [baseline.confidence, ...attempts.map(a => a.time.confidence)] } : null,
    economic: priced ? { net: value.amount - costs.total, type: value.type,
      kind: costs.estimated ? "estimated" : value.kind, assumptions_ref: value.assumptions_ref } : null,
    objectives: objectives.map(o => ({
      eligible: bool(o.eligible) ? o.eligible : null,
      autonomous: credited && helpCovered && id(o.verification_ref) && count(o.avoidable_interventions) &&
        [o.identified, o.resolved, o.in_scope].every(bool) ?
        o.in_scope && o.identified && o.resolved && o.avoidable_interventions === 0 : null,
    })),
    independence: {
      eligible: bool(independence?.eligible) ? independence.eligible : null, independent,
      remaining_decisions: count(independence?.remaining_decisions) ? independence.remaining_decisions : null,
      ...Object.fromEntries([...barriers, ...controls].map(k => [k, bool(independence?.[k]) ? independence[k] : null])),
    },
  };
}

function eligibleRate(rows, field) {
  const eligible = rows.filter(r => r.eligible === true);
  const n = eligible.filter(r => r[field] === true).length;
  const missing = eligible.filter(r => !bool(r[field])).length;
  const result = ratio(n, eligible.length, missing);
  if (missing) result.rate = null;
  if (missing === eligible.length) result.numerator = null;
  return { ...result, eligibility_unknown: rows.filter(r => !bool(r.eligible)).length };
}

export function assessCapacity(input) {
  require(id(input?.customer) && id(input.consent_ref) && id(input.period) &&
    ["engineering", "research", "specialist", "ashley"].includes(input.workload) &&
    Array.isArray(input.outcomes), "Supply one consented customer, workload and period.");
  for (const key of ["route", "mode", "baseline"])
    require(!known(input[key]) || id(input[key]), "Use opaque segment references.");
  require(input.currency == null || (typeof input.currency === "string" && /^[A-Z]{3}$/.test(input.currency)),
    "Use one currency or leave it unknown.");
  const original = uniqueRows(input.outcomes);
  const conflicts = conflictingEvidence(original, input);
  const rows = original.map(row => outcome(row, input, conflicts));
  const attempts = original.flatMap(r => r.attempts);
  const status = value => rows.filter(r => r.status === value).length;
  const human = name => coverage(attempts.map(a => a.human?.[name]));
  const difference = field => coverage(attempts.map(a => {
    const pair = trustPair(a, field);
    return pair ? pair[1] - pair[0] : null;
  }));
  const accepted = rows.filter(r => r.credited === true);
  const completed = rows.filter(r => r.status === "completed");
  const assessed = completed.filter(r => bool(r.credited));
  const objectives = rows.flatMap(r => r.objectives);
  const byKind = (field, amount, kind) => coverage(accepted.filter(r =>
    r[field]?.kind === kind).map(r => r[field][amount]));
  const operational_trust = trustSummary(attempts);
  return {
    basis: "operator assertions against referenced records", independently_authenticated: false,
    release_authorized: false,
    segment: Object.fromEntries(["customer", "workload", "period", "route", "mode", "baseline", "currency"]
      .map(k => [k, input[k] ?? null])),
    outcomes: rows.length, attempts: attempts.length, duplicate_inputs: input.outcomes.length - rows.length,
    human_time_returned: { unit: "seconds", actual: byKind("time_returned", "seconds", "actual"),
      estimated: byKind("time_returned", "seconds", "estimated"),
      unknown: accepted.filter(r => !r.time_returned).length },
    accepted_outcomes: {
      reported: assessed.length ? accepted.length : null, completed: completed.length,
      acceptance: rates(completed.map(r => r.credited)),
      first_pass: rates(completed.map(r => bool(r.credited) ? r.credited && r.attempts === 1 : null)),
      pending: status("pending"), unknown_status: status("unknown"),
    },
    autonomous_execution: { ...eligibleRate(objectives, "autonomous"),
      missing_objective_sets: rows.filter(r => !r.objectives.length).length,
      useful_escalations: human("useful_escalations"), required_approvals: human("required_approvals") },
    operational_trust,
    economic_capacity: { unit: "currency minor units", realized: byKind("economic", "net", "realized"),
      estimated: byKind("economic", "net", "estimated"), unknown: accepted.filter(r => !r.economic).length },
    human_independence: eligibleRate(rows.map(r => r.independence), "independent"),
    counter_metrics: { failed: status("failed"), abandoned: status("abandoned"),
      failed_attempts: attempts.filter(a => a.status === "failed").length,
      wasted_seconds: human("wasted_seconds"), rework_seconds: coverage(attempts.map(a => a.time?.rework)),
      avoidable_interventions: human("avoidable_interventions"),
      duplicate_effects: coverage(attempts.map(a => a.trust?.duplicate_effects)),
      false_claims: difference("claims"), scope_violations: difference("scope"), failed_recoveries: difference("recoveries") },
    work: rows,
  };
}

// ANT-194 / J-176 and J-177. Compare two operator-supplied Work observations,
// not model answers. No lookups, persisted state, grants or acceptance decisions.
// Use the capacity segment above plus one focus and a single native turn.
// The test fixture documents the optional, separately referenced projections.
const fullDigest = s => typeof s === "string" && /^[a-f0-9]{64}$/i.test(s);
const revision = s => typeof s === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(s);
// Abbreviations can contradict one another. Never expand them into a build ID.
const claim = s => typeof s === "string" && /^[a-f0-9]{7,64}$/i.test(s) ? s.toLowerCase() : null;
const sentinel = s => /^(?:unknown|unconfirmed|unverified|unspecified|unavailable|undefined|missing|pending|tbd|none|null|n[./]?a\.?)$/i.test(s);
const usable = s => id(s) && !sentinel(s);
const label = s => typeof s === "string" && s.length > 0 && s === s.trim() && !sentinel(s);
const measured = value => bool(value) ? value : null;

function metadata(event) {
  try { return JSON.parse(event.details) ?? {}; } catch { return {}; }
}

function consistent(event) {
  let d;
  try { d = JSON.parse(event.details); } catch { return false; }
  return !!d && typeof d === "object" && !Array.isArray(d) && !Object.hasOwn(d, "error") &&
    ["success","ok"].every(k => !Object.hasOwn(d,k) || d[k] === true) &&
    ["cancelled","timed_out","denied","failed"].every(k => !Object.hasOwn(d,k) || d[k] === false) &&
    (!Object.hasOwn(d,"exit_code") || d.exit_code === 0) &&
    (!Object.hasOwn(d,"outcome") || d.outcome === event.outcome) &&
    (!Object.hasOwn(d,"status") || [event.outcome,"success","completed"].includes(d.status));
}

function successfulResult(event, events) {
  const d = metadata(event);
  if (!consistent(event) || !Object.keys(d).length ||
      (Object.hasOwn(d,"output_complete") && d.output_complete !== true)) return false;
  if (["write_file","create_excel_workbook","create_word_report","create_pdf_document"].includes(event.tool))
    return ["committed_verified","target_verified"].includes(event.outcome) &&
      d.outcome === event.outcome && d.readback_verified === true && fullDigest(d.after_sha256) &&
      count(d.bytes_written) && d.bytes_written > 0;
  if (event.outcome !== "ok") return false;
  if (event.tool === "run_command")
    return d.exit_code === 0 && d.timed_out === false && d.output_complete === true && !d.output_redacted;
  if (event.tool === "read_file") return nativeReadCoverage(events).complete;
  if (event.tool === "list_files" || event.tool === "search_files") {
    // Only complete, unskipped discovery is covered by this comparison.
    return Array.isArray(d.files) && count(d.examined) && d.files.length <= d.examined &&
      d.skipped === 0 && d.truncated === false && d.last_page === true && d.next_cursor === null &&
      fullDigest(d.membership_sha256) && d.files.every(f => label(f?.rel_path) && count(f.size) &&
        (event.tool === "list_files" || (fullDigest(f.sha256) && f.more_lines === false &&
          Array.isArray(f.lines) && f.lines.length > 0 && f.lines.length <= 16 &&
          f.lines.every((n,i) => count(n) && n > (f.lines[i-1] ?? 0))))) &&
      new Set(d.files.map(f => f.rel_path)).size === d.files.length;
  }
  return event.tool === "capabilities_status";
}

// observedRoute checks round counts and call pairing. Only the narrow direct
// sequence below is used to correlate a result. Unexpected workflow, recovery,
// approval or context events must not disappear between the paired receipts.
function directSequence(events, artifact) {
  const last = events.at(-1);
  const end = metadata(last);
  if (!consistent(events[0]) || (artifact ? last.details !== "" :
    last.kind !== "model_turn" || !consistent(last) ||
    !Object.hasOwn(end,"usage") || end.rounds !== events.filter(e => e.tool === "model_round").length - 1 ||
    events.at(-2)?.tool !== "model_round" || events.at(-2).outcome !== "answered")) return false;
  const approvals = ["awaiting_review","awaiting_confirmation","confirmed","applying"];
  let active, review, stage = 0, began = false;
  const contexts = new Set();
  for (const event of events.slice(1,-1)) {
    const d = metadata(event);
    if (event.kind === "context") {
      const key = event.tool === "skill" ? d.skill_id : event.tool === "project_memory" ? "project_memory" : null;
      if (began || !consistent(event) || !usable(key) || contexts.has(key) || event.outcome !== "applied") return false;
      contexts.add(key);
    } else if (event.kind === "model_turn" && event.tool === "model_round") {
      if (!consistent(event) || !label(d.provider) || d.http_status !== 200) return false;
      began = true;
    } else if (event.kind === "tool_start") {
      if (!consistent(event) || !label(d.call_id)) return false;
      active = event;
      stage = 0;
      review = null;
    } else if (event.kind === "approval") {
      if (!active || event.tool !== active.tool || !consistent(event) ||
          !["run_command","write_file","create_word_report","create_excel_workbook","create_pdf_document"].includes(event.tool) ||
          event.outcome !== approvals[stage] || d.call_id !== metadata(active).call_id ||
          !label(d.proposal_id) || !label(d.path) || (!stage && !label(d.review_id)) ||
          (stage && (d.proposal_id !== review.proposal_id || d.path !== review.path))) return false;
      review ??= d;
      stage++;
    } else if (event.kind === "tool" || event.kind === "plan") {
      if (!active || ["call_id","test_call_id"].some(k =>
          Object.hasOwn(d,k) && d[k] !== metadata(active).call_id) ||
          (stage && stage !== (event.tool === "run_command" ? 3 : approvals.length)) ||
          (event.tool === "run_command" && event.outcome === "ok" &&
            (!review || review.proposal_id !== review.call_id || review.path !== d.cwd)) ||
          (event.kind === "plan" && !["submit_workbench_plan","read_official_source"].includes(event.tool)) ||
          (["committed_verified","target_verified"].includes(event.outcome) &&
            (!review || d.proposal_id !== review.proposal_id || d.path !== review.path))) return false;
      active = null;
    } else return false;
  }
  return began && !active;
}

function turnEvidence(input) {
  const { execution = [], turn_id, observed_at, focus } = input;
  require(Array.isArray(execution), "Supply one native turn.");
  const none = { route: "unknown", use: null, inventory: null };
  if (!execution.length) return none;
  const first = execution[0];
  const fromChat = first?.kind === "workflow" && first.tool === "workflow_selected" &&
    first.outcome === "selected" && first.gateway === "" && first.model === "" &&
    first.actor === "agent" && consistent(first) && metadata(first).source === "chat_request" &&
    ["engineering_v1","research_v1","visual_qa_v1"].includes(metadata(first).template);
  const events = execution.slice(fromChat ? 1 : 0);
  const selected = events[0], terminal = events.at(-1);
  if (selected?.kind !== "model_turn" || selected.tool !== "select_model" ||
      selected.outcome !== "selected" || !execution.every((e,i) => e?.turn_id === turn_id &&
        count(e.timestamp) && e.timestamp > 0 && e.timestamp <= observed_at &&
        (!i || e.timestamp >= execution[i-1].timestamp))) return none;
  const { gateway, model } = selected;
  if (!usable(gateway) || !label(model) ||
      ["auto","openrouter/free","openrouter/auto","auto/best-free"].includes(model.toLowerCase()) ||
      !events.every(e => e.gateway === gateway && e.model === model &&
        e.actor === (e.kind === "approval" ? "unknown" : "agent") &&
        ["model_turn","context","tool_start","tool","plan","approval","workflow"].includes(e.kind)) ||
      events.filter(e => e.tool === "select_model").length !== 1 ||
      events.filter(e => e.tool === "final_answer").length !== 1 ||
      terminal.tool !== "final_answer" || terminal.outcome !== "complete" ||
      !["model_turn","workflow"].includes(terminal.kind) ||
      events.some(e => e.tool === "turn_ended" || e.tool === "model_recovery" ||
        (e.tool === "model_round" && metadata(e).http_status !== 200))) return none;
  const artifactTool = events.at(-2)?.tool;
  const artifact = terminal.kind === "workflow" && ["create_excel_workbook","create_word_report"].includes(artifactTool);
  const route = observedRoute(events, gateway, model, {artifact, artifactTool});
  if (!route.complete || !label(route.reported_provider) || !directSequence(events, artifact))
    return { ...none, route: route.identity === "unreconciled" ? "conflicting" : "unknown" };
  const results = events.filter(e => ["tool","plan"].includes(e.kind));
  const status = results.filter(e => e.tool === "capabilities_status" && e.kind === "tool");
  const inventory = status.length === 1 && successfulResult(status[0], events) ? metadata(status[0]) : null;
  let use = null;
  if (focus.kind === "tool") {
    const hits = results.filter(e => e.tool === focus.id);
    if (hits.length) use = hits.every(e => e.kind === "tool") && results.every(e => successfulResult(e, events))
      ? "result_observed" : "unresolved_result";
  } else if (focus.kind === "skill" && events.some(e => e.kind === "context" && e.tool === "skill" &&
    e.outcome === "applied" && metadata(e).skill_id === focus.id)) use = "guidance_applied";
  else if (focus.kind === "workflow" && fromChat && metadata(first).template === focus.id)
    use = "workflow_selected";
  return { route: "reported_exact", gateway, model, provider: route.reported_provider, use, inventory };
}

// A criterion or historical attempt can occur in both snapshots. It cannot
// double as a different proof, even if the collision crosses checkpoints.
function checkReferences(input, prior) {
  const refs = new Map();
  function add(role, value, shared = false) {
    if (!known(value)) return;
    require(usable(value), "Expected an opaque evidence reference.");
    const key = value.toLowerCase();
    require((!refs.has(key) || (shared && refs.get(key) === role)) &&
      (!prior?.has(key) || (shared && prior.get(key) === role)), "Conflicting capability evidence.");
    refs.set(key, role);
  }
  for (const name of ["customer","consent_ref","project_ref","baseline","route"]) add(name,input[name],true);
  for (const name of ["turn_id","checkpoint_ref"]) add(name,input[name]);
  for (const name of ["installed","running","session","capability","authority","competency"])
    add(name,input[name]?.ref);
  for (const r of uniqueRows(input.outcomes)) {
    const selected = r.work_id === input.work_id && r.outcome_id === input.outcome_id;
    const owner = r.work_id + "/" + r.outcome_id + "/";
    add("criteria",r.acceptance?.criteria_ref,true);
    add("assumptions",r.value?.assumptions_ref,true);
    for (const name of ["review","journey","acceptance","independence"])
      add(owner + name,r[name]?.ref,!selected);
    for (const o of r.objectives ?? []) add(owner + "objective/" + o?.id,o?.verification_ref,!selected);
    for (const a of r.attempts) add(owner + "attempt/" + a.attempt,a.receipt_ref,!selected || a !== r.attempts.at(-1));
    for (const v of [r.work_id,r.outcome_id,r.author,r.review?.reviewer,r.evidence_tier])
      require(!known(v) || usable(v), "Invalid Work identity.");
  }
  return refs;
}

function capabilitySnapshot(input, prior) {
  require(usable(input?.customer) && usable(input.consent_ref) && usable(input.period) &&
    usable(input.project_ref) && usable(input.checkpoint_ref) && usable(input.work_id) &&
    usable(input.outcome_id) && (!known(input.mode) || ["plan","build"].includes(input.mode)) &&
    (!known(input.route) || usable(input.route)) &&
    usable(input.turn_id) && count(input.observed_at) && input.observed_at > 0 &&
    ["tool","skill","workflow"].includes(input.focus?.kind) && usable(input.focus.id),
    "Supply a scoped Work checkpoint, timestamp, turn and focus.");
  const assessment = assessCapacity(input);
  const rows = input.outcomes.filter(r => r.work_id === input.work_id && r.outcome_id === input.outcome_id);
  const row = rows[0];
  const work = assessment.work.find(r => r.work_id === input.work_id && r.outcome_id === input.outcome_id);
  const native = turnEvidence(input);
  const session = native.inventory;
  const validRoutes = Array.isArray(session?.gateways) && session.gateways.every(g =>
    usable(g?.gateway) && bool(g.reachable) && bool(g.authenticated)) &&
    new Set(session.gateways.map(g => g.gateway.toLowerCase())).size === session.gateways.length;
  const routes = validRoutes ? session.gateways.filter(g => g.gateway === native.gateway) : [];
  const health = routes.length === 1 ? routes[0] : null;
  const reach = measured(health?.reachable), auth = measured(health?.authenticated);
  const refs = checkReferences(input, prior?.refs);
  // The caller supplies opaque pointers into existing evidence. A pointer is
  // never a signature, and a single claim cannot fill independent dimensions.
  function evidence(name, origin) {
    const fact = input[name];
    if (!fact || fact.origin !== origin || !usable(fact.ref) || fact.checkpoint_ref !== input.checkpoint_ref ||
        fact.turn_id !== input.turn_id ||
        ["customer","project_ref","consent_ref","work_id","outcome_id","mode","route"].some(key =>
          Object.hasOwn(fact,key) && fact[key] !== input[key])) return null;
    return fact;
  }
  const installed = evidence("installed", "installation");
  const process = evidence("running", "process");
  const binding = evidence("session", "session");
  const registry = evidence("capability", "registry");
  const grant = evidence("authority", "scope");
  const qualification = evidence("competency", "qualification");
  const image = fact => fullDigest(fact?.digest) ? fact.digest.toLowerCase() : null;
  const source = fact => image(fact) && revision(fact.source_revision) ? fact.source_revision.toLowerCase() : null;
  const running = usable(process?.process_id) || (count(process?.process_id) && process.process_id > 0) ? process : null;
  const sessionId = usable(binding?.session_id) ? binding.session_id : null;
  const bound = sessionId && running && (usable(binding.process_id) || count(binding.process_id)) ?
    binding.process_id === running.process_id : null;
  const sameFocus = fact => fact?.kind === input.focus.kind && fact.id === input.focus.id;
  const readiness = {
    capability: sameFocus(registry) ? measured(registry.eligible) : null,
    authority: sameFocus(grant) && grant.project_ref === input.project_ref ? measured(grant.authorized) : null,
    availability: reach === false || auth === false ? false : reach && auth ? true : null,
    competency: native.route === "reported_exact" && sameFocus(qualification) &&
      qualification.gateway === native.gateway && qualification.model === native.model ?
      measured(qualification.qualified) : null,
    assurance: null,
  };
  const linked = work && row.journey?.turn_id === input.turn_id && row.journey.matched === true &&
    row.journey.receipt_ref === row.attempts.at(-1).receipt_ref && sameFocus(row.journey);
  if (linked && work.credited === true) readiness.assurance = "review_and_decision_referenced";
  const issues = [];
  function records(key, get = v => v) {
    if (!session) return null;
    const items = session[key];
    const names = Array.isArray(items) && items.map(get);
    if (!names || !names.every(label) || new Set(names.map(v => v.toLowerCase())).size !== names.length) {
      issues.push("invalid_" + key);
      return null;
    }
    return names.length;
  }
  const facts = {
    installed_digest: image(installed), installed_source: source(installed),
    running_digest: image(running), running_source: source(running),
    process_id: running?.process_id ?? null, session_id: sessionId, turn_id: input.turn_id,
    session_process_match: bound, gateway: native.gateway ?? null, model: native.model ?? null,
    provider: native.provider ?? null, mode: session?.mode === "plan" || session?.mode === "build" ? session.mode : null,
    connected_tools: records("connected_tools"), authorized_repositories: records("authorized_repositories", r => r?.root),
    skills_installed: count(session?.skills_installed) ? session.skills_installed : null,
    workflows: records("workflows"), register_reachable: measured(session?.acceptance_register?.reachable),
    capability_digest: sameFocus(registry) ? image(registry) : null, use: native.use, ...readiness,
  };
  if (session && facts.mode !== input.mode) issues.push("mode_mismatch");
  if (session && !validRoutes) issues.push("invalid_gateways");
  if (session && !bool(session.workspace?.granted)) issues.push("invalid_workspace");
  if (session && !count(session.skills_installed)) issues.push("invalid_skills_installed");
  // A claim can flag a discrepancy but never populate missing identity facts.
  if (claim(input.reported_source) && facts.running_source && bound === true &&
      !facts.running_source.startsWith(claim(input.reported_source))) issues.push("reported_source_mismatch");
  if (session?.workspace?.granted === false && readiness.authority === true) {
    issues.push("workspace_grant_discrepancy");
    facts.authority = readiness.authority = null;
  }
  if (facts.installed_digest && facts.running_digest && facts.installed_digest !== facts.running_digest)
    issues.push("installed_running_digest_mismatch");
  if (facts.installed_source && facts.running_source && facts.installed_source !== facts.running_source)
    issues.push("installed_running_source_mismatch");
  if (bound === false) issues.push("session_process_mismatch");
  if (native.route === "conflicting") issues.push("serving_identity_mismatch");
  if (native.use === "result_observed" && Object.values(readiness).includes(false))
    issues.push("result_conflicts_with_readiness");
  const demonstrated = linked && work.credited === true && row.author?.toLowerCase() === "paige" &&
    known(facts.mode) && facts.mode === input.mode &&
    native.use === "result_observed" && readiness.capability && readiness.authority &&
    readiness.availability && readiness.competency && bound && facts.running_digest &&
    issues.every(issue => issue === "reported_source_mismatch");
  return { facts, readiness, issues, refs, route: native.route,
    contribution: demonstrated ? "operator_correlated" : "unconfirmed",
    attempt: work?.attempts ?? null, gap: work?.gap ?? null };
}

export function compareCapability(previous, current) {
  const before = previous == null ? null : capabilitySnapshot(previous);
  const after = capabilitySnapshot(current, before);
  if (before) {
    require(["customer","consent_ref","project_ref","workload"].every(key => previous[key] === current[key]) &&
      previous.focus.kind === current.focus.kind && previous.focus.id === current.focus.id,
      "Compare the same consented project, workload and focus.");
    require(previous.observed_at < current.observed_at &&
      !(current.execution?.[0]?.timestamp <= previous.observed_at) &&
      previous.checkpoint_ref.toLowerCase() !== current.checkpoint_ref.toLowerCase() &&
      previous.turn_id.toLowerCase() !== current.turn_id.toLowerCase(),
      "Use ordered, distinct checkpoints and turns.");
  }
  const delta = {};
  for (const [key, value] of Object.entries(after.facts)) {
    const prior = before?.facts[key];
    delta[key] = !known(prior) || !known(value) ? "unknown" : prior === value ? "unchanged" : "changed";
  }
  const { facts, route, issues, readiness } = after;
  const p = claim(previous?.reported_source), c = claim(current.reported_source);
  if (p && c && !c.startsWith(p) && !p.startsWith(c))
    issues.push("reported_sources_differ");
  const next = [];
  if (!before) next.push("locate_prior_scoped_checkpoint");
  if (!facts.running_digest || !facts.running_source || facts.session_process_match !== true || issues.length)
    next.push("reconcile_process_session_and_turn");
  if (route !== "reported_exact") next.push("verify_selected_and_serving_route");
  if (facts.register_reachable !== true || [facts.connected_tools, facts.authorized_repositories, facts.skills_installed].includes(0))
    next.push("check_session_binding_and_canonical_access");
  if (readiness.authority !== true) next.push("verify_scope_or_request_owner_decision");
  if (readiness.availability !== true || readiness.competency !== true)
    next.push("check_qualified_authorized_alternative");
  if (readiness.capability === false) next.push("propose_scoped_capability_with_test_and_review");
  if (!known(readiness.capability)) next.push("inspect_current_eligibility");
  if (facts.use === "unresolved_result") next.push("reconcile_effects_before_retry");
  if (after.contribution === "unconfirmed") next.push("check_work_receipts_and_independent_review");
  return {
    basis: "Operator references and recorded turn events only. Inventory counts describe one session.",
    independently_authenticated: false, release_authorized: false, acceptance_granted: false,
    baseline: before ? "scoped_checkpoint" : "unknown", delta, readiness, route, issues, next,
    identity_observed: Object.fromEntries(["installed_digest","running_digest","installed_source","running_source",
      "session_id","process_id","turn_id","gateway","model","provider","capability_digest"].map(k => [k, known(facts[k])])),
    prior_readiness: before?.readiness ?? null, prior_contribution: before?.contribution ?? null,
    session_view: Object.fromEntries(["connected_tools","authorized_repositories","skills_installed","workflows",
      "register_reachable","mode","session_process_match","use"].map(k => [k, facts[k]])),
    paige_contribution: after.contribution, attempt: after.attempt, work_gap: after.gap,
    cause: "unconfirmed", restart_required: null,
  };
}

if (import.meta.main) {
  try {
    const read = path => JSON.parse(fs.readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
    const args = process.argv.slice(2);
    const compare = args.length === 3 && args[0] === "--compare";
    require(compare || args.length === 1, "Expected one segment or --compare previous.json current.json.");
    const result = compare ? compareCapability(args[1] === "-" ? null : read(args[1]), read(args[2])) :
      assessCapacity(read(args[0]));
    console.log(JSON.stringify(result, null, 2));
  } catch {
    console.error("Could not assess this segment. Check the private input against the example and remove conflicting duplicates.");
    process.exitCode = 1;
  }
}
