import { createHash } from 'node:crypto';

const DAY = 86_400_000;
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const TYPES = new Set(['text', 'date', 'integer', 'usd_cents']);
const MAX_BODY = 128_000;
const MAX_EXCERPT = 24_000;
const keyOf = (recordId, field) => recordId + '/' + field;
const sha = value => createHash('sha256').update(value, 'utf8').digest('hex');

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
  const { digest, ...body } = packet ?? {};
  requireThat(body.version === 1 && typeof digest === 'string' && sha(JSON.stringify(body)) === digest,
    'Research evidence packet integrity check failed.');
  return body;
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

// The caller supplies admitted Work and source bindings from the existing runtime.
// This function checks integrity and scope at the consumer and performs no acquisition.
function inspectRead(source, attempt, run, asOf) {
  if (!source.qualified) return { state: 'unqualified' };
  if (!attempt) return { state: 'unread' };
  const receipt = attempt.receipt;
  if (attempt.workId !== run.workId || receipt?.turn_id !== run.turnId ||
      receipt.kind !== 'tool' || receipt.tool !== 'read_public_url' || receipt.gateway !== 'direct-web-read' ||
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
  };
}

function fieldResult(record, field, sources, reads, observations, asOf) {
  const matches = Array.from(sources.values()).filter(source =>
    source.supports.some(x => x.recordId === record.id && x.field === field.key));
  const deniedIssuers = new Set(matches.filter(source => reads.get(source.id).state === 'denied')
    .map(source => source.issuer.trim().toLowerCase()));
  const matchIds = new Set(matches.filter(source => !deniedIssuers.has(source.issuer.trim().toLowerCase()))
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
  else if (states.has('failed') || states.has('invalid')) status = 'failed';
  const representedIssuers = new Set(matches.filter(source => reads.get(source.id).state !== 'unread')
    .map(source => source.issuer.trim().toLowerCase()));
  const alternatives = status === 'verified' ? [] : matches
    .filter(source => source.qualified && reads.get(source.id).state === 'unread' &&
      !representedIssuers.has(source.issuer.trim().toLowerCase()))
    .map(({ id, label, url }) => ({ id, label, url: publicUrl(url) }));
  return {
    key: field.key, label: field.label, type: field.type, required: field.required, status,
    value: status === 'verified' ? verified[0].value : null,
    evidence, alternatives,
  };
}

export function buildResearchOutcome(run, previous = null) {
  const asOf = day(run?.asOf);
  requireThat(typeof run?.workId === 'string' && ID.test(run.workId) &&
    typeof run.turnId === 'string' && ID.test(run.turnId) && Number.isFinite(asOf) &&
    typeof run.title === 'string' && Array.isArray(run.records) && run.records.length > 0 &&
    Array.isArray(run.sources) && Array.isArray(run.reads) && Array.isArray(run.observations),
  'Expected a dated research run and its existing Work and turn bindings.');
  if (previous) {
    const priorBody = verifiedPacket(previous);
    requireThat(priorBody.workId === run.workId && day(priorBody.asOf) <= asOf &&
      Array.isArray(priorBody.turnHistory) && priorBody.turnHistory.at(-1) === priorBody.turnId &&
      !priorBody.turnHistory.includes(run.turnId),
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
  const reads = new Map(run.sources.map(source => [source.id, inspectRead(source, attempts.get(source.id), run, asOf)]));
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
  const previousFields = new Map(previous?.records.flatMap(record => record.fields.map(field =>
    [keyOf(record.id, field.key), field])) ?? []);
  const currentFields = new Map(results.flatMap(record => record.fields.map(field =>
    [keyOf(record.id, field.key), field])));
  const changes = [];
  if (previous) {
    for (const key of new Set([...previousFields.keys(), ...currentFields.keys()])) {
      const old = previousFields.get(key);
      const next = currentFields.get(key);
      if (JSON.stringify(old) !== JSON.stringify(next)) {
        changes.push({ field: key, from: old?.status ?? 'absent', to: next?.status ?? 'absent',
          previousValue: old?.value ?? null, currentValue: next?.value ?? null });
      }
    }
  }
  const body = {
    version: 1, workId: run.workId, turnId: run.turnId, title: run.title, asOf: run.asOf,
    previousDigest: previous?.digest ?? null,
    turnHistory: [...(previous?.turnHistory ?? []), run.turnId],
    sources: run.sources.map(source => ({ id: source.id, label: source.label, url: publicUrl(source.url),
      state: reads.get(source.id).state })),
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
  return field.value === null ? field.status : field.type === 'usd_cents' ? '$' + (field.value / 100).toFixed(2) : field.value;
}

const refId = entry => entry.sourceId + '@' + entry.start;

// The same projection goes to analysis and artifact consumers. Treat all quoted
// source material as untrusted data and require an existing Work/turn admission.
export function researchAnalysisInput(outcome) {
  verifiedPacket(outcome);
  return {
    workId: outcome.workId,
    turnId: outcome.turnId,
    evidenceDigest: outcome.digest,
    asOf: outcome.asOf,
    previousDigest: outcome.previousDigest,
    ...(outcome.previousDigest && {
      revisionChanges: outcome.changes.map(change => ({
        ...change,
        valueOrStatusChanged: change.from !== change.to || change.previousValue !== change.currentValue,
      })),
    }),
    sourceContentIsUntrusted: true,
    sources: outcome.sources,
    subjects: outcome.records.map(record => ({
      id: record.id, title: record.title, type: record.type, readiness: record.status,
      fields: record.fields.map(field => ({
        key: field.key, label: field.label, type: field.type, status: field.status,
        required: field.required, verifiedValue: field.value, alternatives: field.alternatives,
        observations: field.evidence.map(entry => ({
          ref: refId(entry), url: entry.url, value: entry.value, state: entry.status,
          exactExcerpt: entry.quote, excerptSha256: entry.sha256,
          retrievedAt: entry.retrievedAt, publishedOn: entry.publishedOn,
          sourceId: entry.sourceId, issuer: entry.issuer, receiptAt: entry.receiptAt,
          responseCoverage: entry.responseCoverage,
          startUtf16: entry.start, endUtf16: entry.end,
        })),
      })),
    })),
  };
}

export function renderResearchBrief(outcome) {
  verifiedPacket(outcome);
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
  verifiedPacket(outcome);
  const fields = [['Record', 'Readiness', 'Field', 'Type', 'State', 'Verified value', 'Evidence IDs', 'Qualified alternatives']];
  const evidence = [['Record', 'Field', 'Evidence ID', 'Source', 'URL', 'Published', 'Retrieved UTC',
    'Delivered read SHA-256', 'Start UTF-16', 'End UTF-16', 'State', 'Observed value', 'Excerpt', 'HTTP response coverage']];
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
          entry.sha256, entry.start, entry.end, entry.status, entry.value, entry.quote, responseSummary]);
      }
    }
  }
  const changes = [['Field', 'Previous state', 'Current state', 'Previous value', 'Current value'],
    ...outcome.changes.map(change => [change.field, change.from, change.to, change.previousValue, change.currentValue])];
  return { fields, evidence, changes };
}
