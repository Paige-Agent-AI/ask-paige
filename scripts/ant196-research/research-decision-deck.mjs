import { createHash } from 'node:crypto';
import { displayResearchReportField, prepareCitedResearch } from './research-word-report.mjs';

const SHA256 = /^[0-9a-f]{64}$/;
const digest = value => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
const noteData = value => JSON.stringify(value).replace(/[\uFFFE\uFFFF]/gu,
  character => '\\u' + character.codePointAt(0).toString(16));
const names = { report: 'Cited Word report', workbook: 'Analytical Excel workbook' };

const readiness = {
  ready_for_review: 'Review the verified findings',
  needs_evidence: 'Resolve evidence gaps before deciding',
  deadline_passed: 'The reported deadline has passed',
};

function titleText(value, limit) {
  const characters = Array.from(value.replace(/[\p{Cc}\p{Cf}\uFFFE\uFFFF]/gu, ' ').trim());
  return characters.length <= limit ? characters.join('') : characters.slice(0, limit - 1).join('').trimEnd() + '…';
}

function companionsFor(research, workArtifacts) {
  if (!Array.isArray(workArtifacts)) throw new Error('Select the companion files from existing Work.');
  const distinct = new Set();
  return workArtifacts.map(artifact => {
    if (!Object.hasOwn(names, artifact?.kind) || distinct.has(artifact.kind) ||
        artifact.access !== 'eligible' || artifact.workId !== research.workId ||
        artifact.evidenceDigest !== research.evidenceDigest ||
        !SHA256.test(artifact.artifactSha256 ?? '') || !SHA256.test(artifact.receiptSha256 ?? '') ||
        typeof artifact.id !== 'string' || !artifact.id.trim()) {
      throw new Error('The companion file does not match this selected Work and evidence version.');
    }
    distinct.add(artifact.kind);
    const { id, kind, workId, evidenceDigest, artifactSha256, receiptSha256 } = artifact;
    return { id, kind, workId, evidenceDigest, artifactSha256, receiptSha256 };
  });
}

function citationsFor(field, sources) {
  const byCitation = new Map();
  for (const observation of field.observations) {
    if (!observation.citationId) continue;
    const source = sources[observation.citationId];
    byCitation.set(observation.citationId, {
      label: titleText(observation.issuer, 36), url: source.url,
    });
  }
  return [...byCitation.values()];
}

// This consumes the dispatcher admission and artifact references resolved by
// existing Work with current access. The authoring receiver re-verifies package
// bytes under those grants.
export function prepareResearchDecisionDeck(outcome, body, admission, workArtifacts = [], options) {
  const report = prepareCitedResearch(outcome, body, admission, options);
  const { modelInput, assessedOn, previousDigest, subjects } = report.manifest;
  const companions = companionsFor(modelInput, workArtifacts);
  const manifest = { version: 1, workId: modelInput.workId, turnId: modelInput.turnId,
    evidenceDigest: modelInput.evidenceDigest, previousDigest, assessedOn, companions,
    citedResearchSha256: report.manifestSha256, citedResearch: report.manifest };
  const manifestSha256 = digest(manifest);
  const versionNotes = [
    'Evidence assessed on ' + assessedOn,
    'Evidence version ' + manifest.evidenceDigest,
    ...(previousDigest ? ['Prior evidence version ' + previousDigest] : []),
    'Presentation citation record SHA-256 ' + manifestSha256,
    'Word citation record SHA-256 ' + manifest.citedResearchSha256,
  ].join('\n');
  const slides = [{
    title: titleText(report.manifest.title, 94), subtitle: 'Research briefing · Evidence assessed ' + assessedOn,
    rows: [], notes: versionNotes,
  }];
  for (const subject of subjects) {
    for (let offset = 0; offset < subject.fields.length; offset += 4) {
      const fields = subject.fields.slice(offset, offset + 4);
      const rows = fields.map(field => ({
        label: titleText(field.label, 64), value: titleText(displayResearchReportField(field), 132),
        citations: citationsFor(field, report.sources),
      }));
      const facts = fields.map(field => noteData({
        key: field.key, label: field.label, type: field.type, verifiedValue: field.verifiedValue,
        required: field.required, status: field.status, observations: field.observations
          .filter(entry => entry.citationId).map(({ citationId, ref, lineage, publishedOn, retrievedAt }) =>
            ({ citationId, ref, lineage, publishedOn, retrievedAt })),
      }));
      const page = Math.floor(offset / 4) + 1;
      slides.push({ title: titleText(subject.title, 88),
        subtitle: readiness[subject.readiness] + (subject.fields.length > 4 ? ' · Findings ' + page : ''),
        rows, notes: [versionNotes, ...facts].join('\n') });
    }
  }
  if (companions.length > 0) {
    slides.push({
      title: 'Supporting analysis', subtitle: 'Companion files for this evidence version',
      rows: companions.map(artifact => ({ label: names[artifact.kind], value: 'Selected from the same Work',
        citations: [] })),
      notes: [versionNotes, ...companions.map(noteData)].join('\n'),
    });
  }
  const slideContentSha256 = digest(slides);
  return { slides, manifest, manifestSha256, slideContentSha256 };
}

export function verifyResearchDecisionDeck(outcome, body, admission, workArtifacts, saved, options) {
  const expected = prepareResearchDecisionDeck(outcome, body, admission, workArtifacts, options);
  if (JSON.stringify(saved) !== JSON.stringify(expected)) {
    throw new Error('The presentation does not match the admitted research and companion versions.');
  }
  return expected.manifestSha256;
}
