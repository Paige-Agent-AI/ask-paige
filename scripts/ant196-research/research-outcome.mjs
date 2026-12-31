import { createHash } from 'node:crypto';

const DAY = 86_400_000;
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const TYPES = new Set(['text', 'date', 'integer', 'usd_cents']);
const MAX_BODY = 128_000;
const MAX_EXCERPT = 24_000;
const MAX_MODEL_READ_DETAILS_BYTES = 24_000;
const DIRECT_READ = 'direct-web-read';
const SHA256 = /^[a-f0-9]{64}$/;
const READ_ACCESS = new Set(['eligible', 'denied', 'revoked', 'expired', 'unavailable']);
const keyOf = (recordId, field) => recordId + '/' + field;
const sha = value => createHash('sha256').update(value, 'utf8').digest('hex');
const issuerKey = issuer => issuer.trim().toLowerCase();

function requireThat(condition, message) {
  if (!condition) throw new TypeError(message);
}

function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const parsed = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? parsed : NaN;
}

function publicUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('https://') ||
      value.length > 2048 || /[\p{Cc}\p{Cf}\s\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.port || url.hash || !url.hostname.includes('.') ||
        !/[a-z]$/u.test(url.hostname) ||
        /\.(local|localhost|internal|home\.arpa|onion|invalid|test)$/u.test(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function unique(items, key, message) {
  const index = new Map();
  for (const item of items) {
    const id = key(item);
    requireThat(!index.has(id), message);
    index.set(id, item);
  }
  return index;
}

function verifiedPacket(packet) {
  let parsed;
  try {
    parsed = JSON.parse(JSON.stringify(packet));
  } catch {
    throw new TypeError('Research evidence packet integrity check failed.');
  }
  const { digest, ...body } = parsed ?? {};
  requireThat(body.version === 1 && typeof digest === 'string' && sha(JSON.stringify(body)) === digest,
    'Research evidence packet integrity check failed.');
  return parsed;
}

function parseValue(value, type) {
  if (typeof value !== 'string' || !value || value.length > 500 || /[\p{Cc}\p{Cf}]/u.test(value)) return null;
  if (type === 'text') return value;
  if (type === 'date') return Number.isFinite(day(value)) ? value : null;
  if (type === 'integer') {
    const parsed = Number(value);
    return /^(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(parsed) ? parsed : null;
  }
  const parts = /^(0|[1-9]\d*)\.(\d{2})$/.exec(value);
  if (!parts) return null;
  const cents = Number(parts[1]) * 100 + Number(parts[2]);
  return Number.isSafeInteger(cents) ? cents : null;
}

function coverageMatches(coverage, detail) {
  if (!coverage || typeof coverage !== 'object') return false;
  if (coverage.representation === 'json_text') {
    const jsonMediaType = coverage.media_type === 'application/json' ||
      (typeof coverage.media_type === 'string' &&
        /^application\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\+json$/u.test(coverage.media_type));
    if (!jsonMediaType || detail.truncated !== false || detail.body_limit !== false ||
        detail.excerpt_limit !== false || typeof detail.text !== 'string' ||
        !Number.isSafeInteger(detail.bytes) || detail.bytes <= 0 || detail.bytes > MAX_BODY ||
        coverage.body_bytes_observed !== detail.bytes || coverage.body_bytes_total !== detail.bytes ||
        Buffer.byteLength(detail.text, 'utf8') !== detail.bytes) return false;
    try {
      // Validate completeness without retaining parsed numbers. The source text
      // and its digest carry the publisher's original numeric tokens.
      JSON.parse(detail.text);
      return true;
    } catch {
      return false;
    }
  }
  const mime = new Map([
    ['text/plain', 'plain_text'],
    ['text/html', 'static_html_text'],
    ['application/xhtml+xml', 'static_html_text'],
  ]);
  if (!mime.has(coverage.media_type) || mime.get(coverage.media_type) !== coverage.representation) return false;
  return detail.body_limit
    ? detail.bytes === MAX_BODY && coverage.body_bytes_observed === MAX_BODY + 1 && coverage.body_bytes_total === null
    : coverage.body_bytes_observed === detail.bytes && coverage.body_bytes_total === detail.bytes;
}

function receivingSelection(run, receiving, sources, asOf) {
  requireThat(receiving?.workId === run.workId && receiving.turnId === run.turnId &&
    Number.isSafeInteger(receiving.consumedAtMs) && receiving.consumedAtMs >= asOf &&
    receiving.consumedAtMs < asOf + DAY && Array.isArray(receiving.selections),
  'Expected the existing receiving Work and consuming turn.');
  const selections = unique(receiving.selections, selection => selection.sourceId,
    'The receiver must select at most one attempt per source.');
  const acquisitionTurns = new Map();
  for (const selection of selections.values()) {
    const source = sources.get(selection.sourceId);
    requireThat(source && publicUrl(selection.url) === publicUrl(source.url) &&
      READ_ACCESS.has(selection.access), 'Selected read is outside the declared source or access scope.');
    if (selection.access !== 'eligible') continue;
    requireThat(selection.workId === run.workId && typeof selection.acquisitionTurnId === 'string' &&
      ID.test(selection.acquisitionTurnId) && selection.acquisitionTurnId !== run.turnId &&
      typeof selection.receiptSha256 === 'string' && SHA256.test(selection.receiptSha256) &&
      [undefined, 'failed', 'denied'].includes(selection.failureState),
    'Expected an original read receipt in the same Work.');
    const previous = acquisitionTurns.get(selection.acquisitionTurnId);
    const origin = selection.modelRead;
    if (origin === undefined) {
      requireThat(!previous, 'Expected one original direct read receipt per acquisition turn in the same Work.');
      acquisitionTurns.set(selection.acquisitionTurnId, { direct: true });
      continue;
    }
    requireThat(origin && typeof origin.callId === 'string' && origin.callId.trim() &&
      typeof origin.gateway === 'string' && origin.gateway.trim() && origin.gateway !== DIRECT_READ &&
      typeof origin.model === 'string' && origin.model.trim() &&
      typeof origin.startSha256 === 'string' && SHA256.test(origin.startSha256) &&
      typeof origin.completionSha256 === 'string' && SHA256.test(origin.completionSha256) &&
      selection.failureState === undefined && (!previous || (!previous.direct &&
      previous.gateway === origin.gateway && previous.model === origin.model &&
      previous.completionSha256 === origin.completionSha256 && !previous.calls.has(origin.callId))),
    'Expected unique original model calls from one completed acquisition turn.');
    const calls = previous?.calls ?? new Set();
    calls.add(origin.callId);
    acquisitionTurns.set(selection.acquisitionTurnId, { ...origin, calls });
  }
  return selections;
}

function modelReadMatches(attempt, receipt, selection, consumedAtMs) {
  const origin = selection.modelRead;
  const start = attempt.startReceipt;
  const end = attempt.completionReceipt;
  if (![start, receipt, end].every(event => event && event.turn_id === selection.acquisitionTurnId &&
      event.actor === 'agent' && event.gateway === origin.gateway && event.model === origin.model &&
      Number.isSafeInteger(event.timestamp) && event.timestamp > 0) ||
      start.kind !== 'tool_start' || start.tool !== 'read_public_url' || start.outcome !== 'started' ||
      receipt.outcome !== 'ok' || end.kind !== 'model_turn' || end.tool !== 'final_answer' || end.outcome !== 'complete' ||
      start.timestamp > receipt.timestamp || receipt.timestamp > end.timestamp || end.timestamp > consumedAtMs) return false;
  try {
    if (sha(JSON.stringify(start)) !== origin.startSha256 || sha(JSON.stringify(end)) !== origin.completionSha256 ||
        typeof receipt.details !== 'string' || Buffer.byteLength(receipt.details, 'utf8') > MAX_MODEL_READ_DETAILS_BYTES) return false;
    const began = JSON.parse(start.details);
    const result = JSON.parse(receipt.details);
    const returned = result?.model_read;
    const urlHash = sha(publicUrl(selection.url));
    return began?.call_id === origin.callId && began.requested_url_sha256 === urlHash &&
      returned?.call_id === origin.callId && returned.requested_url_sha256 === urlHash &&
      Number.isSafeInteger(result.retrieved_at_ms) && result.retrieved_at_ms >= start.timestamp &&
      coverageMatches(result.source_coverage, result);
  } catch {
    return false;
  }
}

function inspectSelectedRead(source, attempt, run, asOf, selection, consumedAtMs) {
  if (!source.qualified) return { state: 'unqualified' };
  if (!selection) return { state: 'unread' };
  if (selection.access !== 'eligible') return { state: selection.access };
  if (!attempt) return { state: 'unavailable' };
  if (!attempt.receipt || attempt.workId !== run.workId) return { state: 'invalid' };
  let receipt;
  try {
    const serialized = JSON.stringify(attempt.receipt);
    if (!serialized || sha(serialized) !== selection.receiptSha256) return { state: 'invalid' };
    receipt = JSON.parse(serialized);
  } catch {
    return { state: 'invalid' };
  }
  if (receipt?.timestamp > consumedAtMs || (selection.failureState && receipt?.outcome !== 'error')) {
    return { state: 'invalid' };
  }
  if (selection.modelRead && !modelReadMatches(attempt, receipt, selection, consumedAtMs)) {
    return { state: 'invalid' };
  }
  const read = inspectRead(source, { workId: attempt.workId, receipt, denied: selection.failureState === 'denied' },
    run, asOf, selection.acquisitionTurnId, selection.modelRead?.gateway);
  if (read.state === 'invalid') return read;
  return { ...read, lineage: {
    workId: run.workId, acquisitionTurnId: receipt.turn_id, consumingTurnId: run.turnId,
    route: receipt.gateway, receiptSha256: selection.receiptSha256,
    ...(selection.modelRead && { acquisitionCallId: selection.modelRead.callId, acquisitionModel: receipt.model }),
  } };
}

// The caller supplies admitted Work and source bindings from the existing runtime.
// This function checks integrity and scope at the consumer and performs no acquisition.
function inspectRead(source, attempt, run, asOf, acquisitionTurnId = run.turnId, gateway = DIRECT_READ) {
  if (!source.qualified) return { state: 'unqualified' };
  if (!attempt) return { state: 'unread' };
  const receipt = attempt.receipt;
  if (attempt.workId !== run.workId || receipt?.turn_id !== acquisitionTurnId ||
      receipt.kind !== 'tool' || receipt.tool !== 'read_public_url' || receipt.gateway !== gateway ||
      !Number.isSafeInteger(receipt.timestamp) || receipt.timestamp <= 0 ||
      receipt.timestamp >= asOf + DAY) return { state: 'invalid' };
  if (receipt.outcome === 'error') return { state: attempt.denied === true ? 'denied' : 'failed' };
  if (receipt.outcome !== 'ok' || typeof receipt.details !== 'string' ||
      receipt.details.length > 180_000) return { state: 'invalid' };
  let detail;
  try {
    detail = JSON.parse(receipt.details);
  } catch {
    return { state: 'invalid' };
  }
  if (!detail || publicUrl(detail.url) !== publicUrl(source.url) || detail.untrusted_data !== true ||
      typeof detail.text !== 'string' || !detail.text.trim() ||
      [...detail.text].length !== detail.characters || detail.characters > MAX_EXCERPT ||
      sha(detail.text) !== detail.text_sha256 || !Number.isSafeInteger(detail.bytes) ||
      Buffer.byteLength(detail.text, 'utf8') > detail.bytes || detail.bytes > MAX_BODY ||
      typeof detail.body_limit !== 'boolean' || typeof detail.excerpt_limit !== 'boolean' ||
      (detail.body_limit && detail.bytes !== MAX_BODY) ||
      (detail.body_limit || detail.excerpt_limit) !== detail.truncated ||
      !Number.isSafeInteger(detail.retrieved_at_ms) || detail.retrieved_at_ms <= 0 ||
      detail.retrieved_at_ms > receipt.timestamp ||
      (detail.source_coverage !== undefined && !coverageMatches(detail.source_coverage, detail))) {
    return { state: 'invalid' };
  }
  return {
    state: detail.truncated || detail.characters === MAX_EXCERPT ? 'partial' : 'read',
    text: detail.text,
    sha256: detail.text_sha256,
    retrievalTime: new Date(detail.retrieved_at_ms).toISOString(),
    receiptTime: new Date(receipt.timestamp).toISOString(),
    coverage: detail.source_coverage ?? null,
  };
}

function verifyObservation(observation, field, source, read, asOf) {
  if (!read.text) return null;
  const quote = observation.quote;
  const prefix = field.label + ': ';
  if (typeof quote !== 'string' || !quote.startsWith(prefix) ||
      /[\r\n]/.test(quote) || quote.length > 700) return null;
  const start = read.text.indexOf(quote);
  const end = start + quote.length;
  if (start < 0 || read.text.indexOf(quote, start + 1) >= 0 ||
      (start > 0 && read.text[start - 1] !== '\n') ||
      (end < read.text.length && !/^(?:\r?\n)/.test(read.text.slice(end)))) return null;
  const value = parseValue(quote.slice(prefix.length).trim(), field.type);
  if (value === null) return null;
  const published = day(source.publishedOn);
  let status = read.state === 'partial' ? 'partial' : 'verified';
  if (!Number.isFinite(published) || published > asOf) status = 'undated';
  else if (asOf - published > field.maxAgeDays * DAY ||
      asOf - Date.parse(read.retrievalTime) > (field.maxAgeDays + 1) * DAY) status = 'stale';
  return {
    sourceId: source.id, issuer: source.issuer, label: source.label, url: publicUrl(source.url),
    publishedOn: source.publishedOn, retrievedAt: read.retrievalTime, receiptAt: read.receiptTime,
    sha256: read.sha256, start, end, quote, value, status,
    responseCoverage: read.coverage,
    ...(read.lineage && { lineage: read.lineage }),
  };
}

function fieldResult(record, field, sources, reads, observations, asOf) {
  const matches = Array.from(sources.values()).filter(source =>
    source.supports.some(x => x.recordId === record.id && x.field === field.key));
  const deniedIssuers = new Set(matches.filter(source => reads.get(source.id).state === 'denied')
    .map(source => issuerKey(source.issuer)));
  const matchIds = new Set(matches.filter(source => !deniedIssuers.has(issuerKey(source.issuer)))
    .map(source => source.id));
  const evidence = observations.filter(obs => matchIds.has(obs.sourceId))
    .map(obs => verifyObservation(obs, field, sources.get(obs.sourceId), reads.get(obs.sourceId), asOf))
    .filter(Boolean);
  const verified = evidence.filter(entry => entry.status === 'verified');
  const values = new Set(evidence.filter(entry => entry.status === 'verified' || entry.status === 'partial')
    .map(entry => entry.value));
  const states = new Set(matches.map(source => reads.get(source.id).state));
  const evidenceStates = new Set(evidence.map(entry => entry.status));
  let status = 'missing';
  if (values.size > 1) status = 'conflict';
  else if (verified.length) status = 'verified';
  else if (evidenceStates.has('stale')) status = 'stale';
  else if (evidenceStates.has('undated')) status = 'undated';
  else if (evidenceStates.has('partial') || states.has('partial')) status = 'partial';
  else if (states.has('denied')) status = 'denied';
  else if (states.has('revoked')) status = 'revoked';
  else if (states.has('expired')) status = 'expired';
  else if (states.has('unavailable')) status = 'unavailable';
  else if (states.has('failed') || states.has('invalid')) status = 'failed';
  const representedIssuers = new Set(matches.filter(source => reads.get(source.id).state !== 'unread')
    .map(source => issuerKey(source.issuer)));
  const alternatives = status === 'verified' ? [] : matches
    .filter(source => source.qualified && reads.get(source.id).state === 'unread' &&
      !representedIssuers.has(issuerKey(source.issuer)))
    .map(({ id, label, url }) => ({ id, label, url: publicUrl(url) }));
  return {
    key: field.key, label: field.label, type: field.type, required: field.required, status,
    value: status === 'verified' ? verified[0].value : null,
    evidence, alternatives,
  };
}

function revisionValue(previous, current) {
  // Current field evidence already applies the source's scope and this field's
  // issuer denial. A readable source alone does not establish either.
  const hasCurrentSupport = previous?.evidence.some(prior => prior.status === 'verified' &&
    current?.evidence.some(entry => entry.sourceId === prior.sourceId && entry.url === prior.url &&
      issuerKey(entry.issuer) === issuerKey(prior.issuer)));
  return hasCurrentSupport ? previous.value : null;
}

// `receiving` is supplied separately by the existing Work admission boundary. It
// is an offline conformance input, never a grant created from research data.
export function buildResearchOutcome(run, previous = null, receiving = null) {
  const asOf = day(run?.asOf);
  requireThat(typeof run?.workId === 'string' && ID.test(run.workId) &&
    typeof run.turnId === 'string' && ID.test(run.turnId) && Number.isFinite(asOf) &&
    typeof run.title === 'string' && Array.isArray(run.records) && run.records.length > 0 &&
    Array.isArray(run.sources) && Array.isArray(run.reads) && Array.isArray(run.observations),
  'Expected a dated research run and its existing Work and turn bindings.');
  if (previous) {
    previous = verifiedPacket(previous);
    requireThat(previous.workId === run.workId && day(previous.asOf) <= asOf &&
      Array.isArray(previous.turnHistory) && previous.turnHistory.at(-1) === previous.turnId &&
      !previous.turnHistory.includes(run.turnId),
    'Saved revision is out of scope, not earlier than the new turn, or the turn is already in its history.');
  }
  const records = unique(run.records, x => x.id, 'Duplicate record.');
  const sources = unique(run.sources, x => x.id, 'Duplicate source.');
  const fields = new Map();
  for (const record of records.values()) {
    requireThat(typeof record.id === 'string' && ID.test(record.id) && typeof record.title === 'string' &&
      typeof record.type === 'string' && Array.isArray(record.fields) && record.fields.length > 0 &&
      record.fields.some(field => field.required), 'Each record needs at least one required field.');
    for (const field of record.fields) {
      const key = keyOf(record.id, field.key);
      requireThat(typeof field.key === 'string' && ID.test(field.key) && !fields.has(key) &&
        typeof field.label === 'string' && field.label.trim() && !/[\r\n:]/.test(field.label) &&
        TYPES.has(field.type) && typeof field.required === 'boolean' && Number.isSafeInteger(field.maxAgeDays) &&
        field.maxAgeDays >= 0 && field.maxAgeDays <= 3650, 'Invalid or duplicate field definition.');
      fields.set(key, field);
    }
  }
  for (const source of sources.values()) {
    requireThat(typeof source.id === 'string' && ID.test(source.id) && publicUrl(source.url) &&
      typeof source.issuer === 'string' && source.issuer.trim() && typeof source.label === 'string' &&
      typeof source.qualified === 'boolean' && Array.isArray(source.supports) &&
      source.supports.every(x => fields.has(keyOf(x.recordId, x.field))), 'Invalid source or field scope.');
  }
  unique(run.sources, source => publicUrl(source.url), 'Duplicate canonical source URL.');
  const attempts = unique(run.reads, x => x.sourceId, 'Multiple attempts require an explicit receiving selection.');
  requireThat(run.reads.every(read => sources.has(read.sourceId)), 'Unexpected source read.');
  const selections = receiving && receivingSelection(run, receiving, sources, asOf);
  const reads = new Map(run.sources.map(source => {
    const attempt = attempts.get(source.id);
    const read = selections
      ? inspectSelectedRead(source, attempt, run, asOf, selections.get(source.id), receiving.consumedAtMs)
      : inspectRead(source, attempt, run, asOf);
    return [source.id, read];
  }));
  const observations = new Map();
  for (const obs of run.observations) {
    const key = keyOf(obs.recordId, obs.field);
    requireThat(fields.has(key) && sources.has(obs.sourceId), 'Observation is outside the declared field or source scope.');
    if (!observations.has(key)) observations.set(key, []);
    observations.get(key).push(obs);
  }
  const results = run.records.map(record => {
    const facts = record.fields.map(field => fieldResult(record, field, sources, reads,
      observations.get(keyOf(record.id, field.key)) ?? [], asOf));
    const deadline = facts.find(field => field.key === 'deadline' && field.type === 'date' && field.status === 'verified');
    const closed = deadline && day(deadline.value) < asOf;
    const enoughEvidence = facts.filter(field => field.required).every(field => field.status === 'verified') &&
      (!deadline || day(deadline.value) > asOf);
    return { id: record.id, title: record.title, type: record.type,
      status: closed ? 'deadline_passed' : enoughEvidence ? 'ready_for_review' : 'needs_evidence', fields: facts };
  });
  const canCompare = previous && (!receiving || receiving.previousArtifactDigest === previous.digest);
  const previousFields = new Map(canCompare ? previous.records.flatMap(record => record.fields.map(field =>
    [keyOf(record.id, field.key), field])) : []);
  const currentFields = new Map(results.flatMap(record => record.fields.map(field =>
    [keyOf(record.id, field.key), field])));
  const changes = [];
  if (canCompare) {
    for (const key of new Set([...previousFields.keys(), ...currentFields.keys()])) {
      const old = previousFields.get(key);
      const next = currentFields.get(key);
      if (JSON.stringify(old) !== JSON.stringify(next)) {
        changes.push({ field: key, from: old?.status ?? 'absent', to: next?.status ?? 'absent',
          previousValue: revisionValue(old, next), currentValue: next?.value ?? null });
      }
    }
  }
  const body = {
    version: 1, workId: run.workId, turnId: run.turnId, title: run.title, asOf: run.asOf,
    previousDigest: previous?.digest ?? null,
    turnHistory: [...(previous?.turnHistory ?? []), run.turnId],
    sources: run.sources.map(source => {
      const read = reads.get(source.id);
      return { id: source.id, label: source.label, url: publicUrl(source.url), state: read.state,
        ...(read.lineage && { lineage: read.lineage }),
        ...(read.lineage && read.state === 'read' && read.coverage?.representation === 'json_text' && {
          structuredEvidence: { text: read.text, sha256: read.sha256, publishedOn: source.publishedOn,
            retrievedAt: read.retrievalTime, receiptAt: read.receiptTime, responseCoverage: read.coverage },
        }),
      };
    }),
    records: results, changes,
  };
  return { ...body, digest: sha(JSON.stringify(body)) };
}

function safeText(value) {
  return String(value).replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/[\\*_~\[\]|]/g, '\\$&').replaceAll(String.fromCharCode(96), '\\' + String.fromCharCode(96));
}

function display(field) {
  if (field.value === null) return field.status;
  if (field.type !== 'usd_cents') return field.value;
  const cents = BigInt(field.value);
  return '$' + (cents / 100n).toString() + '.' + (cents % 100n).toString().padStart(2, '0');
}

const refId = entry => (entry.lineage ? entry.lineage.acquisitionTurnId + '@' : '') + entry.sourceId + '@' + entry.start;

// The same projection goes to analysis and artifact consumers. Treat all quoted
// source material as untrusted data and require an existing Work/turn admission.
export function researchAnalysisInput(outcome, withheldValues = []) {
  outcome = verifiedPacket(outcome);
  requireThat(Array.isArray(withheldValues) && withheldValues.every(entry =>
    typeof entry?.recordId === 'string' && ID.test(entry.recordId) &&
    typeof entry.fieldKey === 'string' && ID.test(entry.fieldKey) &&
    ['incompatible_units', 'unknown_units'].includes(entry.state)),
  'Expected explicit unsupported amount representations in the research input.');
  const withheld = new Map(withheldValues.map(entry => [keyOf(entry.recordId, entry.fieldKey), entry.state]));
  requireThat(withheld.size === withheldValues.length && withheldValues.every(entry =>
    outcome.records.some(record => record.id === entry.recordId && record.fields.some(field =>
      field.key === entry.fieldKey && field.type === 'usd_cents'))),
  'Only an existing USD cents interpretation can be withheld here.');
  return {
    workId: outcome.workId,
    turnId: outcome.turnId,
    evidenceDigest: outcome.digest,
    asOf: outcome.asOf,
    previousDigest: outcome.previousDigest,
    ...(outcome.previousDigest && {
      revisionChanges: outcome.changes.map(change => {
        const restriction = withheld.get(change.field);
        return restriction ? {
          ...change, to: restriction, previousValue: null, currentValue: null,
          valueOrStatusChanged: change.from !== restriction,
        } : {
          ...change,
          valueOrStatusChanged: change.from !== change.to || change.previousValue !== change.currentValue,
        };
      }),
    }),
    sourceContentIsUntrusted: true,
    sources: outcome.sources,
    subjects: outcome.records.map(record => ({
      id: record.id, title: record.title, type: record.type, readiness: record.status,
      fields: record.fields.map(field => {
        const restriction = withheld.get(keyOf(record.id, field.key));
        return {
          key: field.key, label: field.label, type: field.type, status: restriction ?? field.status,
          required: field.required, verifiedValue: restriction ? null : field.value, alternatives: field.alternatives,
          observations: field.evidence.map(entry => ({
            ref: refId(entry), url: entry.url, value: restriction ? null : entry.value,
            state: restriction && entry.status === 'verified' ? restriction : entry.status,
            exactExcerpt: entry.quote, excerptSha256: entry.sha256,
            retrievedAt: entry.retrievedAt, publishedOn: entry.publishedOn,
            sourceId: entry.sourceId, issuer: entry.issuer, receiptAt: entry.receiptAt,
            responseCoverage: entry.responseCoverage,
            startUtf16: entry.start, endUtf16: entry.end,
            ...(entry.lineage && { lineage: entry.lineage }),
          })),
        };
      }),
    })),
  };
}

// Count current Work projections by parsed identity before checking exact bytes.
export function workDataMessages(messages, identity, isProjection) {
  return messages.filter(message => {
    if (typeof message?.content !== 'string') return false;
    let data;
    try {
      data = JSON.parse(message.content);
    } catch {
      return false;
    }
    return data?.workId === identity.workId && data.turnId === identity.turnId &&
      data.evidenceDigest === identity.evidenceDigest && isProjection(data);
  });
}

// The dispatcher supplies its own admitted hash and the final fitted body.
export function verifyResearchModelBody(outcome, serializedBody, admission, withheldValues = []) {
  requireThat(typeof serializedBody === 'string' && Number.isSafeInteger(admission?.capacityBytes) &&
    admission.capacityBytes > 0 && Buffer.byteLength(serializedBody, 'utf8') <= admission.capacityBytes,
  'The serialized model body exceeds the selected route capacity or is unavailable.');
  const body = JSON.parse(serializedBody);
  const input = researchAnalysisInput(outcome, withheldValues);
  requireThat(admission.workId === input.workId && admission.turnId === input.turnId &&
    admission.evidenceDigest === input.evidenceDigest && typeof admission.model === 'string' &&
    admission.model.length > 0 && body?.model === admission.model && Array.isArray(body.messages) &&
    sha(JSON.stringify(body.messages)) === admission.messagesSha256,
  'The final messages do not match the admitted research turn.');
  const content = JSON.stringify(input);
  const matches = workDataMessages(body.messages, input, data =>
    Array.isArray(data.subjects) && Array.isArray(data.sources));
  requireThat(matches.length === 1 && matches[0].role === 'user' && matches[0].content === content,
    'Expected one selected research data message outside system policy.');
  return { workId: input.workId, turnId: input.turnId, model: body.model, evidenceDigest: input.evidenceDigest,
    messagesSha256: admission.messagesSha256 };
}

export function renderResearchBrief(outcome) {
  outcome = verifiedPacket(outcome);
  const lines = ['# ' + safeText(outcome.title), '',
    'Synthetic engineering fixture · As of ' + outcome.asOf, ''];
  for (const record of outcome.records) {
    const decision = record.status === 'ready_for_review' ? 'Ready for review.' :
      record.status === 'deadline_passed' ? 'The reported deadline has passed.' : 'Needs evidence before proceeding.';
    lines.push('## ' + safeText(record.title), '', decision, '');
    for (const field of record.fields) {
      const refs = field.evidence.map(entry => '[' + safeText(refId(entry)) + '](<' + entry.url + '>)');
      lines.push('- **' + safeText(field.label) + '** · ' + safeText(display(field)) +
        (field.status === 'verified' && refs.length ? ' · ' +
          refs.filter((_, index) => field.evidence[index].status === 'verified').join(', ') : ''));
      for (const [index, entry] of field.evidence.entries()) {
        if (field.status === 'verified' && entry.status === 'verified') continue;
        lines.push('  - ' + safeText(display({ ...field, value: entry.value })) + ' · ' + entry.status + ' · ' + refs[index]);
      }
      if (field.alternatives.length) {
        lines.push('  Qualified alternatives · ' + field.alternatives.map(source => safeText(source.label)).join(', '));
      }
    }
    lines.push('');
  }
  if (outcome.previousDigest) lines.push('Previous evidence packet SHA-256 · ' + outcome.previousDigest, '');
  lines.push('The paired worksheet contains the exact field excerpts and delivered-read fingerprints.', '');
  lines.push('Evidence packet SHA-256 · ' + outcome.digest, '');
  return lines.join('\n');
}

export function researchWorkbookRows(outcome) {
  outcome = verifiedPacket(outcome);
  const fields = [['Record', 'Readiness', 'Field', 'Type', 'State', 'Verified value', 'Evidence IDs', 'Qualified alternatives']];
  const evidence = [['Record', 'Field', 'Evidence ID', 'Source', 'URL', 'Published', 'Retrieved UTC',
    'Delivered read SHA-256', 'Start UTF-16', 'End UTF-16', 'State', 'Observed value', 'Excerpt', 'HTTP response coverage']];
  const includesModelReads = outcome.sources.some(source => source.lineage?.acquisitionCallId);
  if (includesModelReads) evidence[0].push('Acquisition call', 'Source receipt SHA-256');
  for (const record of outcome.records) {
    for (const field of record.fields) {
      const refs = field.evidence.map(refId);
      fields.push([record.title, record.status, field.label, field.type, field.status, field.value,
        refs.join(', '), field.alternatives.map(source => source.id).join(', ')]);
      for (const [i, entry] of field.evidence.entries()) {
        const coverage = entry.responseCoverage;
        const responseSummary = coverage
          ? coverage.representation + ' · ' + coverage.body_bytes_observed + ' observed / ' +
            (coverage.body_bytes_total ?? 'unknown') + ' total bytes' : '';
        evidence.push([record.title, field.label, refs[i], entry.label, entry.url, entry.publishedOn, entry.retrievedAt,
          entry.sha256, entry.start, entry.end, entry.status, entry.value, entry.quote, responseSummary,
          ...(includesModelReads ? [entry.lineage?.acquisitionCallId ?? null, entry.lineage?.receiptSha256 ?? null] : [])]);
      }
    }
  }
  const changes = [['Field', 'Previous state', 'Current state', 'Previous value', 'Current value'],
    ...outcome.changes.map(change => [change.field, change.from, change.to, change.previousValue, change.currentValue])];
  return { fields, evidence, changes };
}

function watchFields(records) {
  return new Map(records.flatMap(record => record.fields.map(field =>
    [keyOf(record.id, field.key), { record, field }])));
}

function watchTime(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 8_640_000_000_000_000;
}

const WATCH_CONTEXT = ['basis', 'period', 'geography', 'unit'];

export function isUsdDollarUnit(value) {
  return typeof value === 'string' && /^(?:USD|U\.?S\.? dollars?)(?: per .+)?$/iu.test(value);
}

function watchSelector(key) {
  return typeof key === 'string' && key.split('/').length === 2 &&
    key.split('/').every(part => ID.test(part));
}

function watchContext(record, selection) {
  if (!selection) return null;
  const scope = WATCH_CONTEXT.map(role => [role, record.fields.find(field => field.key === selection[role + 'Key'])]);
  if (scope.some(([, field]) => field?.status !== 'verified' || field.type !== 'text')) return null;
  return Object.fromEntries(scope.map(([role, field]) => [role, field.value]));
}

function comparableWatchEvidence(previous, current, changed) {
  if (previous.record.type !== current.record.type || previous.field.type !== current.field.type ||
      previous.field.label !== current.field.label) return [];
  return previous.field.evidence.filter(old => old.status === 'verified' &&
    current.field.evidence.some(now => now.status === 'verified' && old.sourceId === now.sourceId &&
      old.url === now.url && issuerKey(old.issuer) === issuerKey(now.issuer) &&
      now.publishedOn >= old.publishedOn && (changed
        ? now.retrievedAt > old.retrievedAt && now.sha256 !== old.sha256
        : now.retrievedAt >= old.retrievedAt)));
}

function watchEvidence(entries, turnId) {
  return entries.map(entry => ({
    ref: refId(entry), consumingTurnId: turnId, acquisitionTurnId: entry.lineage?.acquisitionTurnId ?? turnId,
    sourceId: entry.sourceId, url: entry.url, ...(entry.lineage && { lineage: entry.lineage }),
    publishedOn: entry.publishedOn, retrievedAt: entry.retrievedAt, readSha256: entry.sha256,
    startUtf16: entry.start, endUtf16: entry.end,
  }));
}

function fieldReviewDay(field, maxAgeDays) {
  const expires = field.evidence.filter(entry => entry.status === 'verified').map(entry => {
    const publication = day(entry.publishedOn) + (maxAgeDays + 1) * DAY;
    const retrieval = day(entry.retrievedAt.slice(0, 10)) + (maxAgeDays + 2) * DAY;
    return Math.min(publication, retrieval);
  });
  return Math.min(...expires);
}

// Work supplies the committed occurrence, its ordering cursor, the accepted
// baseline and delivered finding IDs. This comparison neither claims work nor
// persists a cursor or sends an effect.
export function buildResearchWatchReview({
  run, receiving = null, occurrence, baseline = null,
  reviewedThroughMs = baseline?.completedAtMs ?? 0,
  trackedFields = null, comparisonContexts = [], minimumChanges = [], deliveredFindingIds = [], reportNew = false,
}) {
  const asOf = day(run?.asOf);
  requireThat(typeof occurrence?.id === 'string' && occurrence.id.length <= 200 &&
    occurrence.id.length > 0 && !/[\p{Cc}\p{Cf}\s]/u.test(occurrence.id) &&
    ['manual', 'schedule', 'event'].includes(occurrence.kind) &&
    occurrence.workId === run?.workId && occurrence.turnId === run?.turnId &&
    watchTime(occurrence.completedAtMs) && occurrence.completedAtMs >= asOf &&
    occurrence.completedAtMs < asOf + DAY &&
    (!receiving || occurrence.completedAtMs >= receiving.consumedAtMs) &&
    (reviewedThroughMs === 0 || watchTime(reviewedThroughMs)) &&
    occurrence.completedAtMs > reviewedThroughMs,
  'Expected a committed Work occurrence after the latest reviewed occurrence.');

  const previous = baseline === null ? null : verifiedPacket(baseline.outcome);
  if (previous) {
    requireThat(watchTime(baseline.completedAtMs) && baseline.completedAtMs >= day(previous.asOf) &&
      baseline.completedAtMs < day(previous.asOf) + DAY &&
      baseline.completedAtMs <= reviewedThroughMs &&
      (!receiving || receiving.previousArtifactDigest === previous.digest),
    'The selected baseline falls outside the existing Work revision.');
  }
  requireThat(Array.isArray(deliveredFindingIds) && deliveredFindingIds.every(id =>
    typeof id === 'string' && SHA256.test(id)) && typeof reportNew === 'boolean',
  'Expected delivered finding identifiers and the Work reporting preference.');

  const outcome = buildResearchOutcome(run, previous, receiving);
  requireThat(run.reads.every(({ receipt }) => !Number.isSafeInteger(receipt?.timestamp) ||
    receipt.timestamp <= occurrence.completedAtMs), 'A source receipt arrived after this Work occurrence.');
  const currentFields = watchFields(outcome.records);
  const previousFields = watchFields(previous?.records ?? []);
  const definitions = watchFields(run.records);
  requireThat(Array.isArray(comparisonContexts) && comparisonContexts.every(selection =>
    watchSelector(selection?.field) &&
    WATCH_CONTEXT.every(role => typeof selection[role + 'Key'] === 'string' &&
      ID.test(selection[role + 'Key'])) &&
    new Set(WATCH_CONTEXT.map(role => selection[role + 'Key'])).size === WATCH_CONTEXT.length),
  'Expected declared basis, period, geography and unit selectors for each comparison.');
  const contexts = unique(comparisonContexts, selection => selection.field, 'Duplicate comparison context.');
  const contextFields = new Set(comparisonContexts.flatMap(selection =>
    WATCH_CONTEXT.map(role => keyOf(selection.field.split('/')[0], selection[role + 'Key']))));
  const fieldKeys = trackedFields ?? [...new Set([...currentFields.keys(), ...previousFields.keys()])]
    .filter(key => !contextFields.has(key));
  requireThat(Array.isArray(fieldKeys) && fieldKeys.length > 0 &&
    fieldKeys.every(watchSelector) &&
    new Set(fieldKeys).size === fieldKeys.length, 'Expected distinct record and field selectors.');

  requireThat(Array.isArray(minimumChanges) && minimumChanges.every(preference =>
    fieldKeys.includes(preference?.field) && contexts.has(preference.field) &&
    ['integer', 'usd_cents'].includes((definitions.get(preference.field) ?? previousFields.get(preference.field))?.field.type) &&
    typeof preference.unit === 'string' && preference.unit.trim() !== '' &&
    Number.isSafeInteger(preference.minimum) && preference.minimum > 0),
  'Set a positive exact minimum for a tracked, comparable numeric field and its unit.');
  const minimums = unique(minimumChanges, preference => preference.field, 'Duplicate minimum for a tracked field.');
  const delivered = new Set(deliveredFindingIds);
  const notificationCandidates = [];
  const changesBelowMinimum = [];
  const suppressedFindingIds = [];
  const previouslyDelivered = [];
  const refresh = [];
  let noMaterialChange = 0;
  let nextReview = Infinity;

  for (const key of fieldKeys) {
    const present = currentFields.get(key);
    if (!present || present.field.status !== 'verified') {
      refresh.push({ field: key, reason: present?.field.status ?? 'unobserved',
        qualifiedAlternatives: present?.field.alternatives ?? [] });
      continue;
    }

    const { field, record } = present;
    nextReview = Math.min(nextReview, fieldReviewDay(field, definitions.get(key).field.maxAgeDays));
    const prior = previousFields.get(key);
    const priorVerified = prior?.field.status === 'verified';
    const contextSelection = contexts.get(key);
    const currentContext = watchContext(record, contextSelection);
    const requiresContext = field.type === 'integer' || field.type === 'usd_cents' || !!contextSelection;
    const contextMatches = !requiresContext || currentContext !== null &&
      (field.type !== 'usd_cents' || isUsdDollarUnit(currentContext.unit)) &&
      (!priorVerified || JSON.stringify(currentContext) === JSON.stringify(watchContext(prior.record, contextSelection)));
    const changed = priorVerified && prior.field.value !== field.value;
    const priorEvidence = priorVerified ? comparableWatchEvidence(prior, present, changed) : [];
    if (!contextMatches || (priorVerified && !priorEvidence.length)) {
      refresh.push({ field: key, reason: 'comparison_requires_evidence', qualifiedAlternatives: [] });
      continue;
    }
    const minimum = minimums.get(key);
    if (minimum) {
      requireThat(minimum.unit === currentContext.unit, 'The minimum change unit must match the verified comparison unit.');
    }

    const newlyVerified = !priorVerified && reportNew && record.status === 'ready_for_review';
    if (!newlyVerified && !changed) {
      if (previous && priorVerified) noMaterialChange++;
      continue;
    }

    const before = changed ? prior.field.value : null;
    const kind = changed ? 'verified_change' : 'newly_verified';
    const id = sha(JSON.stringify([run.workId, previous?.digest ?? null, key, kind, field.type,
      currentContext, before, field.value]));
    if (delivered.has(id)) {
      suppressedFindingIds.push(id);
      previouslyDelivered.push({ id, field: key });
      continue;
    }
    const finding = {
      id, kind, field: key, label: field.label, recordTitle: record.title, recordState: record.status,
      type: field.type, previousValue: before, currentValue: field.value,
      ...(currentContext && { comparisonContext: currentContext }),
      evidence: watchEvidence(field.evidence.filter(entry => entry.status === 'verified'), outcome.turnId),
      previousEvidence: changed ? watchEvidence(priorEvidence, previous.turnId) : [],
    };
    if (minimum && changed && Math.abs(field.value - before) < minimum.minimum) {
      changesBelowMinimum.push({ ...finding, minimum: minimum.minimum });
      continue;
    }
    notificationCandidates.push(finding);
  }

  const review = {
    workId: outcome.workId, turnId: outcome.turnId, asOf: outcome.asOf, evidenceDigest: outcome.digest,
    baselineDigest: previous?.digest ?? null,
    occurrence: { id: occurrence.id, kind: occurrence.kind, workId: occurrence.workId,
      turnId: occurrence.turnId, completedAtMs: occurrence.completedAtMs },
    trackedFieldCount: fieldKeys.length, noMaterialChange, notificationCandidates, suppressedFindingIds,
    previouslyDelivered, refresh,
    ...(minimums.size > 0 && { changesBelowMinimum }),
    nextEvidenceReviewOn: Number.isFinite(nextReview) ? new Date(nextReview).toISOString().slice(0, 10) : null,
    proposedBaseline: refresh.length ? 'retain_accepted_baseline' : 'complete_for_tracked_fields',
  };
  return { outcome, review, brief: renderResearchWatchBrief(outcome, review) };
}

function renderResearchWatchBrief(outcome, review) {
  const lines = ['# Research watch · ' + safeText(outcome.title), '', 'Evidence as of ' + safeText(review.asOf), ''];
  for (const finding of review.notificationCandidates) {
    const { label, recordTitle, kind, type, previousValue, currentValue, evidence, previousEvidence, comparisonContext } = finding;
    const current = display({ type, value: currentValue });
    const observation = kind === 'verified_change'
      ? display({ type, value: previousValue }) + ' → ' + current
      : current + ' · Newly verified';
    const links = evidence.map(entry => '[Current ' + safeText(entry.ref) + '](<' + entry.url + '>)');
    const priorLinks = previousEvidence.map(entry => '[Earlier ' + safeText(entry.ref) + '](<' + entry.url + '>)');
    lines.push('- **' + safeText(recordTitle) + ' · ' + safeText(label) + '** · ' +
      safeText(observation) + ' · ' + [...links, ...priorLinks].join(', '));
    if (comparisonContext) lines.push('  ' + WATCH_CONTEXT.map(role => safeText(comparisonContext[role])).join(' · '));
  }
  if (!review.notificationCandidates.length) lines.push(review.changesBelowMinimum?.length
    ? 'No new findings met the notification criteria.' : 'No new verified findings to include.');
  if (review.changesBelowMinimum?.length) {
    lines.push('', '## Verified changes below your minimum', '');
    for (const { label, recordTitle, type, previousValue, currentValue, minimum, evidence, previousEvidence,
      comparisonContext } of review.changesBelowMinimum) {
      const value = amount => display({ type, value: amount });
      const sources = [...previousEvidence, ...evidence]
        .map(entry => '[' + safeText(entry.ref) + '](<' + entry.url + '>)');
      lines.push('- ' + safeText(recordTitle) + ' · ' + safeText(label) + ' · ' +
        safeText(value(previousValue)) + ' → ' + safeText(value(currentValue)) +
        ' · Minimum change ' + safeText(value(minimum)) + ' · ' + WATCH_CONTEXT.map(role =>
          safeText(comparisonContext[role])).join(' · ') + ' · ' + sources.join(', '));
    }
  }
  if (review.refresh.length) {
    lines.push('', '## Evidence to refresh', '');
    for (const field of review.refresh) {
      lines.push('- ' + safeText(field.field) + ' · ' + safeText(field.reason.replaceAll('_', ' ')));
    }
  }
  if (review.nextEvidenceReviewOn) lines.push('', 'Next freshness review · ' + safeText(review.nextEvidenceReviewOn));
  lines.push('', 'Evidence packet SHA-256 · ' + outcome.digest, '');
  return lines.join('\n');
}

export { safeText as safeResearchText, display as displayResearchField };
