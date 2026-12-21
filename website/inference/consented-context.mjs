import { createReviewedContextReader } from './reviewed-context.mjs';

const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

// resolveTurn reads the authenticated Conversation/Work binding, including an
// explicit null for personal scope. readConsent and candidates use the verified
// issuer and subject on Accounts. inspect reads the original Knowledge-backed
// record on Memory. None of these ports accepts an identity from the composer.
export function createConsentBoundRecall({ resolveTurn, readConsent, candidates, inspect }) {
  if ([resolveTurn, readConsent, candidates, inspect].some(fn => typeof fn !== 'function')) {
    throw new Error('Incomplete Memory recall configuration');
  }
  return async function read(turn) {
    const matches = binding => binding && binding.actor === turn.actor && uuid(binding.actor) &&
      uuid(turn.turnId) && binding.turnId === turn.turnId && uuid(turn.chatId) &&
      typeof turn.session === 'string' && /^[0-9a-f]{64}$/.test(turn.session) &&
      binding.scope === turn.scope && binding.session === turn.session && binding.chat === turn.chatId &&
      binding.application === 'ask-paige' && binding.environment === 'production' &&
      binding.temporary === false && binding.purpose === 'conversation-reply' &&
      uuid(binding.organization) && uuid(binding.tenant) && binding.issuer && binding.subject &&
      (binding.workingProject === null || (typeof binding.workingProject === 'string' && binding.workingProject.length > 0));
    const binding = await resolveTurn(turn);
    if (!matches(binding)) return [];
    const eligible = choice => choice?.allowReply === true && choice.allowSave === true &&
      uuid(choice.version) && choice.actor === binding.actor && choice.tenant === binding.tenant &&
      choice.organization === binding.organization && choice.application === binding.application &&
      choice.environment === binding.environment && choice.workingProject === binding.workingProject;
    const choice = await readConsent(binding);
    if (!eligible(choice)) return [];
    async function current() {
      const fresh = await resolveTurn(turn);
      if (!matches(fresh) || ['issuer','subject','organization','tenant','workingProject'].some(k=>fresh[k]!==binding[k])) return false;
      const now = await readConsent(fresh);
      return eligible(now) && now.version === choice.version;
    }
    const rows = await candidates(binding);
    if (!Array.isArray(rows) || rows.length > 8) return [];
    const selected = new Map();
    const selections = [];
    function sourceMatches(row, item) {
      const ref = item?.review?.source_reference;
      return row && item?.status === 'present' && ref?.tenantId === binding.tenant &&
        ref.documentId === row.source_id && ref.revision === row.source_revision && ref.contentSha256 === row.source_digest;
    }
    for (const row of rows) {
      if (!row || !uuid(row.intent_id) || !uuid(row.source_id) || !Number.isSafeInteger(row.source_revision) ||
          row.source_revision < 1 || !/^[0-9a-f]{64}$/.test(row.source_digest) ||
          row.consent_version !== choice.version || selected.has(row.intent_id)) continue;
      if (!await current()) return [];
      const item = await inspect(binding, row.intent_id);
      if (!sourceMatches(row,item)) continue;
      selected.set(row.intent_id,row);
      selections.push({actor:binding.actor,tenant:binding.tenant,project:binding.workingProject,
        application:binding.application,intent:row.intent_id,memoryId:item.memoryId,updatedAt:item.updatedAt});
    }
    const reader = createReviewedContextReader({
      authorize:async()=>({...binding,version:1,project:binding.workingProject,recall:true,providerContextAllowed:true,selections}),
      current,
      inspect:async(_,intent)=>{
        const item=await inspect(binding,intent);
        return sourceMatches(selected.get(intent),item)?item:null;
      }
    });
    return reader(turn);
  };
}
