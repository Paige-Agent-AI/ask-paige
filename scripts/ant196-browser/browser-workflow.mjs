import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { get } from 'node:http';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { ENTRY_PATH, NOTICE_PATHS, fixtureOrigin } from './fixture.mjs';

const PAGE_SCHEMA = 'wdi4.page.v1';
const RUN_SCHEMA = 'wdi4.run.v1';
const LOCATORS = 'synthetic-notices.v1';
const MAX_BYTES = 32_768;
const TIMEOUT_MS = 3500;
const NOTICE_FIELDS = ['title', 'amountCents', 'currency', 'availability'];
const COUNTER_FIELDS = ['attempted', 'sent', 'blocked', 'budget', 'redirects', 'bodyLimit'];
const PAGE_FIELDS = ['schema', 'path', 'url', 'snapshotAt', 'status', 'coverage'];
const documents = new Set([ENTRY_PATH, ...NOTICE_PATHS]);
const resources = new Set([...documents, '/data/index', ...NOTICE_PATHS.map(path => path.replace('/notices/', '/data/'))]);
const endStates = new Set(['verified', 'denied', 'unavailable', 'unverified']);
const evaluatorBrowsers = new WeakSet();

const sha = value => createHash('sha256').update(value).digest('hex');
const exactJsonHash = value => sha(JSON.stringify(value));

function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

const sameArray = (value, expected) => Array.isArray(value) &&
  value.length === expected.length && value.every((item, index) => item === expected[index]);
const count = number => Number.isSafeInteger(number) && number >= 0;
const canonicalTitle = value => typeof value === 'string' && value.length > 0 && value.length <= 256 &&
  value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value);

function canonicalUtc(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function strictOrigin(origin) {
  const url = new URL(origin);
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin) || url.origin !== origin || !url.port) {
    throw new TypeError('This evaluator admits only its exact synthetic loopback origin and port.');
  }
  return origin;
}

function scopedPath(raw, origin, paths = resources) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.username || url.password || url.search || url.hash ||
      !paths.has(url.pathname) || url.href !== origin + url.pathname) return null;
  return url.pathname;
}

export function requestAdmission({ url, method }, origin) {
  strictOrigin(origin);
  if (method !== 'GET') return { allowed: false, reason: 'method' };
  const path = scopedPath(url, origin);
  return path ? { allowed: true, path } : { allowed: false, reason: 'scope' };
}

async function boundedRead(origin, path, signal) {
  const admission = requestAdmission({ url: origin + path, method: 'GET' }, origin);
  if (!admission.allowed) throw new Error('Route rejected before transport');
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  return new Promise((resolveRead, reject) => {
    const request = get(origin + admission.path, { agent: false, signal: requestSignal }, response => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        response.destroy();
        resolveRead({ status, redirect: true });
        return;
      }
      const chunks = [];
      let bytes = 0;
      response.on('error', reject);
      response.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) {
          response.destroy(new Error('body_limit'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        resolveRead({
          status, bytes, contentType: response.headers['content-type'] ?? 'text/plain; charset=utf-8',
          body: Buffer.concat(chunks),
        });
      });
    });
    request.on('error', reject);
  });
}

function canonicalNotice(fields) {
  if (!canonicalTitle(fields.title) ||
      !/^\d{1,12}$/.test(fields.amountCents) || !/^[A-Z]{3}$/.test(fields.currency) ||
      !['open', 'closed'].includes(fields.availability)) {
    throw new Error('invalid_typed_fields');
  }
  return {
    title: fields.title, amountCents: Number(fields.amountCents), currency: fields.currency,
    availability: fields.availability,
  };
}

function evidencePayload({ path, fields, discovered, locatorVersion }) {
  return { path, fields, discovered, locatorVersion };
}

function checkpointPayload(state) {
  return {
    schema: RUN_SCHEMA,
    runKey: state.runKey,
    origin: state.origin,
    pageBudget: state.pageBudget,
    requestBudget: state.requestBudget,
    pages: state.pages,
    frontier: state.frontier,
    counters: state.counters,
  };
}

function seal(state) {
  const payload = structuredClone(checkpointPayload(state));
  return { ...payload, sha256: exactJsonHash(payload) };
}

function checkBounds({ origin, runKey, pageBudget, requestBudget }) {
  strictOrigin(origin);
  if (typeof runKey !== 'string' || !/^[\w-]{1,60}$/.test(runKey) ||
      !Number.isInteger(pageBudget) || pageBudget < 1 || pageBudget > documents.size ||
      !Number.isInteger(requestBudget) || requestBudget < 1 || requestBudget > 32) {
    throw new Error('Invalid run key or declared fixture bounds.');
  }
}

function deserializeCheckpoint(checkpoint) {
  try {
    const serialized = typeof checkpoint === 'string' ? checkpoint : JSON.stringify(checkpoint);
    if (typeof serialized !== 'string' || serialized.length > MAX_BYTES) throw new Error();
    return JSON.parse(serialized);
  } catch {
    throw new Error('Checkpoint is not a bounded serialized JSON object.');
  }
}

function validVisual(visual) {
  return exactKeys(visual, ['screenshotSha256', 'semanticSha256', 'viewport', 'kind']) &&
    /^[0-9a-f]{64}$/.test(visual.screenshotSha256) && /^[0-9a-f]{64}$/.test(visual.semanticSha256) &&
    visual.kind === 'render_artifact_and_accessibility_snapshot' &&
    exactKeys(visual.viewport, ['width', 'height']) && visual.viewport.width === 960 && visual.viewport.height === 700;
}

function validVerifiedPage(page) {
  const isIndex = page.path === ENTRY_PATH;
  const hasVisual = Object.hasOwn(page, 'visual');
  if (!exactKeys(page, [...PAGE_FIELDS, 'fields', 'discovered', 'omittedLinks', 'locatorVersion', 'sha256',
    ...(hasVisual ? ['visual'] : [])]) || (hasVisual && (isIndex || !validVisual(page.visual))) ||
      page.coverage.complete !== true || page.coverage.reason !== 'required_rendered_fields_only' ||
      page.locatorVersion !== LOCATORS || !sameArray(page.discovered, isIndex ? NOTICE_PATHS : []) ||
      !exactKeys(page.fields, isIndex ? ['title'] : NOTICE_FIELDS) || !canonicalTitle(page.fields.title) ||
      !count(page.omittedLinks) || (!isIndex && page.omittedLinks !== 0)) return false;
  if (!isIndex && (!count(page.fields.amountCents) || page.fields.amountCents > 999_999_999_999 ||
      !/^[A-Z]{3}$/.test(page.fields.currency) || !['open', 'closed'].includes(page.fields.availability))) {
    return false;
  }
  return page.sha256 === exactJsonHash(evidencePayload(page));
}

function validTerminalPage(page) {
  if (!exactKeys(page, PAGE_FIELDS) || page.coverage.complete !== false ||
      typeof page.coverage.reason !== 'string') return false;
  const reason = page.coverage.reason;
  if (page.status === 'denied') return ['http_401', 'http_403'].includes(reason);
  if (page.status === 'unverified') {
    return ['different_response_url', 'incomplete_field_set', 'incomplete_discovery',
      'redirect_blocked', 'body_limit'].includes(reason);
  }
  const code = /^http_([1-5]\d{2})$/.exec(reason);
  return reason === 'render_incomplete' || Boolean(code && !['200', '401', '403'].includes(code[1]) &&
    !(+code[1] >= 300 && +code[1] <= 399));
}

function validPage(page, origin) {
  if (!page || typeof page !== 'object' || page.schema !== PAGE_SCHEMA || !documents.has(page.path) ||
      page.url !== origin + page.path || !endStates.has(page.status) ||
      !canonicalUtc(page.snapshotAt) || !exactKeys(page.coverage, ['complete', 'reason'])) return false;
  return page.status === 'verified' ? validVerifiedPage(page) : validTerminalPage(page);
}

function checkCounters(state) {
  const c = state.counters;
  if (!exactKeys(c, COUNTER_FIELDS) || !Object.values(c).every(count) ||
      c.attempted !== c.sent + c.blocked + c.budget || c.sent > state.requestBudget ||
      (c.budget > 0 && c.sent !== state.requestBudget) || c.redirects + c.bodyLimit > c.sent) {
    throw new Error('Checkpoint request counters do not match its budget or attempts.');
  }
  const reasons = state.pages.map(page => page.coverage.reason);
  const redirects = reasons.filter(reason => reason === 'redirect_blocked').length;
  const bodyLimits = reasons.filter(reason => reason === 'body_limit').length;
  const minimumSent = reasons.reduce((counted, reason) => {
    if (['required_rendered_fields_only', 'incomplete_discovery', 'incomplete_field_set'].includes(reason)) {
      return counted + 2;
    }
    return counted + Number(/^(?:http_[1-5]\d{2}|redirect_blocked|body_limit)$/.test(reason));
  }, 0);
  if (c.sent < minimumSent || c.redirects < redirects || c.bodyLimit < bodyLimits) {
    throw new Error('Checkpoint request counters do not support the observed page receipts.');
  }
}

function validateCheckpoint(saved, { origin, runKey, pageBudget, requestBudget }) {
  if (!exactKeys(saved, ['schema', 'runKey', 'origin', 'pageBudget', 'requestBudget', 'pages',
    'frontier', 'counters', 'sha256']) || saved.schema !== RUN_SCHEMA || saved.origin !== origin ||
      saved.runKey !== runKey || saved.pageBudget !== pageBudget || saved.requestBudget !== requestBudget ||
      !Array.isArray(saved.pages) || !Array.isArray(saved.frontier) || saved.pages.length > pageBudget ||
      saved.sha256 !== exactJsonHash(checkpointPayload(saved))) {
    throw new Error('Checkpoint run, scope or integrity mismatch.');
  }
  const pending = [ENTRY_PATH];
  const discovered = new Set(pending);
  for (const page of saved.pages) {
    if (!validPage(page, origin) || page.path !== pending.shift()) {
      throw new Error('Checkpoint page receipt or observation order mismatch.');
    }
    for (const target of page.discovered ?? []) {
      if (discovered.has(target)) continue;
      discovered.add(target);
      pending.push(target);
    }
  }
  if (!sameArray(saved.frontier, pending)) {
    throw new Error('Checkpoint frontier does not match ordered fixture discovery.');
  }
  checkCounters(saved);
  return saved;
}

function restore({ origin, runKey, pageBudget, requestBudget, checkpoint }) {
  const scope = { origin, runKey, pageBudget, requestBudget };
  checkBounds(scope);
  if (checkpoint === undefined || checkpoint === null) return {
    schema: RUN_SCHEMA, ...scope, pages: [], frontier: [ENTRY_PATH],
    counters: { attempted: 0, sent: 0, blocked: 0, budget: 0, redirects: 0, bodyLimit: 0 },
  };
  return validateCheckpoint(deserializeCheckpoint(checkpoint), scope);
}

function browserDependency() {
  const fromHere = createRequire(import.meta.url);
  const explicit = process.env.WDI4_NODE_PACKAGES;
  const cached = process.env.USERPROFILE && join(process.env.USERPROFILE,
    '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules');
  const loader = directory => createRequire(join(resolve(directory), 'wdi4-anchor.cjs'));
  const candidates = explicit ? [loader(explicit)] : [fromHere, ...[cached].filter(Boolean).map(loader)];
  for (const load of candidates) {
    try {
      load.resolve('playwright');
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
      continue;
    }
    return { playwright: load('playwright'), version: load('playwright/package.json').version };
  }
  throw new Error('Use WDI4_NODE_PACKAGES to point to an existing Playwright packages directory. No install is performed.');
}

export async function openLocalBrowser() {
  const { playwright, version } = browserDependency();
  const executable = resolve(process.env.WDI4_CHROME ??
    'C:/Program Files/Google/Chrome/Application/chrome.exe');
  const browser = await playwright.chromium.launch({
    executablePath: executable,
    headless: true,
    chromiumSandbox: true,
    args: ['--no-proxy-server', '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  evaluatorBrowsers.add(browser);
  return { browser, executable, chromeVersion: browser.version(), playwrightVersion: version, nodeVersion: process.version };
}

async function handleRoute(route, state, fixture, signal) {
  if (signal?.aborted) {
    await route.abort().catch(() => {});
    return;
  }
  const request = route.request();
  const decision = requestAdmission({ url: request.url(), method: request.method() }, state.origin);
  state.counters.attempted += 1;
  if (!decision.allowed) {
    state.counters.blocked += 1;
    await route.abort('blockedbyclient').catch(() => {});
    return;
  }
  if (state.counters.sent >= state.requestBudget) {
    state.counters.budget += 1;
    await route.abort('blockedbyclient').catch(() => {});
    return;
  }
  let origin;
  try {
    origin = fixtureOrigin(fixture);
  } catch {
    state.counters.blocked += 1;
    await route.abort('blockedbyclient').catch(() => {});
    return;
  }
  state.counters.sent += 1;
  try {
    const result = await boundedRead(origin, decision.path, signal);
    if (result.redirect) {
      state.counters.redirects += 1;
      await route.abort('blockedbyclient');
      return;
    }
    await route.fulfill({
      status: result.status, headers: { 'content-type': result.contentType, 'cache-control': 'no-store' },
      body: result.body,
    });
  } catch (error) {
    if (error.message === 'body_limit') state.counters.bodyLimit += 1;
    await route.abort().catch(() => {});
  }
}

function terminalReceipt(base, status, reason) {
  return { ...base, status, snapshotAt: new Date().toISOString(), coverage: { complete: false, reason } };
}

async function readPage(context, state, path, { signal, visual, captures }) {
  const page = await context.newPage();
  const closeOnAbort = () => { void page.close().catch(() => {}); };
  const base = { schema: PAGE_SCHEMA, path, url: state.origin + path };
  const budgetBefore = state.counters.budget;
  const redirectsBefore = state.counters.redirects;
  const bodyLimitBefore = state.counters.bodyLimit;
  signal?.addEventListener('abort', closeOnAbort, { once: true });
  try {
    if (signal?.aborted) return { ...base, status: 'interrupted' };
    const response = await page.goto(base.url, { waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS });
    if (page.url() !== base.url || !response) return terminalReceipt(base, 'unverified', 'different_response_url');
    if (response.status() === 401 || response.status() === 403) {
      return terminalReceipt(base, 'denied', 'http_' + response.status());
    }
    if (response.status() !== 200) return terminalReceipt(base, 'unavailable', 'http_' + response.status());
    let fields;
    let discovered = [];
    let omittedLinks = 0;
    if (path === ENTRY_PATH) {
      await page.getByRole('button', { name: 'Show all notices', exact: true }).click({ timeout: TIMEOUT_MS });
      await page.locator('#notices[data-ready="true"]').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
      const urls = await page.locator('#notices a').evaluateAll(links => links.map(link => link.href));
      const allowed = urls.map(url => scopedPath(url, state.origin, documents));
      discovered = [...new Set(allowed.filter(value => value && value !== ENTRY_PATH))];
      omittedLinks = allowed.filter(path => path === null).length;
      fields = { title: (await page.getByRole('heading', { level: 1 }).innerText()).trim() };
      if (!sameArray(discovered, NOTICE_PATHS) || !canonicalTitle(fields.title)) {
        return terminalReceipt(base, 'unverified', 'incomplete_discovery');
      }
    } else {
      await page.getByRole('button', { name: 'Show record', exact: true }).click({ timeout: TIMEOUT_MS });
      const facts = page.locator('#facts[data-ready="true"]');
      await facts.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
      const pairs = await facts.locator('[data-field]').evaluateAll(elements =>
        elements.map(element => [element.dataset.field, element.textContent.trim()]));
      const present = new Set(pairs.map(([key]) => key));
      if (pairs.length !== NOTICE_FIELDS.length || !NOTICE_FIELDS.every(field => present.has(field))) {
        return terminalReceipt(base, 'unverified', 'incomplete_field_set');
      }
      fields = canonicalNotice(Object.fromEntries(pairs));
    }
    const receipt = {
      ...base, status: 'verified', snapshotAt: new Date().toISOString(),
      fields, discovered, omittedLinks, locatorVersion: LOCATORS,
      coverage: { complete: true, reason: 'required_rendered_fields_only' },
    };
    if (visual && path !== ENTRY_PATH) {
      const screenshot = await page.screenshot({ type: 'png', animations: 'disabled', timeout: TIMEOUT_MS });
      const semantic = await page.locator('main').ariaSnapshot({ timeout: TIMEOUT_MS });
      receipt.visual = {
        screenshotSha256: sha(screenshot), semanticSha256: sha(semantic),
        viewport: page.viewportSize(), kind: 'render_artifact_and_accessibility_snapshot',
      };
      captures?.set(path, screenshot);
    }
    return { ...receipt, sha256: exactJsonHash(evidencePayload(receipt)) };
  } catch {
    if (signal?.aborted) return { ...base, status: 'interrupted' };
    if (state.counters.budget > budgetBefore) return { ...base, status: 'budget' };
    if (state.counters.redirects > redirectsBefore) return terminalReceipt(base, 'unverified', 'redirect_blocked');
    if (state.counters.bodyLimit > bodyLimitBefore) return terminalReceipt(base, 'unverified', 'body_limit');
    return terminalReceipt(base, 'unavailable', 'render_incomplete');
  } finally {
    signal?.removeEventListener('abort', closeOnAbort);
    await page.close().catch(() => {});
  }
}

export async function observeWithBrowser({
  browser, fixture, runKey, pageBudget = documents.size, requestBudget = 12, checkpoint,
  signal, stopAfterPages = Infinity, visual = false, captureVisuals = false,
}) {
  const origin = fixtureOrigin(fixture);
  if (!evaluatorBrowsers.has(browser)) throw new TypeError('Expected a browser launched by this evaluator.');
  const state = restore({ origin, runKey, pageBudget, requestBudget, checkpoint });
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false,
    viewport: { width: 960, height: 700 } });
  const started = performance.now();
  const captures = captureVisuals ? new Map() : undefined;
  let completedThisCall = 0;
  let stopReason = null;
  try {
    await context.route('**/*', route => handleRoute(route, state, fixture, signal));
    while (state.frontier.length) {
      if (signal?.aborted || completedThisCall >= stopAfterPages) {
        stopReason = 'interrupted';
        break;
      }
      if (state.pages.length >= pageBudget || state.counters.sent >= requestBudget) {
        stopReason = 'budget';
        break;
      }
      const [path] = state.frontier;
      const result = await readPage(context, state, path, { signal, visual, captures });
      if (result.status === 'interrupted' || result.status === 'budget') {
        stopReason = result.status;
        break;
      }
      state.pages.push(result);
      state.frontier.shift();
      completedThisCall += 1;
      const seen = new Set([...state.pages.map(page => page.path), ...state.frontier]);
      for (const target of result.discovered ?? []) {
        if (seen.has(target)) continue;
        state.frontier.push(target);
        seen.add(target);
      }
    }
    const allSelectedVerified = state.pages.length > 0 && !stopReason &&
      state.pages.every(page => page.status === 'verified') && state.frontier.length === 0;
    return {
      checkpoint: seal(state),
      status: stopReason ?? (allSelectedVerified ? 'verified_selected_scope' : 'partial_selected_scope'),
      scope: { kind: 'only_fixture_links_in_allowlist', discovered: state.pages.length + state.frontier.length,
        verified: state.pages.filter(page => page.status === 'verified').length },
      durationMs: Math.round(performance.now() - started),
      ...(captures && { visualCaptures: captures }),
    };
  } finally {
    await context.close();
  }
}

export async function staticFixtureBaseline({ fixture, pageBudget = documents.size }) {
  const origin = strictOrigin(fixtureOrigin(fixture));
  const started = performance.now();
  const queue = [ENTRY_PATH];
  const seen = new Set(queue);
  const pages = [];
  while (queue.length && pages.length < pageBudget) {
    const path = queue.shift();
    const result = await boundedRead(fixtureOrigin(fixture), path);
    if (result.status !== 200 || !result.body) throw new Error('Static baseline stopped on unavailable fixture HTML');
    const text = result.body.toString('utf8');
    const title = text.match(/<h1>([^<]+)<\/h1>/)?.[1];
    pages.push({ path, fields: title ? { title } : {} });
    // The parser is intentionally scoped to exact markup in this fixture.
    for (const [, raw] of text.matchAll(/<a href="([^"]+)">/g)) {
      const target = scopedPath(new URL(raw, origin).href, origin, documents);
      if (!target || seen.has(target)) continue;
      queue.push(target);
      seen.add(target);
    }
  }
  return { pages, requests: pages.length, unvisited: queue.length,
    durationMs: Math.round(performance.now() - started) };
}

function checkSnapshot(checkpoint) {
  const saved = deserializeCheckpoint(checkpoint);
  if (!saved || typeof saved !== 'object') throw new Error('Expected a serialized fixture checkpoint.');
  const scope = { origin: saved.origin, runKey: saved.runKey,
    pageBudget: saved.pageBudget, requestBudget: saved.requestBudget };
  checkBounds(scope);
  return validateCheckpoint(saved, scope);
}

function observationWindow(pages) {
  // Validated snapshotAt values are canonical UTC observation or classification times.
  if (pages.some((page, index) => index > 0 && page.snapshotAt < pages[index - 1].snapshotAt)) {
    throw new Error('Expected chronological page observations within each fixture checkpoint.');
  }
  return { first: pages[0]?.snapshotAt, last: pages.at(-1)?.snapshotAt };
}

export function compareFixtureRuns(previous, next) {
  const a = checkSnapshot(previous);
  const b = checkSnapshot(next);
  if (a.origin !== b.origin || a.runKey === b.runKey) throw new Error('Expected separate observations of the same fixture scope.');
  const previousWindow = observationWindow(a.pages);
  const nextWindow = observationWindow(b.pages);
  if (previousWindow.last && nextWindow.first && nextWindow.first <= previousWindow.last) {
    throw new Error('Expected a strictly later observation window for the next fixture checkpoint.');
  }
  const oldPages = new Map(a.pages.filter(page => page.status === 'verified' && page.path !== ENTRY_PATH).map(page => [page.path, page]));
  const newPages = new Map(b.pages.filter(page => page.path !== ENTRY_PATH).map(page => [page.path, page]));
  const entries = [];
  for (const path of new Set([...oldPages.keys(), ...newPages.keys()])) {
    const old = oldPages.get(path);
    const current = newPages.get(path);
    if (!current || current.status !== 'verified') {
      entries.push({ path, status: 'comparison_unknown', currentState: current?.status ?? 'unobserved',
        previousSha256: old?.sha256 ?? null });
      continue;
    }
    if (!old) {
      entries.push({ path, status: 'first_verified_observation', currentSha256: current.sha256 });
      continue;
    }
    const changes = Object.keys(old.fields).filter(key => old.fields[key] !== current.fields[key])
      .map(key => ({ field: key, before: old.fields[key], after: current.fields[key], locator: '#facts [data-field="' + key + '"]' }));
    entries.push({ path, status: changes.length ? 'changed' : 'unchanged', changes,
      previousSha256: old.sha256, currentSha256: current.sha256 });
  }
  return entries;
}
