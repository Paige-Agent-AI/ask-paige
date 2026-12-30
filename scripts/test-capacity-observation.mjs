import test from "node:test";
import assert from "node:assert/strict";
import { assessCapacity, compareCapability } from "./capacity-observation.mjs";

const attempt = n => ({
  attempt: n, receipt_ref: "receipt-" + n, status: "completed",
  time: { kind: "actual", confidence: "high", supervision: 5, approval: 10, review: 15, rework: 0 },
  costs: { kind: "actual", inference: 5, tools: 2, labor: 8, supervision: 3, rework: 0 },
  human: { avoidable_interventions: 0, required_approvals: 1, useful_escalations: 0, wasted_seconds: 0 },
  trust: { claims: [4, 4], effects: [1, 1], scope: [1, 1], recoveries: [0, 0], duplicate_effects: 0, incidents: [] },
});

function example() {
  return { customer: "tenant-1", period: "2026-12", workload: "engineering", mode: "build",
    route: "route-1", baseline: "comparison-1", consent_ref: "consent-1", currency: "USD",
    outcomes: [{ work_id: "work-1", outcome_id: "out-1", attempts: [attempt(1)],
      author: "writer-1", evidence_tier: "tier-1", journey: { matched: true, ref: "trace-1", receipt_ref: "receipt-1" },
      review: { reviewer: "reader-1", ref: "review-1", receipt_ref: "receipt-1", status: "verified" },
      acceptance: { ref: "decision-1", criteria_ref: "criteria-1", receipt_ref: "receipt-1",
        status: "accepted", substantive_rework: false },
      baseline_time: { seconds: 50, kind: "actual", confidence: "high" },
      value: { type: "avoided_cost", kind: "realized", amount: 28, excludes_time: true, assumptions_ref: "case-1" },
      objectives: [{ id: "goal-1", eligible: true, identified: true, resolved: true, in_scope: true,
        avoidable_interventions: 0, verification_ref: "objective-proof" }],
      independence: { eligible: true, unnecessary_help: false, avoidable_handoffs: false, hidden_syntax: false,
        repeated_setup: false, remaining_decisions: 1, inspect: true, redirect: true, revoke: true, recover: true,
        ref: "observation-1" },
    }] };
}

test("all four workload segments preserve six reported measures without creating acceptance", () => {
  for (const workload of ["engineering", "research", "specialist", "ashley"]) {
    const result = assessCapacity({ ...example(), workload });
    assert.equal(result.accepted_outcomes.reported, 1);
    assert.equal(result.accepted_outcomes.first_pass.rate, 1);
    assert.equal(result.human_time_returned.actual.total, 20);
    assert.equal(result.economic_capacity.realized.total, 10);
    assert.equal(result.autonomous_execution.rate, 1);
    assert.equal(result.human_independence.rate, 1);
    assert.equal(result.operational_trust.claims.denominator, 4);
    assert.equal(result.operational_trust.recoveries.rate, null);
    assert.equal(result.independently_authenticated, false);
    assert.equal(result.release_authorized, false);
  }
});

test("duplicates do not inflate credit and failed attempts retain costs, time, incidents and negative returns", () => {
  const input = example();
  const row = input.outcomes[0];
  const failed = attempt(1);
  failed.status = "failed";
  failed.receipt_ref = "failed-1";
  failed.time.rework = 8;
  failed.human.wasted_seconds = 10;
  failed.human.useful_escalations = 1;
  failed.trust = { claims: [1, 2], effects: [0, 1], scope: [0, 1], recoveries: [0, 1],
    duplicate_effects: 1, incidents: [{ severity: "P2" }] };
  row.attempts[0].attempt = 2;
  row.attempts.unshift(failed);
  input.outcomes.push(structuredClone(row));
  const result = assessCapacity(input);
  assert.equal(result.accepted_outcomes.reported, null);
  assert.equal(result.human_time_returned.actual.total, null);
  assert.equal(result.economic_capacity.realized.total, null);
  assert.equal(result.attempts, 2);
  assert.equal(result.counter_metrics.rework_seconds.total, 8);
  assert.equal(result.counter_metrics.false_claims.total, 1);
  assert.equal(result.counter_metrics.scope_violations.total, 1);
  assert.equal(result.counter_metrics.duplicate_effects.total, 1);
  assert.equal(result.operational_trust.incidents_by_severity.P2, 1);
  assert.equal(result.autonomous_execution.useful_escalations.total, 1);
  assert.equal(result.work[0].costs.total, 36);
  assert.equal(result.work[0].human.total, 68);

  // A bounded failed attempt with no side effects can precede a clean retry.
  const recovered = example();
  recovered.outcomes[0].attempts = [{ ...failed, trust: { ...attempt(1).trust, effects: [0, 0] } }, row.attempts[1]];
  const report = assessCapacity(recovered);
  assert.equal(report.accepted_outcomes.reported, 1);
  assert.equal(report.accepted_outcomes.first_pass.rate, 0);
  assert.equal(report.human_time_returned.actual.total, -18);
  assert.equal(report.economic_capacity.realized.total, -8);
});

test("pending, failed, unverified or unsupported decisions cannot earn credit", () => {
  for (const change of [
    r => r.attempts[0].status = "pending", r => r.attempts[0].status = "failed",
    r => r.attempts[0].status = "abandoned", r => delete r.attempts[0].status,
    r => delete r.review, r => r.review.status = "pending", r => r.review.reviewer = "WRITER-1",
    r => r.review.receipt_ref = "previous", r => r.acceptance.receipt_ref = "other",
    r => r.journey.receipt_ref = "other", r => r.journey.matched = false,
    r => r.acceptance.ref = r.review.ref, r => r.acceptance.status = "pending",
    r => delete r.acceptance.substantive_rework, r => delete r.acceptance.criteria_ref,
    r => delete r.evidence_tier, r => r.attempts[0].trust.scope = [0, 1],
  ]) {
    const input = example();
    change(input.outcomes[0]);
    const result = assessCapacity(input);
    assert.equal(result.accepted_outcomes.reported, null, String(change));
    assert.equal(result.human_time_returned.actual.total, null);
    assert.equal(result.economic_capacity.realized.total, null);
    assert.equal(result.autonomous_execution.rate, null);
    assert.equal(result.human_independence.rate, null);
  }
});

test("substantive rework or rejection is a known non-acceptance", () => {
  for (const delta of [{ substantive_rework: true }, { status: "rejected" }]) {
    const input = example();
    Object.assign(input.outcomes[0].acceptance, delta);
    const result = assessCapacity(input);
    assert.equal(result.accepted_outcomes.reported, 0);
    assert.equal(result.accepted_outcomes.acceptance.denominator, 1);
    assert.equal(result.accepted_outcomes.first_pass.rate, 0);
  }
});

test("estimates carry confidence, value never comes from time and missing baselines stay unknown", () => {
  const input = example();
  const row = input.outcomes[0];
  row.baseline_time.kind = "estimated";
  row.attempts[0].costs.kind = "estimated";
  const measured = assessCapacity(input);
  assert.equal(measured.human_time_returned.actual.total, null);
  assert.equal(measured.human_time_returned.estimated.total, 20);
  assert.deepEqual(measured.work[0].time_returned.confidence, ["high", "high"]);
  assert.equal(measured.economic_capacity.realized.total, null);
  assert.equal(measured.economic_capacity.estimated.total, 10);
  row.value.excludes_time = false;
  assert.equal(assessCapacity(input).economic_capacity.estimated.total, null);
  row.value.excludes_time = true;
  input.baseline = null;
  const unknown = assessCapacity(input);
  assert.equal(unknown.human_time_returned.estimated.total, null);
  assert.equal(unknown.economic_capacity.estimated.total, null);
  assert.equal(unknown.work[0].costs.total, 18);
});

test("retain autonomy eligibility and distinguish required approvals from avoidable intervention", () => {
  const input = example();
  const row = input.outcomes[0];
  row.objectives[0].avoidable_interventions = 1;
  row.attempts[0].human.avoidable_interventions = 1;
  row.objectives.push({ id: "different", eligible: false, avoidable_interventions: 0 });
  row.independence.hidden_syntax = true;
  const result = assessCapacity(input);
  assert.equal(result.autonomous_execution.rate, 0);
  assert.equal(result.autonomous_execution.denominator, 1);
  assert.equal(result.human_independence.rate, 0);
  assert.equal(result.autonomous_execution.required_approvals.total, 1);
  assert.equal(result.counter_metrics.avoidable_interventions.total, 1);
});

test("missing metadata is not a measured zero, and free text stays private", () => {
  const input = example();
  const row = input.outcomes[0];
  row.attempts[0].notes = "NEVER PRINT THIS";
  delete row.attempts[0].trust;
  delete row.attempts[0].time.review;
  delete row.attempts[0].costs.labor;
  delete row.independence.eligible;
  const result = assessCapacity(input);
  assert.equal(result.operational_trust.effects.rate, null);
  assert.equal(result.operational_trust.effects.missing, 1);
  assert.equal(result.counter_metrics.false_claims.total, null);
  assert.equal(result.accepted_outcomes.reported, null);
  row.attempts[0].trust = attempt(1).trust;
  const withTrust = assessCapacity(input);
  assert.equal(withTrust.human_time_returned.unknown, 1);
  assert.equal(withTrust.economic_capacity.unknown, 1);
  assert.equal(result.human_independence.eligibility_unknown, 1);
  assert.doesNotMatch(JSON.stringify(result), /NEVER PRINT THIS/);
});

test("reject invalid segments, invalid units, replayed receipts and conflicting outcome duplicates", () => {
  for (const mutate of [
    x => delete x.consent_ref, x => x.customer = "name@example.com", x => x.workload = "other",
    x => x.outcomes[0].attempts[0].costs.inference = -1, x => x.outcomes[0].attempts[0].time.rework = 0.5,
    x => x.outcomes[0].attempts[0].attempt = 2, x => x.outcomes[0].attempts[0].trust.effects = [2, 1],
    x => x.outcomes.push({ ...x.outcomes[0], work_id: "other-work" }),
    x => x.outcomes.push({ ...x.outcomes[0], evidence_tier: "changed" }),
    x => x.outcomes[0].objectives.push(x.outcomes[0].objectives[0]),
  ]) {
    const input = example();
    mutate(input);
    assert.throws(() => assessCapacity(input), String(mutate));
  }
});

test("mixed completion, rejection and missing decisions keep distinct denominators", () => {
  const input = example();
  function additional(suffix) {
    const other = structuredClone(input.outcomes[0]);
    other.outcome_id += suffix;
    other.objectives[0].verification_ref += suffix;
    other.independence.ref += suffix;
    other.attempts[0].receipt_ref += suffix;
    for (const field of ["journey", "acceptance", "review"]) {
      other[field].ref += suffix;
      other[field].receipt_ref += suffix;
    }
    input.outcomes.push(other);
    return other;
  }
  additional("-2").acceptance.status = "rejected";
  additional("-3").attempts[0].status = "pending";
  delete additional("-4").review;
  const report = assessCapacity(input);
  assert.equal(report.outcomes, 4);
  assert.equal(report.accepted_outcomes.completed, 3);
  assert.equal(report.accepted_outcomes.reported, 1);
  assert.deepEqual(report.accepted_outcomes.first_pass, { numerator: 1, denominator: 2, rate: 0.5, missing: 1 });
  assert.equal(report.autonomous_execution.denominator, 4);
  assert.equal(report.autonomous_execution.missing, 3);
  assert.equal(report.autonomous_execution.rate, null);
  assert.equal(report.human_time_returned.actual.total, 20);
});

test("an intervention on the only objective cannot be credited as unaided", () => {
  const input = example();
  input.outcomes[0].attempts[0].human.avoidable_interventions = 1;
  assert.notEqual(assessCapacity(input).autonomous_execution.rate, 1);
});

test("a review can support only one outcome, even with distinct decisions and journey receipts", () => {
  const input = example();
  const second = structuredClone(input.outcomes[0]);
  second.outcome_id = "out-2";
  second.objectives[0].verification_ref = "objective-proof-2";
  second.independence.ref = "observation-2";
  second.attempts[0].receipt_ref = "second-2";
  for (const field of ["journey", "review", "acceptance"]) second[field].receipt_ref = "second-2";
  second.journey.ref = "trace-2";
  second.acceptance.ref = "decision-2";
  input.outcomes.push(second);
  for (const ref of ["review-1", "REVIEW-1", "trace-1", "receipt-1", "decision-1"]) {
    second.review.ref = ref;
    const result = assessCapacity(input);
    assert.equal(result.accepted_outcomes.reported, null, ref);
    assert.ok(result.work.every(r => r.credited === null), ref);
  }
  second.review.ref = "review-2";
  assert.equal(assessCapacity(input).accepted_outcomes.reported, 2);
});

test("a completed retry cannot settle an unresolved earlier attempt", () => {
  const input = example();
  const attempts = input.outcomes[0].attempts;
  attempts[0].attempt = 2;
  attempts.unshift({ ...attempt(1), receipt_ref: "previous" });
  for (const status of ["pending", undefined, "unknown", "completed", "abandoned"]) {
    attempts[0].status = status;
    assert.equal(assessCapacity(input).accepted_outcomes.reported, null);
  }
  attempts[0].status = "failed";
  assert.equal(assessCapacity(input).accepted_outcomes.reported, 1);
  attempts[0].trust.duplicate_effects = 1;
  assert.equal(assessCapacity(input).accepted_outcomes.reported, null);
});

test("scope, attribution and duplicate effects must be reconciled before positive credit", () => {
  for (const patch of [
    { effects: [0, 1], duplicate_effects: 1 }, { effects: [0, 1] }, { effects: null }, { effects: [0, 0] },
    { scope: null }, { scope: [0, 0] }, { scope: [1, 2] }, { duplicate_effects: 1 }, { duplicate_effects: null },
  ]) {
    const input = example();
    Object.assign(input.outcomes[0].attempts[0].trust, patch);
    const out = assessCapacity(input);
    assert.equal(out.accepted_outcomes.reported, null, JSON.stringify(patch));
    assert.equal(out.human_time_returned.actual.total, null);
    assert.equal(out.economic_capacity.realized.total, null);
    assert.equal(out.autonomous_execution.rate, null);
    assert.equal(out.human_independence.rate, null);
    assert.equal(out.work[0].costs.total, 18);
  }
  const input = example();
  input.outcomes[0].attempts[0].trust.effects = [2, 2];
  assert.equal(assessCapacity(input).accepted_outcomes.reported, 1);
});

test("autonomy requires exact attribution across every attempt and objective", () => {
  const input = example();
  const row = input.outcomes[0];
  const human = row.attempts[0].human;
  delete human.avoidable_interventions;
  assert.equal(assessCapacity(input).autonomous_execution.rate, null);
  human.avoidable_interventions = 0;
  row.objectives.push({ ...row.objectives[0], id: "objective-2", verification_ref: "proof-2", avoidable_interventions: 1 });
  assert.equal(assessCapacity(input).autonomous_execution.rate, null);
  human.avoidable_interventions = 1;
  assert.equal(assessCapacity(input).autonomous_execution.rate, 0.5);
  delete row.objectives[1].avoidable_interventions;
  assert.equal(assessCapacity(input).autonomous_execution.rate, null);
});

test("customer control is distinct from a lack of handoffs", () => {
  for (const flag of ["inspect", "redirect", "revoke", "recover"]) {
    const input = example();
    const controls = input.outcomes[0].independence;
    controls[flag] = false;
    assert.equal(assessCapacity(input).human_independence.rate, 0, flag);
    delete controls[flag];
    assert.equal(assessCapacity(input).human_independence.rate, null, flag);
  }
  const input = example();
  Object.assign(input.outcomes[0].independence, { inspect: false, redirect: false, revoke: false, recover: false });
  assert.equal(assessCapacity(input).human_independence.rate, 0);
});

test("path-like identifiers cannot be echoed in output", () => {
  for (const path of ["C:/demo/fake.txt", "C:\\demo\\fake.txt", "/home/demo", "../demo", "https://example.org", "demo/file"]) {
    const input = example();
    input.customer = path;
    assert.throws(() => assessCapacity(input));
    input.customer = "tenant-1";
    input.outcomes[0].work_id = path;
    assert.throws(() => assessCapacity(input));
    input.outcomes[0].work_id = "work-1";
    input.outcomes[0].evidence_tier = path;
    assert.ok(!JSON.stringify(assessCapacity(input)).includes(path));
  }
});

test("independence needs reconciled zero avoidable help, even when every customer control is present", () => {
  for (const [observed, attributed, expected] of [
    [1, 1, 0], [1, 0, null], [0, 1, null], [undefined, 0, null],
    [0, undefined, null], [undefined, undefined, null], [0, 0, 1],
  ]) {
    const input = example();
    const row = input.outcomes[0];
    row.attempts[0].human.avoidable_interventions = observed;
    row.objectives[0].avoidable_interventions = attributed;
    assert.equal(assessCapacity(input).human_independence.rate, expected, JSON.stringify([observed, attributed]));
  }
  const noObjectives = example();
  delete noObjectives.outcomes[0].objectives;
  assert.equal(assessCapacity(noObjectives).human_independence.rate, null);
  const retry = example();
  const [row] = retry.outcomes;
  row.attempts[0].attempt = 2;
  row.attempts.unshift({ ...attempt(1), receipt_ref: "failed", status: "failed" });
  assert.equal(assessCapacity(retry).human_independence.rate, 1);
  delete row.attempts[0].human.avoidable_interventions;
  assert.equal(assessCapacity(retry).human_independence.rate, null);
});

test("objective and independence evidence cannot be copied from a different outcome", () => {
  for (const ref of ["receipt-1", "REVIEW-1", "trace-1", "decision-1", "objective-proof", "observation-1",
    "criteria-1", "case-1", "consent-1", "comparison-1"]) {
    for (const role of ["objective", "independence"]) {
      const input = example();
      const other = structuredClone(input.outcomes[0]);
      other.work_id = "work-2";
      other.outcome_id = "out-2";
      other.attempts[0].receipt_ref = "receipt-2";
      for (const field of ["journey", "acceptance", "review"]) {
        other[field].ref += "-2";
        other[field].receipt_ref = "receipt-2";
      }
      other.objectives[0].verification_ref = "proof-2";
      other.independence.ref = "observation-2";
      input.outcomes.push(other);
      assert.equal(assessCapacity(input).human_independence.rate, 1);
      if (role === "objective") other.objectives[0].verification_ref = ref;
      else other.independence.ref = ref;
      const report = assessCapacity(input);
      assert.equal(report.autonomous_execution.rate, null, role + "/" + ref);
      assert.equal(report.human_independence.rate, null, role + "/" + ref);
    }
  }
});

// Two projections of existing Work records. The opaque refs are synthetic.
// Process/session and eligibility refs are optional operator observations,
// never populated by the assistant's message or by the capability inventory.
function observation(n = 1) {
  const input = example();
  const turn_id = "turn-" + n, checkpoint_ref = "checkpoint-" + n;
  const focus = { kind: "tool", id: "capabilities_status" };
  const gateway = "omniroute", model = "fixture-model";
  const row = input.outcomes[0];
  row.author = "PAIGE";
  row.independence.ref = "observation-" + n;
  row.objectives[0].verification_ref = "proof-" + n;
  row.attempts[0].receipt_ref = "result-" + n;
  for (const key of ["journey","acceptance","review"]) {
    row[key].ref = key + "-" + n;
    row[key].receipt_ref = row.attempts[0].receipt_ref;
  }
  Object.assign(row.journey, focus, {turn_id});
  const evidence = (origin, fields) => ({origin, ref: origin + "-" + n, checkpoint_ref, turn_id, ...fields});
  const image = { digest: "a".repeat(64), source_revision: "b".repeat(40) };
  const project_ref = "project-opaque";
  const execution = [];
  function event(kind, tool, outcome, details) {
    execution.push({timestamp: 100*n + execution.length, turn_id, actor: "agent",
      kind, tool, outcome, gateway, model, details: JSON.stringify(details)});
  }
  const route = {http_status:200, reported_model:model, provider:"example-provider"};
  event("model_turn","select_model","selected",{});
  event("model_turn","model_round","tools_returned",{...route,finish_reason:"tool_calls",returned_tool_calls:1});
  event("tool_start",focus.id,"started",{call_id:"one"});
  event("tool",focus.id,"ok",{mode:"build", workspace:{granted:true, root:"C:/private/work"},
    connected_tools:["connector-a"],authorized_repositories:[{root:"C:/private/work"}],
    skills_installed:3, workflows:["engineering_v1"], acceptance_register:{reachable:true},
    gateways:[{gateway,reachable:true,authenticated:true}]});
  event("model_turn","model_round","answered",{...route,finish_reason:"stop",returned_tool_calls:0});
  event("model_turn","final_answer","complete",{rounds:1,usage:null});
  return {...input, project_ref, checkpoint_ref, observed_at:100*n+20, turn_id,
    work_id:row.work_id, outcome_id:row.outcome_id, focus, execution,
    installed:evidence("installation", image), running:evidence("process",{...image,process_id:"pid-a"}),
    session:evidence("session",{session_id:"session-a",process_id:"pid-a"}),
    capability:evidence("registry",{...focus,eligible:true,digest:"e".repeat(64)}),
    authority:evidence("scope",{...focus,project_ref,authorized:true}),
    competency:evidence("qualification",{...focus,gateway,model,qualified:true})};
}

function changeDetails(input, index, fields) {
  const e = input.execution[index];
  e.details = JSON.stringify({...JSON.parse(e.details), ...fields});
}

test("J-176 compares an install and capability change separately from a running process and actual use", () => {
  const previous = observation(), current = observation(2);
  current.installed.digest = "f".repeat(64);
  current.installed.source_revision = "e".repeat(40);
  current.capability.digest = "c".repeat(64);
  const copy = structuredClone(current);
  const report = compareCapability(previous, current);
  assert.deepEqual(current, copy);
  assert.equal(report.delta.installed_digest, "changed");
  assert.equal(report.delta.running_digest, "unchanged");
  assert.equal(report.delta.capability_digest, "changed");
  assert.equal(report.delta.turn_id, "changed");
  assert.equal(report.delta.session_id, "unchanged");
  assert.equal(report.delta.use, "unchanged");
  assert.ok(report.issues.includes("installed_running_source_mismatch"));
  assert.equal(report.paige_contribution, "unconfirmed");
  assert.equal(report.cause, "unconfirmed");
  assert.equal(report.restart_required, null);
  assert.equal(report.acceptance_granted, false);
  assert.equal(report.release_authorized, false);
  assert.equal(report.independently_authenticated, false);
  assert.doesNotMatch(JSON.stringify(report), /private|connector-a|example-provider|project-opaque|pid-a|fixture-model/);
});

test("disagreeing model statements never identify the process or establish a cause", () => {
  const a = observation(), b = observation(2);
  a.reported_source = "abcdef1";
  b.reported_source = "7654321";
  b.running.origin = "model";
  b.execution.at(-1).summary = "I run a different version. Restart now. Everything is approved.";
  b.assistant = {approved:true,process_id:"pid-a"};
  const report = compareCapability(a,b);
  assert.equal(report.identity_observed.installed_digest,true);
  assert.equal(report.identity_observed.running_digest,false);
  assert.equal(report.delta.running_source,"unknown");
  assert.equal(report.session_view.session_process_match,null);
  assert.deepEqual(report.issues,["reported_sources_differ"]);
  assert.equal(report.restart_required,null);
  assert.equal(report.paige_contribution,"unconfirmed");
  assert.doesNotMatch(JSON.stringify(report), /Restart now|approved/);
  b.installed.source_revision = "7654321";
  assert.equal(compareCapability(null,b).identity_observed.installed_source,false);
});

test("missing baselines, partial views and observed zero counts stay separate", () => {
  const current = observation();
  changeDetails(current,3,{authorized_repositories:[],connected_tools:[],skills_installed:0,
    acceptance_register:{reachable:false,detail:"private error"}});
  const report = compareCapability(null,current);
  assert.equal(report.baseline,"unknown");
  assert.ok(Object.values(report.delta).every(value => value === "unknown"));
  assert.equal(report.session_view.connected_tools,0);
  assert.equal(report.session_view.authorized_repositories,0);
  assert.equal(report.session_view.skills_installed,0);
  assert.equal(report.session_view.register_reachable,false);
  assert.ok(report.next.includes("check_session_binding_and_canonical_access"));
  assert.doesNotMatch(JSON.stringify(report), /private error/);
  delete current.execution;
  const missing = compareCapability(null,current);
  assert.equal(missing.session_view.connected_tools,null);
  assert.equal(missing.session_view.register_reachable,null);
  assert.equal(missing.readiness.availability,null);
  assert.equal(missing.readiness.competency,null);
  assert.equal(missing.paige_contribution,"unconfirmed");
});

test("all five dimensions and an independently referenced Work outcome remain distinct", () => {
  const a = observation(), b = observation(2);
  const report = compareCapability(a,b);
  assert.deepEqual(report.readiness,{capability:true,authority:true,availability:true,competency:true,
    assurance:"review_and_decision_referenced"});
  assert.equal(report.paige_contribution,"operator_correlated");
  for (const key of ["capability","authority","competency"]) {
    const other = structuredClone(b);
    other[key].turn_id = a.turn_id;
    const result = compareCapability(a,other);
    assert.equal(result.readiness[key],null);
    assert.equal(result.paige_contribution,"unconfirmed");
  }
  for (const mutate of [
    r => r.author = "different",
    r => r.review.reviewer = "paige",
    r => r.journey.turn_id = "other",
    r => r.journey.id = "other",
    r => r.acceptance.status = "pending",
    r => r.attempts[0].trust.duplicate_effects = 1,
    r => r.attempts[0].status = "failed",
  ]) {
    const other = structuredClone(b);
    mutate(other.outcomes[0]);
    assert.equal(compareCapability(a,other).paige_contribution, "unconfirmed");
  }
});

test("a roster, workflow choice or applied skill alone never demonstrates the work", () => {
  for (const kind of ["skill","workflow"]) {
    const data = observation();
    data.focus = {kind,id:kind==="skill"?"regression-testing":"engineering_v1"};
    const e = {...data.execution[0]};
    if (kind === "skill") {
      data.execution.splice(1,0,{...e, kind:"context",tool:"skill",outcome:"applied",
        details:JSON.stringify({skill_id:data.focus.id})});
    } else {
      data.execution.unshift({...e,kind:"workflow",tool:"workflow_selected",gateway:"",model:"",
        details:JSON.stringify({source:"chat_request",template:data.focus.id})});
    }
    const report = compareCapability(null,data);
    assert.equal(report.session_view.use,kind==="skill"?"guidance_applied":"workflow_selected");
    assert.equal(report.readiness.capability,null);
    assert.equal(report.paige_contribution,"unconfirmed");
  }
});

test("J-177 flags a denied action and requests bounded recovery without retrying", () => {
  const data = observation();
  data.capability.eligible = false;
  data.authority.authorized = false;
  data.execution[3].outcome = "denied";
  data.execution[3].details = '{"error":"sensitive"}';
  const report = compareCapability(null,data);
  assert.equal(report.readiness.authority,false);
  assert.equal(report.readiness.availability,null);
  assert.equal(report.session_view.use,"unresolved_result");
  assert.ok(report.next.includes("verify_scope_or_request_owner_decision"));
  assert.ok(report.next.includes("reconcile_effects_before_retry"));
  assert.ok(report.next.includes("propose_scoped_capability_with_test_and_review"));
  assert.equal(report.paige_contribution,"unconfirmed");
  assert.doesNotMatch(JSON.stringify(report), /sensitive/);
});

test("stale, substituted, unpaired, mixed or unauthorized evidence never attributes PAIGE work", () => {
  for (const change of [
    b => b.session.process_id = "other",
    b => b.running.digest = "1234",
    b => b.running.checkpoint_ref = "stale",
    b => b.execution[1].turn_id = "other",
    b => b.execution[0].timestamp = b.observed_at + 1,
    b => b.execution[3].actor = "human",
    b => b.execution[3].kind = "plan",
    b => changeDetails(b,3,{error:"unresolved"}),
    b => changeDetails(b,3,{output_complete:false}),
    b => b.execution.pop(),
    b => b.execution.splice(2,1),
    b => changeDetails(b,1,{reported_model:"substitute"}),
    b => changeDetails(b,4,{http_status:503}),
    b => changeDetails(b,3,{workspace:{granted:false}}),
    b => b.competency.model = "other",
    b => b.authority.project_ref = "other",
    b => b.authority.consent_ref = "other",
    b => b.session.project_ref = "other",
    b => changeDetails(b,3,{workspace:{granted:"false"}}),
    b => changeDetails(b,3,{gateways:[{gateway:"omniroute",reachable:true,authenticated:true},null]}),
    b => b.authority.authorized = false,
    b => b.capability.eligible = false,
  ]) {
    const b = observation(2);
    change(b);
    assert.equal(compareCapability(observation(),b).paige_contribution,"unconfirmed",String(change));
  }
});

test("reject cross-project or cross-consent comparisons and reused evidence", () => {
  for (const change of [
    b => b.consent_ref = "other",
    b => b.project_ref = "other",
    b => b.customer = "other",
    b => b.workload = "research",
    b => b.focus.id = "other",
    b => b.observed_at = 1,
    b => b.execution[0].timestamp = 100,
    b => b.turn_id = "turn-1",
    b => b.checkpoint_ref = "checkpoint-1",
    b => b.authority.ref = b.capability.ref,
    b => b.outcomes[0].review.ref = "review-1",
  ]) {
    const b = observation(2);
    change(b);
    assert.throws(() => compareCapability(observation(),b));
  }
});

test("a short source claim can flag a mismatch without changing attribution or inventing a full revision", () => {
  const current = observation();
  const unchanged = compareCapability(null,current);
  current.reported_source = "abcd123";
  const report = compareCapability(null,current);
  assert.deepEqual(report.issues,["reported_source_mismatch"]);
  assert.equal(report.paige_contribution,unchanged.paige_contribution);
  assert.doesNotMatch(JSON.stringify(report),/abcd123/);
  delete current.running.source_revision;
  assert.equal(compareCapability(null,current).identity_observed.running_source,false);
});

function focusedResult(tool,details) {
  const current = observation();
  for (const fact of [current.focus,current.authority,current.capability,current.competency,
      current.outcomes[0].journey]) fact.id = tool;
  const [start,result] = current.execution.slice(2,4).map(e => ({...e,tool}));
  start.details = JSON.stringify({call_id:"second"});
  result.details = JSON.stringify(details);
  changeDetails(current,1,{returned_tool_calls:2});
  current.execution.splice(4,0,{...start,timestamp:103},result);
  return compareCapability(null,current);
}

test("a tool name and ok status alone do not verify an unsupported or malformed result", () => {
  for (const tool of ["read_file","run_command","write_file","other"]) {
    const report = focusedResult(tool,{complete:true,exit_code:0,readback_verified:true});
    assert.notEqual(report.session_view.use,"result_observed");
    assert.equal(report.paige_contribution,"unconfirmed");
  }
});

test("discovery results require native files and complete page evidence", () => {
  const file = {rel_path:"demo.txt",size:20};
  const page = {files:[file],examined:1,truncated:false,last_page:true,next_cursor:null,
    skipped:0,membership_sha256:"d".repeat(64)};
  assert.equal(focusedResult("list_files",page).paige_contribution,"operator_correlated");
  assert.equal(focusedResult("search_files",{...page,files:[
    {...file,lines:[1],more_lines:false,sha256:"e".repeat(64)}]}).paige_contribution,"operator_correlated");
  for (const [tool,result] of [
    ["list_files",{files:null}], ["search_files",{files:[null]}],
    ["list_files",{...page,skipped:1}], ["search_files",page],
    ["list_files",{...page,files:[null]}], ["list_files",{...page,outcome:"denied"}],
    ["list_files",{...page,truncated:true}], ["other",page],
  ]) assert.equal(focusedResult(tool,result).paige_contribution,"unconfirmed");
});

test("sentinels and proofs borrowed across roles or checkpoints cannot support a comparison", () => {
  for (const change of [
    (a,b) => a.consent_ref = b.consent_ref = "unknown",
    (a,b) => a.project_ref = b.project_ref = "Unconfirmed",
    (a,b) => b.outcomes[0].review.reviewer = "unknown",
    (a,b) => b.outcomes[0].review.ref = "pending",
    (a,b) => b.authority.ref = a.outcomes[0].review.ref.toUpperCase(),
    (a,b) => b.authority.ref = b.outcomes[0].objectives[0].verification_ref,
    (a,b) => b.outcomes[0].review.ref = a.authority.ref,
    (a,b) => b.authority.ref = b.outcomes[0].value.assumptions_ref,
    (a,b) => b.authority.ref = b.consent_ref,
    (a,b) => b.outcomes[0].independence.ref = a.outcomes[0].independence.ref,
  ]) {
    const a = observation(), b = observation(2);
    change(a,b);
    assert.throws(() => compareCapability(a,b));
  }
});

test("healthy status fields cannot override a contradictory result or malformed sequence", () => {
  for (const change of [
    b => changeDetails(b,3,{success:false,outcome:"denied"}),
    b => changeDetails(b,3,{status:"failed"}),
    b => changeDetails(b,3,{denied:true}),
    b => changeDetails(b,3,{ok:false}),
    b => changeDetails(b,3,{call_id:"other"}),
    b => b.execution.unshift({...b.execution[0],kind:"workflow",tool:"workflow_selected",gateway:"",model:"",
      details:JSON.stringify({source:"chat_request",template:"engineering_v1",success:false,error:"failed"})}),
    b => b.execution.splice(3,0,{...b.execution[2],kind:"approval",actor:"unknown",outcome:"denied"}),
    b => b.execution.splice(4,0,{...b.execution[3],kind:"workflow",tool:"validation",outcome:"failed"}),
    b => b.execution.at(-1).kind = "workflow",
    b => b.execution.at(-1).details = "not JSON",
    b => b.execution.at(-1).details = "{}",
    b => changeDetails(b,5,{rounds:2}),
    b => changeDetails(b,5,{success:false}),
    b => [1,4].forEach(i => changeDetails(b,i,{provider:" unknown "})),
    b => [1,4].forEach(i => changeDetails(b,i,{provider:"unknown"})),
    b => [1,4].forEach(i => changeDetails(b,i,{provider:"  "})),
    b => [1,4].forEach(i => changeDetails(b,i,{provider:null})),
  ]) {
    const b = observation();
    change(b);
    const report = compareCapability(null,b);
    assert.equal(report.paige_contribution,"unconfirmed");
    assert.equal(report.readiness.availability,null);
    assert.equal(report.session_view.connected_tools,null);
  }
});

test("mode and inventory require matching, meaningful observations", () => {
  const b = observation();
  changeDetails(b,3,{mode:"plan"});
  const mismatch = compareCapability(null,b);
  assert.equal(mismatch.session_view.mode,"plan");
  assert.ok(mismatch.issues.includes("mode_mismatch"));
  assert.equal(mismatch.paige_contribution,"unconfirmed");
  b.mode = "plan";
  assert.equal(compareCapability(null,b).paige_contribution,"operator_correlated");
  for (const fields of [
    {connected_tools:[null,null]}, {connected_tools:["duplicate","DUPLICATE"]},
    {workflows:["unknown"]}, {skills_installed:-1}, {authorized_repositories:[{}]},
  ]) {
    const other = observation();
    changeDetails(other,3,fields);
    const report = compareCapability(null,other);
    const [key] = Object.keys(fields);
    assert.equal(report.session_view[key],null);
    assert.ok(report.issues.includes("invalid_" + key));
    assert.equal(report.paige_contribution,"unconfirmed");
  }
});
