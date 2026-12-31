import { draftResearchSkill, verifyResearchTrial } from './workflow.mjs';
import { firstTurn, leads, fixtureGrants, fixtureRead, marketFields } from './fixtures.mjs';

const firstGrants = fixtureGrants(firstTurn);
const first = draftResearchSkill(firstTurn, leads, firstGrants);
const firstTrial = verifyResearchTrial(first.workflow, firstTurn, firstGrants, [
  fixtureRead(firstTurn, firstGrants[0], marketFields),
  fixtureRead(firstTurn, firstGrants[1], {}, { outcome: 'unavailable' }),
]);

const revisionTurn = { ...firstTurn, turnId: 'decide-fallback', asOf: '2026-12-30T05:10:00.000Z' };
const revisionGrants = fixtureGrants(revisionTurn, { webpageUnavailable: true });
const savedDraft = JSON.stringify(first.workflow);
const revision = draftResearchSkill(revisionTurn, leads, revisionGrants, JSON.parse(savedDraft));
const newPrice = { 'observed-price-cents': 3200 };
const revisionTrial = verifyResearchTrial(revision.workflow, revisionTurn, revisionGrants, [
  fixtureRead(revisionTurn, revisionGrants[0], marketFields),
  fixtureRead(revisionTurn, revisionGrants[2], newPrice),
]);

const reuseTurn = { ...firstTurn, workId: 'new-fixture-market-work', turnId: 'reuse',
  asOf: '2026-12-30T05:20:00.000Z' };
const reuseGrants = fixtureGrants(reuseTurn, { webpageUnavailable: true });
const reuseTrial = verifyResearchTrial(revision.workflow, reuseTurn, reuseGrants, [
  fixtureRead(reuseTurn, reuseGrants[0], { ...marketFields, 'demand-index': 47 }),
  fixtureRead(reuseTurn, reuseGrants[2], newPrice),
]);

console.log(JSON.stringify({
  evidenceTier: 'offline synthetic fixture',
  discovery: first.options,
  originalDraft: first.workflow,
  originalTrial: firstTrial,
  revisedDraft: revision.workflow,
  revisedTrial: revisionTrial,
  separateWorkTrial: reuseTrial,
  originalDraftUnchanged: JSON.stringify(first.workflow) === savedDraft,
}, null, 2));
