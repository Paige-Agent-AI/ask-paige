import { createHash } from 'node:crypto';
import {
  buildResearchWatchReview, displayResearchField, isUsdDollarUnit, researchAnalysisInput,
  safeResearchText, verifyResearchModelBody, workDataMessages,
} from './research-outcome.mjs';

const DAY = 86_400_000;
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const DIMENSIONS = ['basis', 'period', 'geography', 'unit'];
const PRIORITIES = ['urgency', 'relevance', 'value'];
const sha = value => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
const id = value => typeof value === 'string' && ID.test(value);
const text = value => typeof value === 'string' && !!value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value);
const verified = field => field?.status === 'verified';

function requireThat(condition, message) {
  if (!condition) throw new TypeError(message);
}

function selectObjective(objective, input) {
  requireThat(objective?.workId === input.workId && objective.turnId === input.turnId &&
    id(objective.id) && text(objective.goal) && objective.goal.length <= 500 &&
    Array.isArray(objective.priority) && objective.priority.length > 0 &&
    new Set(objective.priority).size === objective.priority.length &&
    objective.priority.every(dimension => PRIORITIES.includes(dimension)),
  'Expected the current Work objective and its ordered priorities.');

  const { requirements = [], preferences = [], deadline = null, value = null } = objective;
  for (const criteria of [requirements, preferences]) {
    requireThat(Array.isArray(criteria) && criteria.every(rule => id(rule?.field) &&
      Array.isArray(rule.anyOf) && rule.anyOf.length > 0 && rule.anyOf.every(text)) &&
      new Set(criteria.map(rule => rule.field)).size === criteria.length,
    'Expected distinct objective fields and expected text values.');
  }
  requireThat((!objective.priority.includes('relevance') || preferences.length > 0) &&
    (!objective.priority.includes('urgency') || deadline !== null) &&
    (!objective.priority.includes('value') || value !== null),
  'Each selected priority needs an objective preference, deadline or value basis.');
  if (deadline) {
    requireThat(id(deadline.field) && Number.isSafeInteger(deadline.reviewWithinDays) &&
      deadline.reviewWithinDays >= 0, 'Expected the closing-date field and the customer review window.');
  }
  if (value) {
    requireThat(id(value.field) && ['usd_cents', 'integer'].includes(value.type) &&
      ['higher', 'lower'].includes(value.direction) && DIMENSIONS.every(role =>
        id(value[role]?.field) && text(value[role]?.equals)) &&
      new Set([value.field, ...DIMENSIONS.map(role => value[role].field)]).size === DIMENSIONS.length + 1,
    'Expected a value proxy with its verified basis, period, geography and unit.');
  }
  const scope = {
    id: objective.id, goal: objective.goal, priority: [...objective.priority],
    requirements: requirements.map(({ field, anyOf }) => ({ field, anyOf: [...anyOf] })),
    preferences: preferences.map(({ field, anyOf }) => ({ field, anyOf: [...anyOf] })),
    deadline: deadline ? { field: deadline.field, reviewWithinDays: deadline.reviewWithinDays } : null,
    value: value ? {
      field: value.field, type: value.type, direction: value.direction,
      ...Object.fromEntries(DIMENSIONS.map(role => [role, { field: value[role].field, equals: value[role].equals }])),
    } : null,
  };
  return scope;
}

function fieldProof(fields, key) {
  const field = fields.get(key);
  return {
    key, label: field?.label ?? key, type: field?.type ?? null, state: field?.status ?? 'missing',
    value: verified(field) ? field.verifiedValue : null,
    evidence: (verified(field) ? field.observations : []).filter(entry => entry.state === 'verified').map(entry => ({
      ref: entry.ref, url: entry.url, publishedOn: entry.publishedOn, retrievedAt: entry.retrievedAt,
      readSha256: entry.excerptSha256, startUtf16: entry.startUtf16, endUtf16: entry.endUtf16,
      exactExcerpt: entry.exactExcerpt,
      ...(entry.lineage && { lineage: entry.lineage }),
    })),
  };
}

function assessRules(fields, rules) {
  return rules.map(rule => {
    const proof = fieldProof(fields, rule.field);
    const incompatible = proof.state === 'verified' && !['text', 'date'].includes(proof.type);
    const state = proof.state === 'verified' && !incompatible
      ? (rule.anyOf.includes(proof.value) ? 'match' : 'mismatch') : 'unknown';
    return incompatible ? {
      proof: { ...proof, state: 'incompatible_type', value: null }, state, reason: 'incompatible_type',
    } : { proof, state };
  });
}

function assessDeadline(fields, rule, asOf) {
  if (!rule) return { state: 'not_selected', days: null, proof: null };
  const proof = fieldProof(fields, rule.field);
  if (proof.state !== 'verified' || proof.type !== 'date') {
    if (proof.state !== 'verified') return { state: 'unknown', days: null, proof };
    return { state: 'unknown', days: null, reason: 'incompatible_type',
      proof: { ...proof, state: 'incompatible_type', value: null } };
  }
  const days = (Date.parse(proof.value + 'T00:00:00Z') - Date.parse(asOf + 'T00:00:00Z')) / DAY;
  const state = days < 0 ? 'passed' : days === 0 ? 'same_day_confirmation' :
    days <= rule.reviewWithinDays ? 'within_window' : 'later';
  return { state, days, proof };
}

function confirmsUsdDollars(proof) {
  return proof.state === 'verified' && proof.type === 'text' && isUsdDollarUnit(proof.value);
}

function assessValue(fields, rule) {
  if (!rule) return { state: 'not_selected', comparableValue: null, proof: null, context: null };
  const proof = fieldProof(fields, rule.field);
  const context = Object.fromEntries(DIMENSIONS.map(role => [role, fieldProof(fields, rule[role].field)]));
  if (proof.state === 'verified' && proof.type === 'usd_cents' && !confirmsUsdDollars(context.unit)) {
    const state = context.unit.state === 'verified' ? 'incompatible_units' : 'unknown_units';
    return { state, comparableValue: null, proof: { ...proof, state, value: null }, context };
  }
  const available = proof.state === 'verified' && proof.type === rule.type &&
    Number.isSafeInteger(proof.value) && DIMENSIONS.every(role =>
      context[role].state === 'verified' && ['text', 'date'].includes(context[role].type));
  const comparable = available && DIMENSIONS.every(role => context[role].value === rule[role].equals);
  return {
    state: comparable ? 'comparable' : available ? 'different_basis' : 'unknown',
    comparableValue: comparable ? proof.value : null, proof, context,
  };
}

function deliveryReferences(watchInputs, deliveryHistory) {
  requireThat(Array.isArray(deliveryHistory), 'Expected Work-owned prior delivery receipts.');
  const history = new Map();
  for (const reference of deliveryHistory) {
    requireThat(reference?.workId === watchInputs.run?.workId &&
      typeof reference.findingId === 'string' && DIGEST.test(reference.findingId) &&
      typeof reference.field === 'string' && reference.field.split('/').length === 2 &&
      reference.field.split('/').every(id) && text(reference.receiptId) && reference.receiptId.length <= 200 &&
      Number.isSafeInteger(reference.deliveredAtMs) && reference.deliveredAtMs > 0 &&
      reference.deliveredAtMs <= watchInputs.occurrence?.completedAtMs &&
      !history.has(reference.findingId), 'A prior delivery receipt does not match this Work and occurrence.');
    history.set(reference.findingId, { id: reference.findingId, field: reference.field,
      receiptId: reference.receiptId, deliveredAtMs: reference.deliveredAtMs });
  }
  return history;
}

function reviewContext(review, history, recordId) {
  const belongs = entry => entry.field.startsWith(recordId + '/');
  const changesBelowMinimum = review.changesBelowMinimum?.filter(belongs);
  const delivered = new Map([...history.values()].filter(belongs).map(entry => [entry.id, entry]));
  for (const entry of review.previouslyDelivered.filter(belongs)) {
    if (!delivered.has(entry.id)) delivered.set(entry.id, entry);
  }
  return {
    currentFindings: review.notificationCandidates.filter(belongs),
    previousDeliveries: [...delivered.values()],
    unresolved: review.refresh.filter(belongs),
    ...(changesBelowMinimum?.length && { changesBelowMinimum }),
  };
}

function evaluateSubject(subject, objective, watch, history, asOf) {
  const fields = new Map(subject.fields.map(field => [field.key, field]));
  const requirements = assessRules(fields, objective.requirements);
  const preferences = assessRules(fields, objective.preferences);
  const deadline = assessDeadline(fields, objective.deadline, asOf);
  const value = assessValue(fields, objective.value);
  const findings = reviewContext(watch, history, subject.id);
  const unresolvedFields = new Map(subject.fields.filter(field => field.required && !verified(field))
    .map(field => [field.key, field.status]));
  for (const rule of requirements.filter(rule => rule.state === 'unknown')) {
    unresolvedFields.set(rule.proof.key, rule.reason ?? rule.proof.state);
  }
  if (deadline.state === 'unknown' || deadline.state === 'same_day_confirmation') {
    unresolvedFields.set(objective.deadline.field, deadline.reason ??
      (deadline.state === 'same_day_confirmation' ? deadline.state : deadline.proof.state));
  }

  let state = 'review';
  if (subject.readiness === 'deadline_passed' || deadline.state === 'passed') state = 'closed';
  else if (requirements.some(rule => rule.state === 'mismatch')) state = 'outside_objective';
  else if (unresolvedFields.size || subject.readiness !== 'ready_for_review') state = 'verify_first';

  return {
    id: subject.id, title: subject.title, type: subject.type, state,
    requirements, preferences, deadline, value, ...findings,
    matchedPreferences: preferences.filter(rule => rule.state === 'match').length,
    unknownPreferences: preferences.filter(rule => rule.state === 'unknown').length,
    proposedAssignment: state === 'review' ? {
      kind: 'prepare_decision',
      title: 'Prepare a pursuit decision for ' + subject.title,
      nextStep: 'Review the original instructions, estimate the effort and identify the decision owner.',
      fields: [],
    } : state === 'verify_first' ? {
      kind: 'verify_prerequisites',
      title: 'Verify the prerequisites for ' + subject.title,
      nextStep: 'Confirm the listed evidence gaps against an authorized original source before ranking for action.',
      fields: [...unresolvedFields].map(([key, state]) => ({ key, state, alternatives: fields.get(key)?.alternatives ?? [] })),
    } : null,
  };
}

function priorityDifference(left, right, scope) {
  for (const dimension of scope.priority) {
    let difference = 0;
    if (dimension === 'urgency') {
      difference = (left.deadline.days ?? Infinity) - (right.deadline.days ?? Infinity);
    } else if (dimension === 'relevance') {
      difference = right.matchedPreferences - left.matchedPreferences ||
        left.unknownPreferences - right.unknownPreferences;
    } else {
      const a = left.value.comparableValue;
      const b = right.value.comparableValue;
      difference = Number(a === null) - Number(b === null);
      if (a !== null && b !== null) difference = scope.value.direction === 'higher' ? b - a : a - b;
    }
    if (difference) return Math.sign(difference);
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

// This consumes the already admitted Work inputs to the existing research watch.
// It does not acquire sources, change Watch state or execute a recommendation.
export function prepareOpportunityReview(watchInputs, objective, deliveryHistory = []) {
  const history = deliveryReferences(watchInputs, deliveryHistory);
  const delivered = watchInputs.deliveredFindingIds ?? [];
  requireThat(Array.isArray(delivered), 'Expected Work-owned delivered finding identifiers.');
  const { outcome, review: watch } = buildResearchWatchReview({
    ...watchInputs, deliveredFindingIds: [...new Set([...delivered, ...history.keys()])],
  });
  requireThat(watch.previouslyDelivered.every(entry =>
    !history.has(entry.id) || history.get(entry.id).field === entry.field),
  'A historical delivery reference identifies a different finding field.');
  const input = researchAnalysisInput(outcome);
  const scope = selectObjective(objective, input);
  const all = input.subjects.map(subject => evaluateSubject(subject, scope, watch, history, input.asOf));
  const ranked = all.filter(row => row.state === 'review').sort((a, b) => priorityDifference(a, b, scope));
  const rows = [
    ...ranked.map((row, index) => ({ ...row, rank: index + 1 })),
    ...all.filter(row => row.state !== 'review').map(row => ({ ...row, rank: null })),
  ];
  const withheldValues = rows.filter(row => ['incompatible_units', 'unknown_units'].includes(row.value.state))
    .map(row => ({ recordId: row.id, fieldKey: row.value.proof.key, state: row.value.state }));
  const data = {
    schema: 'research.opportunity-review.v1', workId: input.workId, turnId: input.turnId, asOf: input.asOf,
    evidenceDigest: input.evidenceDigest, previousDigest: input.previousDigest,
    occurrence: watch.occurrence, scope, rows, sourceContentIsUntrusted: true,
    ...(withheldValues.length && { withheldValues }),
  };
  const decision = { ...data, digest: sha(data) };
  return { outcome, decision, brief: renderOpportunityBrief(decision), worksheets: opportunityWorkbookRows(decision) };
}

function cited(proof, version = '') {
  return (proof?.evidence ?? []).map(entry =>
    '[' + (version ? version + ' ' + safeResearchText(entry.retrievedAt) + ' · ' : '') +
    safeResearchText(entry.ref) + '](<' + entry.url + '>)').join(', ');
}

function renderOpportunityBrief(decision) {
  const lines = ['# Opportunity review', '', safeResearchText(decision.scope.goal), '',
    'Evidence as of ' + decision.asOf,
    'Priority order · ' + decision.scope.priority.join(' → '), ''];
  for (const row of decision.rows) {
    lines.push('## ' + safeResearchText(row.title), '');
    if (row.rank !== null) lines.push('Priority ' + row.rank + ' · Review before committing resources.');
    if (row.state === 'closed') lines.push('Closed on the verified evidence.');
    if (row.state === 'outside_objective') lines.push('An observed requirement differs from the Work objective.');
    if (row.state === 'verify_first') lines.push('Verify the unresolved prerequisites.');
    for (const rule of [...row.requirements, ...row.preferences]) {
      const value = rule.proof.value === null ? rule.proof.state : rule.proof.value;
      lines.push('- ' + safeResearchText(rule.proof.label) + ' · ' + safeResearchText(value) +
        ' · ' + rule.state + (cited(rule.proof) ? ' · ' + cited(rule.proof) : ''));
    }
    if (row.deadline.proof) {
      const closing = row.deadline.reason === 'incompatible_type' ? 'Incompatible evidence type' :
        row.deadline.proof.value ?? row.deadline.proof.state;
      lines.push('- Closing date · ' + safeResearchText(closing) +
        (row.deadline.state === 'same_day_confirmation' ? ' · Verify the exact local cutoff today.' : '') +
        (cited(row.deadline.proof) ? ' · ' + cited(row.deadline.proof) : ''));
    }
    if (row.value.comparableValue !== null) {
      const value = displayResearchField({ type: row.value.proof.type, value: row.value.comparableValue });
      lines.push('- ' + safeResearchText(row.value.proof.label) + ' · ' + safeResearchText(value) + ' · ' +
        DIMENSIONS.map(role => safeResearchText(row.value.context[role].value)).join(' · ') +
        (cited(row.value.proof) ? ' · ' + cited(row.value.proof) : ''));
    } else if (row.value.state === 'incompatible_units' || row.value.state === 'unknown_units') {
      lines.push('- Verify the original currency and amount unit before using this figure.');
    } else if (row.value.proof) {
      lines.push('- Verify a like-for-like value measure before using it to rank this opportunity.');
    }
    lines.push('- Current findings · ' + row.currentFindings.length +
      ' · Previously delivered · ' + row.previousDeliveries.length +
      ' · Unresolved watch fields · ' + row.unresolved.length);
    if (row.changesBelowMinimum) {
      lines.push('', '### Verified changes below your notification minimum', '');
      for (const change of row.changesBelowMinimum) {
        const value = amount => safeResearchText(displayResearchField({ type: change.type, value: amount }));
        lines.push('- ' + safeResearchText(change.label) + ' · ' + value(change.previousValue) +
          ' → ' + value(change.currentValue) + ' · Minimum change ' + value(change.minimum) + ' · ' +
          DIMENSIONS.map(role => safeResearchText(change.comparisonContext[role])).join(' · ') + ' · ' +
          cited({ evidence: change.previousEvidence }, 'Earlier') + ', ' + cited(change, 'Current'));
      }
      lines.push('');
    }
    for (const field of row.proposedAssignment?.fields ?? []) {
      lines.push('- Recheck ' + safeResearchText(field.key) + ' · ' + safeResearchText(field.state.replaceAll('_', ' ')));
    }
    if (row.proposedAssignment) lines.push('- Proposed next work · ' + safeResearchText(row.proposedAssignment.nextStep));
    lines.push('');
  }
  lines.push('Evidence packet SHA-256 · ' + decision.evidenceDigest, 'Decision SHA-256 · ' + decision.digest, '');
  return lines.join('\n');
}

function opportunityWorkbookRows(decision) {
  const priorities = [['Rank', 'Opportunity', 'Review state', 'Closing date', 'Days remaining',
    'Matched preferences', 'Unknown preferences', 'Comparable value (stored)', 'Stored units',
    'Comparable value (display)', 'Comparison units', 'Value status',
    'Current findings', 'Previously delivered', 'Unresolved', 'Proposed next work']];
  const evidence = [['Opportunity', 'Field', 'State', 'Field type', 'Verified value', 'Reference', 'Source URL',
    'Published', 'Retrieved UTC', 'Original read SHA-256', 'Exact source excerpt']];
  const assignments = [['Opportunity', 'Proposed assignment', 'Next action', 'Unresolved fields']];
  const watchChanges = [['Opportunity', 'Field', 'Finding ID', 'Evidence version', 'Amount (stored)', 'Stored units',
    'Minimum change (stored)', 'Comparison basis', 'Reporting period', 'Geography', 'Comparison unit', 'Reference',
    'Source URL', 'Published', 'Retrieved UTC', 'Original read SHA-256', 'Acquisition turn', 'Consuming turn',
    'Excerpt start (UTF-16)', 'Excerpt end (UTF-16)', 'Amount (exact display)', 'Minimum change (exact display)']];
  for (const row of decision.rows) {
    priorities.push([row.rank, row.title, row.state,
      row.deadline.days === null ? null : row.deadline.proof.value, row.deadline.days,
      row.matchedPreferences, row.unknownPreferences, row.value.comparableValue,
      row.value.comparableValue === null ? null :
        row.value.proof.type === 'usd_cents' ? 'USD cents' : row.value.context.unit.value,
      row.value.comparableValue === null ? null :
        displayResearchField({ type: row.value.proof.type, value: row.value.comparableValue }),
      row.value.comparableValue === null ? null : row.value.context.unit.value, row.value.state,
      row.currentFindings.length, row.previousDeliveries.length, row.unresolved.length,
      row.proposedAssignment?.kind ?? null]);
    if (row.proposedAssignment) assignments.push([row.title, row.proposedAssignment.title,
      row.proposedAssignment.nextStep, row.proposedAssignment.fields.map(field => field.key).join(', ')]);
    const proofs = [...row.requirements, ...row.preferences].map(rule => rule.proof);
    if (row.deadline.proof) proofs.push(row.deadline.proof);
    if (row.value.proof) proofs.push(row.value.proof, ...Object.values(row.value.context));
    for (const proof of new Map(proofs.map(proof => [proof.key, proof])).values()) {
      if (!proof.evidence.length) evidence.push([row.title, proof.label, proof.state, proof.type,
        proof.value, null, null, null, null, null, null]);
      for (const entry of proof.evidence) {
        evidence.push([row.title, proof.label, proof.state, proof.type, proof.value, entry.ref, entry.url,
          entry.publishedOn, entry.retrievedAt, entry.readSha256, entry.exactExcerpt]);
      }
    }
    for (const change of row.changesBelowMinimum ?? []) {
      const { basis, period, geography, unit } = change.comparisonContext;
      const storedUnit = change.type === 'usd_cents' ? 'USD cents' : unit;
      for (const [version, amount, sources] of [
        ['Earlier', change.previousValue, change.previousEvidence],
        ['Current', change.currentValue, change.evidence],
      ]) {
        for (const entry of sources) {
          watchChanges.push([row.title, change.label, change.id, version, amount, storedUnit, change.minimum,
            basis, period, geography, unit, entry.ref, entry.url, entry.publishedOn, entry.retrievedAt,
            entry.readSha256, entry.acquisitionTurnId, entry.consumingTurnId, entry.startUtf16, entry.endUtf16,
            String(displayResearchField({ type: change.type, value: amount })),
            String(displayResearchField({ type: change.type, value: change.minimum }))]);
        }
      }
    }
  }
  return { priorities, evidence, assignments, ...(watchChanges.length > 1 && { watchChanges }) };
}

export function opportunityResearchInput(result) {
  return researchAnalysisInput(result.outcome, result.decision.withheldValues ?? []);
}

// The receiver supplies its native post-fit message hash and the admitted
// review digest. This verifier exercises the exact body format without a send.
export function verifyOpportunityModelBody(result, serializedBody, admission) {
  const { digest, ...data } = result.decision;
  requireThat(digest === sha(data) && digest === admission?.decisionDigest &&
    data.workId === admission.workId && data.turnId === admission.turnId && data.evidenceDigest === admission.evidenceDigest,
  'The decision view does not match the admitted evidence and Work.');
  const proof = verifyResearchModelBody(result.outcome, serializedBody, admission, data.withheldValues ?? []);
  const content = JSON.stringify(result.decision);
  const matches = workDataMessages(JSON.parse(serializedBody).messages, data, entry => entry.schema === data.schema);
  requireThat(matches.length === 1 && matches[0].role === 'user' && matches[0].content === content,
    'Expected one admitted decision message outside system policy.');
  return { ...proof, decisionDigest: digest };
}
