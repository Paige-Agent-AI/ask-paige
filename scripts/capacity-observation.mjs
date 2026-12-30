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

if (import.meta.main) {
  try {
    if (process.argv.length !== 3) throw Error("Expected one operator JSON file.");
    const input = JSON.parse(fs.readFileSync(process.argv[2], "utf8").replace(/^\uFEFF/, ""));
    console.log(JSON.stringify(assessCapacity(input), null, 2));
  } catch {
    console.error("Could not assess this segment. Check the private input against the example and remove conflicting duplicates.");
    process.exitCode = 1;
  }
}
