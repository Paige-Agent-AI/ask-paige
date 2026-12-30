import { createHash } from 'node:crypto';

const syntheticUrl = path => `https://${path}.example.org`;

function source(id, url, issuer, publishedOn, supports) {
  return {
    id,
    url: syntheticUrl(url),
    issuer,
    label: `${issuer} fixture notice`,
    qualified: true,
    publishedOn,
    supports: supports.map(([recordId, field]) => ({ recordId, field })),
  };
}

function field(key, label, type, maxAgeDays, required = true) {
  return { key, label, type, required, maxAgeDays };
}

function evidenceRead(run, source, { lines, partial = false, denied = false }) {
  const timestamp = Date.parse(`${run.asOf}T15:00:00Z`);
  const text = ['Synthetic fixture. No real issuer, opportunity, company, or price.', ...(lines ?? [])].join('\n');
  const details = denied ? { elapsed_ms: 31 } : {
    url: source.url,
    text,
    untrusted_data: true,
    text_sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
    bytes: Buffer.byteLength(text, 'utf8'),
    characters: [...text].length,
    truncated: partial,
    body_limit: false,
    excerpt_limit: partial,
    retrieved_at_ms: timestamp - 1,
    source_coverage: {
      media_type: 'text/plain',
      representation: 'plain_text',
      body_bytes_observed: Buffer.byteLength(text, 'utf8'),
      body_bytes_total: Buffer.byteLength(text, 'utf8'),
    },
  };
  return {
    sourceId: source.id,
    workId: run.workId,
    ...(denied ? { denied: true } : {}),
    receipt: {
      kind: 'tool',
      tool: 'read_public_url',
      gateway: 'direct-web-read',
      turn_id: run.turnId,
      timestamp,
      outcome: denied ? 'error' : 'ok',
      details: JSON.stringify(details),
    },
  };
}

function observation(recordId, field, source, quote) {
  return { recordId, field, sourceId: source.id, quote };
}

const bidId = 'document-accessibility-procurement';
const grantId = 'library-digitization-grant';
const procurementContext = {
  workId: 'synthetic-public-opportunities',
  turnId: 'public-opportunities-first',
  title: 'Synthetic public procurement and grants review',
  asOf: '2026-12-30',
};
const procurementListing = source('procurement-listing', 'procurement-notices',
  'Fictional Tender Bulletin', '2026-12-19', [[bidId, 'eligibility'], [bidId, 'deadline'], [bidId, 'site-visit']]);
const procurementCorrection = source('procurement-correction', 'procurement-bulletin',
  'Fictional Procurement Addenda Board', '2026-12-22', [[bidId, 'eligibility'], [bidId, 'deadline']]);
const procurementVisit = source('procurement-visit', 'procurement-visit-notices',
  'Fictional Bid Event Calendar', '2026-12-22', [[bidId, 'site-visit']]);
const grantPortal = source('grant-portal', 'grant-notices',
  'Fictional Grant Notice Portal', '2026-12-21', [[grantId, 'eligibility'], [grantId, 'deadline'], [grantId, 'award-ceiling']]);
const grantBulletin = source('grant-bulletin', 'grant-bulletin',
  'Fictional Public Grant Bulletin', '2026-12-23', [[grantId, 'eligibility'], [grantId, 'deadline'], [grantId, 'award-ceiling']]);

const bidEligibility = 'Applicant eligibility: Registered accessibility service firms';
const bidDeadline = 'Submission deadline: 2027-01-22';
const grantEligibility = 'Applicant eligibility: Public library systems serving the synthetic district';
const grantDeadline = 'Application deadline: 2027-02-05';
const awardCeiling = 'Maximum award per applicant: 15000.00';

export const procurementRun = {
  ...procurementContext,
  records: [
    {
      id: bidId,
      type: 'procurement',
      title: 'Synthetic municipal document accessibility request',
      fields: [
        field('eligibility', 'Applicant eligibility', 'text', 30),
        field('deadline', 'Submission deadline', 'date', 30),
        field('site-visit', 'Site visit requirement', 'text', 30),
      ],
    },
    {
      id: grantId,
      type: 'grant',
      title: 'Synthetic public library digitization grant',
      fields: [
        field('eligibility', 'Applicant eligibility', 'text', 30),
        field('deadline', 'Application deadline', 'date', 30),
        field('award-ceiling', 'Maximum award per applicant', 'usd_cents', 30, false),
      ],
    },
  ],
  sources: [procurementListing, procurementCorrection, procurementVisit, grantPortal, grantBulletin],
  reads: [
    evidenceRead(procurementContext, procurementListing, { lines: [bidEligibility], partial: true }),
    evidenceRead(procurementContext, procurementCorrection, { lines: [bidEligibility, bidDeadline] }),
    evidenceRead(procurementContext, grantPortal, { denied: true }),
    evidenceRead(procurementContext, grantBulletin, { lines: [grantEligibility, grantDeadline, awardCeiling] }),
  ],
  observations: [
    observation(bidId, 'eligibility', procurementListing, bidEligibility),
    observation(bidId, 'eligibility', procurementCorrection, bidEligibility),
    observation(bidId, 'deadline', procurementCorrection, bidDeadline),
    observation(grantId, 'eligibility', grantBulletin, grantEligibility),
    observation(grantId, 'deadline', grantBulletin, grantDeadline),
    observation(grantId, 'award-ceiling', grantBulletin, awardCeiling),
  ],
};

const marketId = 'regional-accessibility-services';
const marketFields = [
  field('segment', 'Industry segment', 'text', 180),
  field('supplier-count', 'Listed providers', 'integer', 30),
  field('demand-index', 'Demand indicator', 'integer', 30),
  field('competitor-offer', 'Public offering', 'text', 30, false),
  field('offer-price', 'Public standard-plan monthly price', 'usd_cents', 30, false),
];
const marketBindings = keys => keys.map(key => [marketId, key]);
const comparisonBasis = 'Both listings use the same synthetic district, verified supplier definition and snapshot date.';
const segment = 'Industry segment: Document accessibility services for public institutions';
const offering = 'Public offering: Self-service document review with a human-review add-on';

function marketFixture({ turnId, asOf, dates, firstCount, secondCount, demandIndex, monthlyPrice }) {
  const context = {
    workId: 'synthetic-market-evaluation',
    turnId,
    title: 'Synthetic accessibility services industry and competitor comparison',
    asOf,
  };
  const registry = source('market-registry', 'market-registry',
    'Fictional Industry Registry', dates.registry, marketBindings(['segment', 'supplier-count']));
  const sectorSurvey = source('sector-survey', 'market-survey',
    'Fictional Independent Sector Survey', dates.survey, marketBindings(['supplier-count']));
  const demandDigest = source('demand-digest', 'market-demand',
    'Fictional Demand Digest', dates.demand, marketBindings(['demand-index']));
  const competitorCatalog = source('competitor-catalog', 'competitor-catalog',
    'Fictional Competitor Public Catalog', dates.catalog, marketBindings(['competitor-offer', 'offer-price']));
  const firstListing = `Listed providers: ${firstCount}`;
  const secondListing = `Listed providers: ${secondCount}`;
  const indicator = `Demand indicator: ${demandIndex}`;
  const pricing = `Public standard-plan monthly price: ${monthlyPrice}`;

  return {
    ...context,
    records: [{
      id: marketId,
      type: 'market',
      title: 'Synthetic regional document accessibility supplier segment',
      fields: marketFields.map(entry => ({ ...entry })),
    }],
    sources: [registry, sectorSurvey, demandDigest, competitorCatalog],
    reads: [
      evidenceRead(context, registry, { lines: [comparisonBasis, segment, firstListing] }),
      evidenceRead(context, sectorSurvey, { lines: [comparisonBasis, secondListing] }),
      evidenceRead(context, demandDigest, { lines: [indicator] }),
      evidenceRead(context, competitorCatalog, { lines: [offering, pricing] }),
    ],
    observations: [
      observation(marketId, 'segment', registry, segment),
      observation(marketId, 'supplier-count', registry, firstListing),
      observation(marketId, 'supplier-count', sectorSurvey, secondListing),
      observation(marketId, 'demand-index', demandDigest, indicator),
      observation(marketId, 'competitor-offer', competitorCatalog, offering),
      observation(marketId, 'offer-price', competitorCatalog, pricing),
    ],
  };
}

export const marketRun = marketFixture({
  turnId: 'market-first',
  asOf: '2026-12-10',
  dates: { registry: '2026-12-08', survey: '2026-12-08', demand: '2026-10-15', catalog: '2026-12-09' },
  firstCount: 18,
  secondCount: 23,
  demandIndex: 39,
  monthlyPrice: '29.00',
});

export const marketRevision = marketFixture({
  turnId: 'market-revision',
  asOf: '2026-12-30',
  dates: { registry: '2026-12-28', survey: '2026-12-28', demand: '2026-12-27', catalog: '2026-12-29' },
  firstCount: 21,
  secondCount: 21,
  demandIndex: 44,
  monthlyPrice: '32.00',
});
