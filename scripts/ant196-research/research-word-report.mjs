import { createHash } from 'node:crypto';
import { researchAnalysisInput, verifyResearchModelBody } from './research-outcome.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');

const readinessLabels = {
  ready_for_review: 'The required findings are ready for review.',
  needs_evidence: 'Gather more evidence before making a decision.',
  deadline_passed: 'The reported deadline has passed.',
};

const gapLabels = {
  missing: 'No verified value',
  conflict: 'Sources disagree',
  stale: 'Available evidence is out of date',
  undated: 'Evidence has no confirmed publication date',
  partial: 'Available evidence is incomplete',
  denied: 'Source access was denied',
  revoked: 'Source access was revoked',
  expired: 'Source access expired',
  unavailable: 'Source was unavailable',
  failed: 'Source could not be verified',
  unknown_units: 'Units are unknown',
  incompatible_units: 'Units cannot be compared',
};

// Source text is data. Only the adapter supplies report structure and citation markers.
function plain(value) {
  return String(value).replace(/[\p{Cc}\p{Cf}\uFFFE\uFFFF]/gu, ' ')
    .replaceAll('[', '［').replaceAll(']', '］').replaceAll('://', '：//')
    .trim().replace(/^[#|\u0060]+/u, marker => '› ' + marker);
}

export function displayResearchReportField(field) {
  if (field.status !== 'verified') return gapLabels[field.status] ?? 'No verified value';
  if (field.type !== 'usd_cents') return plain(field.verifiedValue);
  const cents = BigInt(field.verifiedValue);
  return 'USD ' + (cents / 100n) + '.' + (cents % 100n).toString().padStart(2, '0');
}

function citation(observation, input, inventory, sources) {
  const { sourceId, url, excerptSha256, lineage, publishedOn } = observation;
  const source = inventory.get(sourceId);
  if (!lineage || source?.state !== 'read' || source.url !== url ||
      lineage.workId !== input.workId || lineage.consumingTurnId !== input.turnId ||
      digest(source.lineage) !== digest(lineage)) {
    throw new Error('Report citations require a verified read selected for this Work and turn.');
  }
  const id = 'src-' + digest([sourceId, url, excerptSha256, lineage.acquisitionTurnId,
    lineage.acquisitionCallId, lineage.receiptSha256]);
  sources[id] = { title: plain(source.label) + ' · published ' + publishedOn, url, sha256: excerptSha256 };
  return id;
}

// The caller supplies the selected outcome and admission from the existing Work
// dispatcher. Its artifact handler must still check current access and persist the
// projection alongside its own native creation/readback receipt.
export function prepareCitedResearch(outcome, body, admission,
  { withheldValues = [], previousEvidenceDigest = null } = {}) {
  const modelInput = verifyResearchModelBody(outcome, body, admission, withheldValues);
  const input = researchAnalysisInput(outcome, withheldValues);
  if (input.previousDigest !== previousEvidenceDigest) {
    throw new Error('The revision does not match the prior evidence selected from saved Work.');
  }
  const inventory = new Map(input.sources.map(source => [source.id, source]));
  const sources = {};
  const title = Array.from(plain(outcome.title)).slice(0, 120).join('').trim() || 'Research assessment';
  const subjects = input.subjects.map(subject => {
    const hasRequiredGap = subject.fields.some(field => field.required && field.status !== 'verified');
    const readiness = hasRequiredGap && subject.readiness === 'ready_for_review'
      ? 'needs_evidence' : subject.readiness;
    const fields = subject.fields.map(field => {
      const observations = field.observations.map(observation => ({
        ...observation,
        citationId: field.status === 'verified' && observation.state === 'verified'
          ? citation(observation, input, inventory, sources) : null,
      }));
      if (field.status === 'verified' && !observations.some(observation => observation.citationId)) {
        throw new Error('The verified finding has no admitted source citation.');
      }
      return { ...field, observations };
    });
    return { ...subject, readiness, fields };
  });
  if (!Object.keys(sources).length) {
    throw new Error('Retrieve and verify a source before creating a cited report.');
  }
  const manifest = { version: 1, title, modelInput, assessedOn: input.asOf,
    previousDigest: input.previousDigest, revisionChanges: input.revisionChanges ?? [],
    subjects, sources };
  return { sources, manifest, manifestSha256: digest(manifest) };
}

export function prepareResearchWordReport(outcome, body, admission, options) {
  const { sources, manifest, manifestSha256 } = prepareCitedResearch(outcome, body, admission, options);
  const lines = ['# ' + manifest.title,
    'Evidence assessed on ' + manifest.assessedOn + '. Dates in Sources are publication dates.'];
  for (const subject of manifest.subjects) {
    lines.push('## ' + plain(subject.title), readinessLabels[subject.readiness]);
    for (const field of subject.fields) {
      const markers = [...new Set(field.observations.map(observation => observation.citationId).filter(Boolean))]
        .map(id => '[' + id + ']');
      const text = [plain(field.label), displayResearchReportField(field)].join(' · ');
      lines.push('- ' + [text, ...markers].join(' '));
      if (field.alternatives.length) {
        lines.push('- Sources to check for ' + plain(field.label) + ' · ' +
          field.alternatives.map(source => plain(source.label)).join(', '));
      }
    }
  }
  lines.push('## Evidence record', 'Evidence version · ' + manifest.modelInput.evidenceDigest);
  if (manifest.previousDigest) lines.push('Prior evidence version · ' + manifest.previousDigest);
  lines.push('Citation record SHA-256 · ' + manifestSha256);
  const markdown = lines.join('\n') + '\n';
  if (lines.length > 49 || Buffer.byteLength(markdown, 'utf8') > 12_000) {
    throw new Error('Use a narrower research selection for this Word report.');
  }
  return { markdown, sources, manifest, manifestSha256 };
}

export function verifyResearchWordReport(outcome, body, admission, saved, options) {
  const expected = prepareResearchWordReport(outcome, body, admission, options);
  if (JSON.stringify(saved) !== JSON.stringify(expected)) {
    throw new Error('The report and citation record do not match the selected research version.');
  }
  return expected.manifestSha256;
}
