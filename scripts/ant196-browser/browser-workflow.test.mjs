import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { openFixture, NOTICE_PATHS } from './fixture.mjs';
import { compareFixtureRuns, observeWithBrowser, openLocalBrowser, requestAdmission,
  staticFixtureBaseline } from './browser-workflow.mjs';

const CEDAR = NOTICE_PATHS[0];
const MAPLE = NOTICE_PATHS[1];
const ELM = NOTICE_PATHS[2];

function resealFixtureCheckpoint(checkpoint) {
  const { sha256: _old, ...body } = checkpoint;
  return { ...body, sha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') };
}

function resealFixturePage(page) {
  const evidence = { path: page.path, fields: page.fields, discovered: page.discovered,
    locatorVersion: page.locatorVersion };
  page.sha256 = createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
}

function comparisonCheckpoint(runKey, snapshotTimes, amountCents = 2900) {
  const origin = 'http://127.0.0.1:3210';
  const paths = ['/', CEDAR];
  const pages = snapshotTimes.map((snapshotAt, index) => {
    const path = paths[index];
    const page = {
      schema: 'wdi4.page.v1', path, url: origin + path, snapshotAt, status: 'verified',
      coverage: { complete: true, reason: 'required_rendered_fields_only' },
      fields: index === 0 ? { title: 'Synthetic notice index' }
        : { title: 'Cedar notice', amountCents, currency: 'USD', availability: 'open' },
      discovered: index === 0 ? NOTICE_PATHS : [], omittedLinks: index === 0 ? 2 : 0,
      locatorVersion: 'synthetic-notices.v1',
    };
    resealFixturePage(page);
    return page;
  });
  const sent = 2 * pages.length;
  return resealFixtureCheckpoint({
    schema: 'wdi4.run.v1', runKey, origin, pageBudget: 4, requestBudget: 12, pages,
    frontier: pages.length ? NOTICE_PATHS.slice(pages.length - 1) : ['/'],
    counters: { attempted: sent, sent, blocked: 0, budget: 0, redirects: 0, bodyLimit: 0 },
  });
}

test('checkpoint comparison requires strictly separated chronological windows', () => {
  const morning = '2026-12-30T05:11:20.000Z';
  const noon = '2026-12-30T12:00:00.000Z';
  const evening = '2026-12-30T20:00:00.000Z';
  const previous = comparisonCheckpoint('z-previous', [morning, noon]);
  const current = comparisonCheckpoint('a-current', [evening, evening], 3200);
  const [cedar] = compareFixtureRuns(previous, current);
  assert.equal(cedar.status, 'changed');
  assert.deepEqual(cedar.changes.map(field => [field.before, field.after]), [[2900, 3200]]);

  const overlap = comparisonCheckpoint('overlap', [morning, evening], 3200);
  const touching = comparisonCheckpoint('touching', [noon, evening], 3200);
  for (const pair of [[current, previous], [previous, overlap], [previous, touching]]) {
    assert.throws(() => compareFixtureRuns(...pair), /strictly later observation window/);
  }

  const backwards = comparisonCheckpoint('backwards', [noon, morning]);
  assert.throws(() => compareFixtureRuns(backwards, current), /chronological page observations/);
  assert.throws(() => compareFixtureRuns(comparisonCheckpoint('empty', []), backwards),
    /chronological page observations/);
});

test('checkpoint comparison keeps empty recovery observations conservative', () => {
  const empty = comparisonCheckpoint('empty-recovery', []);
  const observed = comparisonCheckpoint('observed', [
    '2026-12-30T05:11:20.000Z', '2026-12-30T05:11:21.000Z',
  ]);
  assert.deepEqual(compareFixtureRuns(observed, empty), [{
    path: CEDAR, status: 'comparison_unknown', currentState: 'unobserved',
    previousSha256: observed.pages[1].sha256,
  }]);
  assert.deepEqual(compareFixtureRuns(empty, observed), [{
    path: CEDAR, status: 'first_verified_observation', currentSha256: observed.pages[1].sha256,
  }]);
  assert.deepEqual(compareFixtureRuns(empty, comparisonCheckpoint('second-empty', [])), []);
});

test('fixture authority rejects disallowed methods, queries and out-of-scope paths before transport', () => {
  const origin = 'http://127.0.0.1:3210';
  assert.deepEqual(requestAdmission({ url: origin + CEDAR, method: 'GET' }, origin), { allowed: true, path: CEDAR });
  for (const path of ['/notices/other', CEDAR + '?outside=1', CEDAR + '#other']) {
    assert.deepEqual(requestAdmission({ url: origin + path, method: 'GET' }, origin), { allowed: false, reason: 'scope' });
  }
  assert.deepEqual(requestAdmission({ url: origin + CEDAR, method: 'POST' }, origin), { allowed: false, reason: 'method' });
  assert.deepEqual(requestAdmission({ url: 'http://127.0.0.1:3211' + CEDAR, method: 'GET' }, origin),
    { allowed: false, reason: 'scope' });
  assert.throws(() => requestAdmission({ url: origin + CEDAR, method: 'GET' }, 'https://example.org'), /loopback/);
});

test('real Chromium retrieves, monitors and resumes the bounded fixture', { timeout: 65_000 }, async t => {
  const fixture = await openFixture();
  t.after(() => fixture.close());
  const runtime = await openLocalBrowser();
  t.after(() => runtime.browser.close());
  const run = (runKey, overrides) =>
    observeWithBrowser({ browser: runtime.browser, fixture, runKey, ...overrides });

  await t.test('transport and browser observation require evaluator-owned handles', async () => {
    const borrowedFixture = { origin: fixture.origin };
    await assert.rejects(staticFixtureBaseline({ fixture: borrowedFixture }), /fixture instance/);
    await assert.rejects(observeWithBrowser({ browser: runtime.browser, fixture: borrowedFixture, runKey: 'unowned' }),
      /fixture instance/);
    await assert.rejects(observeWithBrowser({ browser: {}, fixture, runKey: 'unowned' }), /launched by this evaluator/);
    assert.deepEqual(fixture.ledger, []);
  });

  let baseline;
  await t.test('dynamic discovery and field coverage improve over the same static fixture input', async () => {
    const staticRead = await staticFixtureBaseline({ fixture });
    assert.deepEqual(staticRead.pages.map(page => page.path), ['/', CEDAR, MAPLE]);
    assert.equal(staticRead.pages[1].fields.amountCents, undefined);
    fixture.probeDeniedRequests();
    baseline = await run('baseline', { visual: true, captureVisuals: true });
    assert.equal(baseline.status, 'verified_selected_scope');
    assert.deepEqual(baseline.checkpoint.pages.map(page => page.path), ['/', CEDAR, MAPLE, ELM]);
    assert.equal(baseline.checkpoint.pages[0].omittedLinks, 2);
    assert.equal(baseline.checkpoint.counters.blocked, 2);
    assert.equal(baseline.checkpoint.counters.sent, 8);
    assert.equal(fixture.ledger.some(row => row.path === '/notices/outside' || row.method === 'POST'), false);
    const cedar = baseline.checkpoint.pages[1];
    assert.deepEqual(cedar.fields, { title: 'Cedar notice', amountCents: 2900, currency: 'USD', availability: 'open' });
    assert.match(cedar.sha256, /^[0-9a-f]{64}$/);
    assert.match(cedar.visual.screenshotSha256, /^[0-9a-f]{64}$/);
    assert.match(cedar.visual.semanticSha256, /^[0-9a-f]{64}$/);
    assert.equal(createHash('sha256').update(baseline.visualCaptures.get(CEDAR)).digest('hex'), cedar.visual.screenshotSha256);
    assert.ok(Date.parse(cedar.snapshotAt) >= fixture.ledger.find(row => row.path === '/data/cedar').atMs);
  });

  await t.test('real semantic change and unavailable result stay separate', async () => {
    fixture.setPhase('revision');
    const revised = await run('revised');
    assert.equal(revised.status, 'partial_selected_scope');
    const changes = compareFixtureRuns(baseline.checkpoint, revised.checkpoint);
    assert.deepEqual(changes.map(entry => [entry.path, entry.status]), [
      [CEDAR, 'changed'], [MAPLE, 'comparison_unknown'], [ELM, 'unchanged'],
    ]);
    assert.deepEqual(changes[0].changes, [
      { field: 'amountCents', before: 2900, after: 3200, locator: '#facts [data-field="amountCents"]' },
    ]);
    const unavailable = changes[1];
    assert.equal(unavailable.currentState, 'unavailable');
    assert.match(unavailable.previousSha256, /^[0-9a-f]{64}$/);
    const maple = revised.checkpoint.pages.find(page => page.path === MAPLE);
    assert.equal(Object.hasOwn(maple, 'sha256'), false);
    assert.ok(Date.parse(maple.snapshotAt) >= fixture.ledger.find(row => row.phase === 'revision' && row.path === MAPLE).atMs);
  });

  await t.test('an in-flight cancellation preserves the index and resumes pending pages only', async () => {
    fixture.setPhase('baseline');
    const startAt = fixture.ledger.length;
    const controller = new AbortController();
    fixture.holdNextCedarData(() => controller.abort());
    const first = await run('resume', { signal: controller.signal });
    assert.equal(first.status, 'interrupted');
    assert.deepEqual(first.checkpoint.pages.map(page => page.path), ['/']);
    assert.deepEqual(first.checkpoint.frontier, [CEDAR, MAPLE, ELM]);
    const reopened = JSON.parse(JSON.stringify(first.checkpoint));
    const resumed = await run('resume', { checkpoint: reopened });
    assert.equal(resumed.status, 'verified_selected_scope');
    assert.equal(resumed.checkpoint.pages[0].sha256, first.checkpoint.pages[0].sha256);
    assert.equal(fixture.ledger.slice(startAt).filter(row => row.path === '/').length, 1);
    assert.equal(fixture.ledger.slice(startAt).filter(row => row.path === '/data/cedar').length, 2);
    reopened.pages[0].fields.title = 'Tampered';
    await assert.rejects(run('resume', { checkpoint: reopened }), /integrity mismatch/);
    await assert.rejects(run('different', { checkpoint: first.checkpoint }), /integrity mismatch/);
  });

  await t.test('a consistent checkpoint checksum cannot validate malformed counters or a truncated frontier', async () => {
    const partial = await run('checkpoint-contract', { stopAfterPages: 1 });
    const altered = [
      { ...partial.checkpoint, counters: {} },
      { ...partial.checkpoint, counters: { ...partial.checkpoint.counters, extra: 0 } },
      { ...partial.checkpoint, counters: { ...partial.checkpoint.counters, attempted: 0, sent: 0 } },
      { ...partial.checkpoint, counters: { ...partial.checkpoint.counters, attempted: 0 } },
      { ...partial.checkpoint, frontier: [CEDAR] },
      { ...partial.checkpoint, frontier: [] },
    ];
    const cases = altered.map(checkpoint => resealFixtureCheckpoint(checkpoint));
    const outcomes = await Promise.allSettled(cases.map(checkpoint => run('checkpoint-contract', { checkpoint })));
    assert.deepEqual(outcomes.map(result => result.status), Array(cases.length).fill('rejected'));
  });

  await t.test('page evidence requires typed selected fields, UTC time and consistent coverage even with a new checksum', () => {
    const badFields = structuredClone(baseline.checkpoint);
    badFields.pages.find(page => page.path === CEDAR).fields = { title: 'Malformed field set' };
    resealFixturePage(badFields.pages.find(page => page.path === CEDAR));
    const badTime = structuredClone(baseline.checkpoint);
    badTime.pages[0].snapshotAt = 'not UTC';
    const badDiscovery = structuredClone(baseline.checkpoint);
    badDiscovery.pages[0].discovered = [CEDAR, MAPLE];
    badDiscovery.pages.pop();
    resealFixturePage(badDiscovery.pages[0]);
    const badCoverage = structuredClone(baseline.checkpoint);
    badCoverage.pages[0].coverage.reason = 'whole_site_verified';
    const badTerminal = structuredClone(baseline.checkpoint);
    const terminal = badTerminal.pages.find(page => page.path === MAPLE);
    terminal.status = 'denied';
    terminal.coverage = { complete: false, reason: 'http_200' };
    delete terminal.fields;
    delete terminal.sha256;
    const inputs = [badFields, badTime, badDiscovery, badCoverage, badTerminal];
    const accepted = [];
    for (const [index, input] of inputs.entries()) {
      input.runKey = 'rehashed-' + index;
      try {
        compareFixtureRuns(baseline.checkpoint, resealFixtureCheckpoint(input));
        accepted.push(index);
      } catch {
        // Each selected mutation is independently invalid.
      }
    }
    assert.deepEqual(accepted, []);
  });

  await t.test('recovery consumes the canonical serialized data used for integrity checking', async () => {
    const partial = await run('serialized-input', { stopAfterPages: 1 });
    const restored = structuredClone(partial.checkpoint);
    const serializedFrontier = restored.frontier.slice();
    restored.frontier = [CEDAR];
    Object.defineProperty(restored.frontier, 'toJSON', { value: () => serializedFrontier });
    const final = await run('serialized-input', { checkpoint: restored });
    assert.equal(final.status, 'verified_selected_scope');
    assert.deepEqual(final.checkpoint.pages.map(page => page.path), ['/', CEDAR, MAPLE, ELM]);
  });

  await t.test('page and request bounds leave unvisited work visible', async () => {
    const shallow = await run('shallow', { pageBudget: 2 });
    assert.equal(shallow.status, 'budget');
    assert.deepEqual(shallow.checkpoint.frontier, [MAPLE, ELM]);
    const limited = await run('limited', { requestBudget: 3 });
    assert.equal(limited.status, 'budget');
    assert.equal(limited.checkpoint.counters.sent, 3);
    assert.ok(limited.checkpoint.frontier.includes(CEDAR));
  });

  await t.test('redirect, access denial and body ceiling are visible and do not escape scope', async () => {
    for (const [phase, state, reason] of [
      ['redirect', 'unverified', 'redirect_blocked'],
      ['denied', 'denied', 'http_403'],
      ['oversize', 'unverified', 'body_limit'],
    ]) {
      fixture.setPhase(phase);
      const startAt = fixture.ledger.length;
      const result = await run(phase);
      const maple = result.checkpoint.pages.find(page => page.path === MAPLE);
      assert.equal(maple.status, state);
      assert.equal(maple.coverage.reason, reason);
      assert.equal(Object.hasOwn(maple, 'sha256'), false);
      assert.equal(fixture.ledger.slice(startAt).some(row => row.path === '/notices/outside'), false);
    }
  });
});
