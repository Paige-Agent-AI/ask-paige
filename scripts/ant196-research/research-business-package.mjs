import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { verifyResearchDecisionDeck } from './research-decision-deck.mjs';
import { verifyResearchDecisionReadback } from './research-decision.mjs';
import { verifyOpportunityModelBody } from './research-opportunities.mjs';

const schema = 'research.business-package.v1';
const formats = { workbook: 'xlsx', report: 'docx', presentation: 'pptx' };
const sha = value => createHash('sha256').update(value).digest('hex');
const digest = value => sha(JSON.stringify(value));
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const identity = value => typeof value === 'string' && value.length > 0 && value.length <= 256 &&
  !/[\p{Cc}\p{Cf}]/u.test(value) && value.trim() === value;

function artifactsInWork(work, readbacks) {
  const kinds = Object.keys(formats);
  if (!Array.isArray(work.artifacts) || !Array.isArray(readbacks) ||
      work.artifacts.length !== kinds.length || readbacks.length !== kinds.length) {
    throw new TypeError('Select the verified Excel workbook, Word report and PowerPoint presentation from this Work.');
  }
  const ids = new Set();
  return kinds.map(kind => {
    const pin = work.artifacts.find(item => item?.kind === kind);
    const readback = readbacks.find(item => item?.kind === kind);
    if (!pin || !readback || pin.format !== formats[kind] || readback.format !== pin.format ||
        !identity(pin.id) || ids.has(pin.id) || !identity(pin.producerTurnId) ||
        pin.id !== readback.id || pin.producerTurnId !== readback.producerTurnId ||
        readback.access !== 'eligible' || readback.verified !== true ||
        readback.workId !== work.workId || readback.evidenceDigest !== work.evidenceDigest ||
        !isDigest(pin.artifactSha256) || !isDigest(pin.receiptSha256) ||
        !(readback.artifactBytes instanceof Uint8Array) || !readback.artifactBytes.length ||
        !(readback.receiptBytes instanceof Uint8Array) || !readback.receiptBytes.length ||
        sha(readback.artifactBytes) !== pin.artifactSha256 || sha(readback.receiptBytes) !== pin.receiptSha256) {
      throw new TypeError('A companion readback does not match the selected Work, evidence or artifact receipt.');
    }
    ids.add(pin.id);
    const { id, format, producerTurnId, artifactSha256, receiptSha256 } = pin;
    return { kind, format, id, producerTurnId, artifactSha256, receiptSha256 };
  });
}

function predecessorFor(work, previous, priorEvidence, artifacts) {
  const pin = work.previousPackageSha256 ?? null;
  if (previous === null && pin === null && priorEvidence === null) return null;
  if (!previous || !isDigest(pin)) {
    throw new TypeError('Select the exact previous package from this Work before preparing a revision.');
  }
  const { scopeSha256, ...saved } = previous;
  if (scopeSha256 !== pin || digest(saved) !== pin || saved.schema !== schema ||
      saved.workId !== work.workId || !isDigest(saved.evidenceDigest) ||
      ![work.evidenceDigest, priorEvidence].includes(saved.evidenceDigest) ||
      !Array.isArray(saved.artifacts) || saved.artifacts.length !== artifacts.length ||
      !artifacts.every(({ kind }, index) =>
        saved.artifacts[index]?.kind === kind && isDigest(saved.artifacts[index].artifactSha256))) {
    throw new TypeError('The previous package does not match this Work revision.');
  }
  const artifactOnly = saved.evidenceDigest === work.evidenceDigest;
  if (artifactOnly && artifacts.every(({ artifactSha256 }, index) =>
    saved.artifacts[index].artifactSha256 === artifactSha256)) {
    throw new TypeError('A package revision on the same evidence requires a newly verified artifact version.');
  }
  return { scopeSha256, evidenceDigest: saved.evidenceDigest,
    revision: artifactOnly ? 'artifact_only' : 'new_evidence' };
}

function verifyPresentation(outcome, body, admission, deck, artifacts, readbacks, options) {
  const companions = deck?.manifest?.companions;
  if (!Array.isArray(companions) || companions.length !== 2 ||
      new Set(companions.map(companion => companion?.kind)).size !== 2 ||
      !companions.every(companion => ['report', 'workbook'].includes(companion?.kind))) {
    throw new TypeError('The presentation must name the selected Word report and Excel workbook versions.');
  }
  const references = companions.map(companion => {
    const { id, kind, artifactSha256, receiptSha256 } = artifacts.find(item => item.kind === companion.kind);
    return { id, kind, workId: outcome.workId, evidenceDigest: outcome.digest, access: 'eligible',
      artifactSha256, receiptSha256 };
  });
  const manifestSha256 = verifyResearchDecisionDeck(outcome, body, admission, references, deck, options);
  const report = readbacks.find(item => item.kind === 'report');
  const presentation = readbacks.find(item => item.kind === 'presentation');
  if (report.manifestSha256 !== deck.manifest.citedResearchSha256 ||
      presentation.manifestSha256 !== manifestSha256 ||
      presentation.slideContentSha256 !== deck.slideContentSha256) {
    throw new TypeError('The Word or PowerPoint readback has a different cited research or slide projection.');
  }
  return { manifestSha256, slideContentSha256: deck.slideContentSha256 };
}

function verifyFinancial(outcome, grant, selection, withheldValues = []) {
  if (grant == null && selection === null) return null;
  if (!isDigest(grant) || !selection) {
    throw new TypeError('Select the exact financial comparison from this Work.');
  }
  const { selection: comparison, serializedView } = selection;
  const fields = [comparison?.metricKey, comparison?.basisKey, comparison?.periodKey, comparison?.geographyKey];
  if (Array.isArray(comparison?.recordIds) && withheldValues.some(({ recordId, fieldKey }) =>
    comparison.recordIds.includes(recordId) && fields.includes(fieldKey))) {
    throw new TypeError('The financial comparison selects an amount withheld from this Work and evidence.');
  }
  const proof = verifyResearchDecisionReadback(outcome, comparison, serializedView);
  if (proof.scopeSha256 !== grant) {
    throw new TypeError('The financial comparison does not match the selected Work scope.');
  }
  const view = JSON.parse(serializedView);
  return { scopeSha256: proof.scopeSha256, readbackSha256: sha(serializedView),
    assumption: view.assumption ?? null,
    rows: view.rows.map(({ id, title, metric, period, basis, geography, comparison, scenario }) => ({
      id, title, reported: metric, period, basis, ...(geography && { geography }), comparison,
      ...(scenario && { scenario }),
    })) };
}

function verifyOpportunity(outcome, body, admission, grant, result) {
  if (grant == null && result === null) return null;
  if (!isDigest(grant) || !result || result.outcome?.digest !== outcome.digest || !result.decision) {
    throw new TypeError('Select the exact opportunity review from this Work and evidence.');
  }
  const proof = verifyOpportunityModelBody(result, body, admission);
  if (proof.decisionDigest !== grant) {
    throw new TypeError('The opportunity review does not match the selected Work decision.');
  }
  return { decisionDigest: proof.decisionDigest, occurrence: structuredClone(result.decision.occurrence) };
}

// Work supplies independent version pins. The artifact receiver supplies raw
// bytes and its typed readback checks after rechecking each current grant.
// This projection hashes the bytes again and never grants access or writes.
export function prepareResearchBusinessPackage({
  outcome, body, admission, deck, work, readbacks, previousPackage = null,
  financial = null, opportunity = null, options,
}) {
  if (!work || !identity(work.workId) || work.workId !== outcome?.workId ||
      !isDigest(work.evidenceDigest) || work.evidenceDigest !== outcome.digest) {
    throw new TypeError('Select the committed research evidence from this Work.');
  }
  const artifacts = artifactsInWork(work, readbacks);
  const presentation = verifyPresentation(outcome, body, admission, deck, artifacts, readbacks, options);
  const predecessor = predecessorFor(work, previousPackage, deck.manifest.previousDigest, artifacts);
  const verifiedFinancial = verifyFinancial(outcome, work.financialScopeSha256, financial, options?.withheldValues);
  const verifiedOpportunity = verifyOpportunity(outcome, body, admission, work.opportunityDecisionDigest, opportunity);
  const selected = { schema, workId: work.workId, evidenceDigest: work.evidenceDigest,
    researchTurnId: deck.manifest.turnId, evidenceAssessedOn: deck.manifest.assessedOn,
    previousEvidenceDigest: deck.manifest.previousDigest,
    citedResearchSha256: deck.manifest.citedResearchSha256,
    predecessor, artifacts, presentation,
    ...(verifiedFinancial && { financial: verifiedFinancial }),
    ...(verifiedOpportunity && { opportunity: verifiedOpportunity }) };
  return { ...selected, scopeSha256: digest(selected) };
}

export function verifyResearchBusinessPackage(input, saved) {
  const expected = prepareResearchBusinessPackage(input);
  if (!isDeepStrictEqual(saved, expected)) {
    throw new TypeError('The reopened package does not match the current Work, evidence and artifact versions.');
  }
  return { workId: expected.workId, evidenceDigest: expected.evidenceDigest,
    scopeSha256: expected.scopeSha256, checkedArtifacts: expected.artifacts.length };
}
