import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

import { openFixture, NOTICE_PATHS } from './fixture.mjs';
import { compareFixtureRuns, observeWithBrowser, openLocalBrowser, staticFixtureBaseline } from './browser-workflow.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');

async function preserveSyntheticPng(png, sha256) {
  const original = 'synthetic-cedar.png';
  const prior = await readFile(new URL('./' + original, import.meta.url)).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (prior && sha(prior) === sha256) return original;
  const file = prior ? 'synthetic-cedar-' + sha256.slice(0, 12) + '.png' : original;
  const path = new URL('./' + file, import.meta.url);
  await writeFile(path, png, { flag: 'wx' }).catch(async error => {
    if (error.code !== 'EEXIST' || sha(await readFile(path)) !== sha256) throw error;
  });
  return file;
}

const fixture = await openFixture();
const initializationStart = performance.now();
let runtime;
try {
  runtime = await openLocalBrowser();
  const initializationMs = Math.round(performance.now() - initializationStart);
  const run = (runKey, overrides) =>
    observeWithBrowser({ browser: runtime.browser, fixture, runKey, ...overrides });
  const staticTimes = [];
  const browserTimes = [];
  let staticRead;
  let before;
  for (let i = 0; i < 3; i += 1) {
    staticRead = await staticFixtureBaseline({ fixture });
    before = await run('browser-' + (i + 1));
    staticTimes.push(staticRead.durationMs);
    browserTimes.push(before.durationMs);
  }
  fixture.setPhase('revision');
  const saveVisual = process.env.WDI4_SAVE_SCREENSHOT === '1';
  const after = await run('revision', { visual: true, captureVisuals: saveVisual });
  const comparison = compareFixtureRuns(before.checkpoint, after.checkpoint);
  let visualFile = null;
  if (saveVisual) {
    const cedar = NOTICE_PATHS[0];
    const png = after.visualCaptures.get(cedar);
    const receipt = after.checkpoint.pages.find(page => page.path === cedar);
    const sha256 = png && sha(png);
    if (!sha256 || sha256 !== receipt?.visual?.screenshotSha256) throw new Error('Captured visual digest mismatch');
    const file = await preserveSyntheticPng(png, sha256);
    visualFile = { file, sha256, path: cedar, viewport: receipt.visual.viewport };
  }
  fixture.setPhase('baseline');
  const start = fixture.ledger.length;
  const controller = new AbortController();
  fixture.holdNextCedarData(() => controller.abort());
  const partial = await run('resume', { signal: controller.signal });
  const resume = await run('resume', { checkpoint: JSON.parse(JSON.stringify(partial.checkpoint)) });
  const scope = path => NOTICE_PATHS.includes(path);
  console.log(JSON.stringify({
    evaluatedAt: new Date().toISOString(),
    execution: { fixture: 'synthetic_loopback_only', case: 'notice_catalog_and_change_comparison',
      browser: runtime.chromeVersion, playwright: runtime.playwrightVersion, node: runtime.nodeVersion,
      chromeExecutable: runtime.executable,
      executableSha256: createHash('sha256').update(await readFile(runtime.executable)).digest('hex'),
      browserInitializationMs: initializationMs, providerCalls: 0, knownExternalCharges: 'none',
      visual: 'screenshot and accessibility digests, no model visual interpretation' },
    baseline: { sampleSize: 3, durationMs: staticTimes, requestsPerSample: staticRead.requests,
      noticePages: staticRead.pages.filter(page => scope(page.path)).length,
      selectedFields: staticRead.pages.filter(page => scope(page.path)).reduce((n, page) => n + Object.keys(page.fields).length, 0) },
    browser: { sampleSize: 3, durationMs: browserTimes, requestsPerSample: before.checkpoint.counters.sent,
      noticePages: before.checkpoint.pages.filter(page => scope(page.path)).length,
      selectedFields: before.checkpoint.pages.filter(page => scope(page.path)).reduce((n, page) => n + Object.keys(page.fields).length, 0),
      omittedLinks: before.checkpoint.pages[0].omittedLinks, state: before.status },
    comparison,
    currentVisualReceipts: after.checkpoint.pages.filter(page => page.visual).map(page => ({ path: page.path, ...page.visual })),
    visualFile,
    recovery: { interrupted: partial.status, verifiedBefore: partial.scope.verified, resumed: resume.status,
      verifiedAfter: resume.scope.verified, indexAcquisitions: fixture.ledger.slice(start).filter(row => row.path === '/').length,
      cedarDataAttempts: fixture.ledger.slice(start).filter(row => row.path === '/data/cedar').length,
      sourceCheckpointSha256: partial.checkpoint.sha256, resumedCheckpointSha256: resume.checkpoint.sha256 },
    finalCheckpoint: after.checkpoint,
  }, null, 2));
} finally {
  if (runtime) await runtime.browser.close();
  await fixture.close();
}
