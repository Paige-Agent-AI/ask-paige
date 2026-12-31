import { createHash } from 'node:crypto';

export const firstTurn = {
  purposeId: 'evaluate-service-market',
  workId: 'fixture-market-work',
  turnId: 'fixture-discovery',
  asOf: '2026-12-30T05:00:00.000Z',
  dataClass: 'public',
  fields: [
    { id: 'buyer-segment', type: 'text' },
    { id: 'demand-index', type: 'integer' },
    { id: 'observed-price-cents', type: 'integer' },
  ],
};

export const leads = [
  { resourceId: 'market-public-dataset', kind: 'dataset', operation: 'read',
    fields: ['buyer-segment', 'demand-index'] },
  { resourceId: 'public-offer-page', kind: 'website', operation: 'read',
    fields: ['observed-price-cents'] },
  { resourceId: 'public-price-api', kind: 'api', operation: 'read',
    fields: ['observed-price-cents'] },
  { resourceId: 'market-mcp-candidate', kind: 'mcp', operation: 'read',
    fields: firstTurn.fields.map(field => field.id) },
  { resourceId: 'workspace-crm-candidate', kind: 'database', operation: 'read',
    fields: ['buyer-segment'] },
  { resourceId: 'archived-offer-document', kind: 'document', operation: 'read',
    fields: ['observed-price-cents'] },
];

export function receiverGrant(intent, lead, options = {}) {
  return {
    resourceId: lead.resourceId,
    kind: lead.kind,
    workId: intent.workId,
    purposeId: intent.purposeId,
    bindingId: 'binding:' + intent.workId + ':' + lead.resourceId,
    routeId: 'fixture:' + lead.kind,
    operationId: 'read:' + lead.resourceId,
    operation: 'read',
    state: 'active',
    dataClass: intent.dataClass,
    fields: lead.fields,
    rights: 'approved_for_purpose',
    validFrom: '2026-12-30T04:30:00.000Z',
    validUntil: '2026-12-30T06:00:00.000Z',
    maxCostMicrodollars: 0,
    ...options,
  };
}

export function fixtureGrants(intent, { webpageUnavailable = false } = {}) {
  return [
    receiverGrant(intent, leads[0]),
    receiverGrant(intent, leads[1], { state: webpageUnavailable ? 'unavailable' : 'active' }),
    receiverGrant(intent, leads[2], { state: webpageUnavailable ? 'active' : 'unavailable' }),
    receiverGrant(intent, leads[4], { dataClass: 'workspace' }),
    receiverGrant(intent, leads[5], { rights: 'unverified' }),
  ];
}

export function fixtureRead(intent, grant, fields, overrides = {}) {
  return {
    resourceId: grant.resourceId, routeId: grant.routeId, operationId: grant.operationId, bindingId: grant.bindingId,
    workId: intent.workId, turnId: intent.turnId, sourceRevision: 'synthetic-edition-3',
    observedAt: intent.asOf, outcome: 'ok', costMicrodollars: 0, fields,
    deliveredSha256: createHash('sha256').update(JSON.stringify(fields), 'utf8').digest('hex'),
    ...overrides,
  };
}

export const marketFields = {
  'buyer-segment': 'Fixture municipal digitization buyers',
  'demand-index': 44,
};
