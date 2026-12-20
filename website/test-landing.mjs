import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { readVerificationLink, requestEnrollment } from './account-enrollment.mjs';
import { mountAccountSession } from './account-session.mjs';
import { readSiteTemplates, renderSite, sitePages } from './build.mjs';
import { maxDraftLength, publicDraftKey, stagePublicDraft } from './start-chat.mjs';

const templates = await readSiteTemplates();
const origin = 'https://ask.paigeagent.ai';
const appStoreFixture = 'https://apps.apple.com/us/app/sample/id1234567890';
const googlePlayFixture = 'https://play.google.com/store/apps/details?id=com.example.test';
const accountRoutes = {
  appUrl: origin + '/app',
  startChatUrl: origin + '/app/new',
  signInUrl: origin + '/sign-in',
  signUpUrl: origin + '/signup',
};
const authOnlyRoutes = { signInUrl: accountRoutes.signInUrl, signUpUrl: accountRoutes.signUpUrl };

test('the commercial release preserves the standalone production account document', async () => {
  const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');
  const release = JSON.parse(await read('production.release.json'));
  const account = renderSite(templates, release)['account.html'];
  assert.equal(account, await read('pages/account.html'));
  assert.equal([...account.matchAll(/<!doctype html>/gi)].length, 1);
  assert.match(account, /href="account\.css"/);
  assert.match(account, /src="account\.js"/);
  assert.match(account, /id="tab-up"[^>]*>Create account/);
  assert.throws(() => renderSite(templates, { commercialAccount: true }), /same-origin owner-auth and workspace/);
  assert.throws(() => renderSite(templates, { ...release, ...authOnlyRoutes }), /same-origin owner-auth and workspace/);
});

test('the account release makes signup and sign-in available without a chat route', () => {
  const pages = renderSite(templates, authOnlyRoutes, { requireAccounts: true });
  for (const name of ['index.html', 'access.html', 'account.html']) {
    assert.match(pages[name], /href="https:\/\/ask\.paigeagent\.ai\/signup">Create an account/);
    assert.match(pages[name], /href="https:\/\/ask\.paigeagent\.ai\/sign-in">Sign in/);
    assert.doesNotMatch(pages[name], /start-chat-form|href="https:\/\/ask\.paigeagent\.ai\/app/);
    assert.match(pages[name], /href="\.\/access\.html"/);
  }
  assert.match(pages['index.html'], /class="button primary" href="https:\/\/ask\.paigeagent\.ai\/signup">Get access/);
  assert.match(pages['account.html'], /data-account-status role="status"/);
  assert.match(pages['account.html'], /data-account-signed-in hidden/);
  assert.match(pages['account.html'], /type="module" src="\.\/account-session\.mjs"/);
  assert.doesNotMatch(renderSite(templates)['account.html'], /data-account-session|account-session\.mjs/);
});

test('the shared header offers distinct sign-in and signup actions for qualified account routes', () => {
  for (const release of [authOnlyRoutes, accountRoutes]) {
    const pages = renderSite(templates, release);
    for (const name of ['index.html', 'access.html', 'account.html', 'developers.html']) {
      assert.match(pages[name], /class="button header-sign-in" href="https:\/\/ask\.paigeagent\.ai\/sign-in">Sign in/);
      assert.match(pages[name], /class="account-nav"[^>]*>[\s\S]*?<a class="button primary" href="https:\/\/ask\.paigeagent\.ai\/signup">Sign up<\/a>/);
      assert.match(pages[name], /href="\.\/access\.html"(?: aria-current="page")?>Availability<\/a>/);
      assert.doesNotMatch(pages[name], /href="\.\/access\.html"(?: aria-current="page")?>Get access<\/a>/);
    }
    assert.match(pages['access.html'], /<h1 id="page-title">Availability<\/h1>/);
  }
});

test('the static header leads to account and beta availability without linking to closed endpoints', () => {
  for (const release of [{}, { signInUrl: authOnlyRoutes.signInUrl }, { signUpUrl: authOnlyRoutes.signUpUrl }]) {
    const pages = renderSite(templates, release);
    for (const { file } of sitePages) {
      const html = pages[file];
      assert.equal([...html.matchAll(/class="button header-sign-in" href="\.\/account\.html"(?: aria-current="page")?>Sign in<\/a>/g)].length, 1, file);
      assert.match(html, /class="button primary" href="\.\/account\.html#beta-access">Beta access<\/a>/, file);
      assert.doesNotMatch(html, />Get access<\/a>|https:\/\/ask\.paigeagent\.ai\/(?:signup|sign-in)/, file);
    }
    assert.match(pages['access.html'], /<h1 id="page-title">Availability<\/h1>/);
    assert.match(pages['account.html'], /Private testing|private testing/);
    assert.match(pages['account.html'], /id="beta-access"[\s\S]*?The beta waitlist is currently closed/);
  }
});

test('account-release configuration requires both exact account routes and rejects chat', () => {
  const requireAccounts = { requireAccounts: true };
  for (const config of [{}, { signInUrl: accountRoutes.signInUrl }, { ...authOnlyRoutes, appUrl: accountRoutes.appUrl }, accountRoutes]) {
    assert.throws(() => renderSite(templates, config, requireAccounts), /account release requires/);
  }
  for (const [field, value] of [
    ['signInUrl', origin + '/help.html'],
    ['signInUrl', origin + '/sign-in?return=//elsewhere.example'],
    ['signUpUrl', 'https://elsewhere.example/signup'],
  ]) {
    assert.throws(() => renderSite(templates, { ...authOnlyRoutes, [field]: value }, requireAccounts), /direct release URL/);
  }
});

test('the existing account page hosts enabled owner sign-in without opening public enrollment', () => {
  const ownerAuthUrl = origin + '/api/ask-owner/auth';
  const pages = renderSite(templates, { ownerAuthUrl });
  assert.match(pages['index.html'], /href="\.\/account\.html">Sign in<\/a>/);
  assert.match(pages['account.html'], /<h1 id="page-title">Sign in to Ask PAIGE<\/h1>/);
  assert.match(pages['account.html'], /data-owner-password action="https:\/\/ask\.paigeagent\.ai\/api\/ask-owner\/auth\/sign-in" method="post"/);
  assert.match(pages['account.html'], /type="password" name="password" autocomplete="current-password"/);
  assert.match(pages['account.html'], /data-owner-code[^>]*hidden/);
  assert.match(pages['account.html'], /src="\.\/owner-sign-in\.mjs"/);
  assert.equal(pages['signup.html'], undefined);
  assert.doesNotMatch(renderSite(templates)['account.html'], /type="password"|owner-sign-in\.mjs/);
  for (const invalid of [ownerAuthUrl + 'path', ownerAuthUrl + '?other=1', 'https://elsewhere.test/api/ask-owner/auth']) {
    assert.throws(() => renderSite(templates, { ownerAuthUrl: invalid }), /direct release URL/);
  }
});

test('the owner account can open only the exact protected workspace URL', () => {
  const ownerAuthUrl = origin + '/api/ask-owner/auth';
  const ownerWorkspaceUrl = origin + '/app/';
  const active = renderSite(templates, { ownerAuthUrl, ownerWorkspaceUrl });
  assert.match(active['account.html'], /data-owner-workspace-link href="\/app\/">Open workspace/);
  assert.doesNotMatch(active['index.html'], /data-owner-workspace-link|data-owner-account-number/);
  assert.doesNotMatch(renderSite(templates, { ownerAuthUrl })['account.html'], /data-owner-workspace-link/);
  assert.throws(() => renderSite(templates, { ownerWorkspaceUrl }), /requires owner sign-in/);
  for (const value of [origin + '/app/new', origin + '/workspace.html', ownerWorkspaceUrl + '?next=elsewhere', 'https://elsewhere.test/app/']) {
    assert.throws(() => renderSite(templates, { ownerAuthUrl, ownerWorkspaceUrl: value }), /direct release URL/);
  }
});

test('configured account releases include dedicated signup and verification screens', () => {
  for (const release of [authOnlyRoutes, accountRoutes]) {
    const pages = renderSite(templates, release);
    const signup = pages['signup.html'];
    const verify = pages['verify-email.html'];
    assert.match(signup, /name="firstName"[^>]+autocomplete="given-name"/);
    assert.match(signup, /name="lastName"[^>]+autocomplete="family-name"/);
    assert.match(signup, /name="email"[^>]+autocomplete="email"/);
    assert.doesNotMatch(signup, /type="password"|name="code"/);
    assert.match(verify, /name="password"[^>]+autocomplete="new-password"/);
    assert.doesNotMatch(verify, /name="code"|one-time-code/);
    for (const page of [signup, verify]) {
      assert.match(page, /referrer" content="no-referrer"/);
      assert.match(page, /robots" content="noindex"/);
      assert.match(page, /type="module" src="\/account-enrollment\.mjs"/);
      assert.doesNotMatch(page, /<form[^>]+method="get"|<script[^>]+src="https?:/);
    }
  }
  for (const release of [{}, { signUpUrl: accountRoutes.signUpUrl }]) {
    const pages = renderSite(templates, release);
    assert.equal(pages['signup.html'], undefined);
    assert.equal(pages['verify-email.html'], undefined);
  }
});

test('email verification clears the fragment and keeps only one link in memory', () => {
  const changes = [];
  const read = (hash) => readVerificationLink({
    location: { hash, pathname: '/verify-email' },
    history: { replaceState(...args) { changes.push(args); } },
  });
  assert.equal(read('#enrollment=fixture-link'), 'fixture-link');
  assert.equal(read('#enrollment=first&enrollment=second'), '');
  assert.equal(read('#main'), '');
  assert.deepEqual(changes, [[null, '', '/verify-email'], [null, '', '/verify-email']]);
});

test('enrollment uses fixed same-origin requests and exact acknowledgements', async () => {
  const calls = [];
  const run = (action, fields, reply) => requestEnrollment(action, fields, async (path, options) => {
    calls.push([path, options]);
    return reply;
  });
  const profile = { firstName: 'Maya', lastName: 'García', email: 'maya@example.test' };
  const proof = { link: 'fixture-link', password: 'fixture-passphrase' };
  assert.equal(await run('register', profile, Response.json({ next: 'check_email' }, { status: 202 })), 'check_email');
  assert.equal(await run('resend', { email: profile.email }, Response.json({ next: 'unknown' }, { status: 202 })), 'unavailable');
  assert.equal(await run('complete', proof, new Response(null, { status: 204 })), 'verified');
  assert.deepEqual(calls.map(([path, { body }]) => [path, JSON.parse(body)]), [
    ['/api/cloud/auth/register', profile],
    ['/api/cloud/auth/register/resend', { email: profile.email }],
    ['/api/cloud/auth/register/complete', proof],
  ]);
  for (const [, options] of calls) {
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
  }
});

test('link completion recognizes recoverable failures and never retries an unknown result', async () => {
  for (const [status, error] of [[400, 'invalid_enrollment_link'], [400, 'invalid_password'],
    [429, 'try_again_later'], [503, 'enrollment_password_unverified']]) {
    assert.equal(await requestEnrollment('complete', {}, async () => Response.json({ error }, { status })), error);
  }
  let requests = 0;
  const result = await requestEnrollment('complete', {}, async () => {
    requests += 1;
    throw new Error('lost acknowledgement');
  });
  assert.equal(result, 'unavailable');
  assert.equal(requests, 1);
  assert.equal(await requestEnrollment('complete', {}, async () => ({ redirected: true, status: 204 })), 'unavailable');
});

function accountFixture(responses, options) {
  const nodes = Object.fromEntries(['status', 'guest', 'signed-in', 'retry', 'sign-out'].map((name) => [name, new EventTarget()]));
  const requests = [];
  const view = { querySelector: (selector) => nodes[selector.slice(14, -1)] };
  const session = mountAccountSession(view, async (path, options) => {
    requests.push([path, options]);
    const response = responses.shift();
    if (response instanceof Error) throw response;
    return response;
  }, options);
  return { nodes, requests, ...session };
}

test('account state is re-read after sign-out and a new visit', async () => {
  const { nodes, requests, refresh, signOut } = accountFixture([
    { status: 204 }, { status: 204 }, { status: 401 }, { status: 401 },
  ]);
  await refresh();
  assert.equal(nodes['signed-in'].hidden, false);
  assert.equal(nodes.guest.hidden, true);
  await signOut();
  assert.match(nodes.status.textContent, /^You’re signed out/);
  await refresh();
  assert.equal(nodes['signed-in'].hidden, true);
  assert.equal(nodes.guest.hidden, false);
  assert.equal(nodes.retry.hidden, true);
  assert.deepEqual(requests.map(([path, options]) => [path, options.method]), [
    ['/api/cloud/auth/session', 'GET'], ['/api/cloud/auth/sign-out', 'POST'],
    ['/api/cloud/auth/session', 'GET'], ['/api/cloud/auth/session', 'GET'],
  ]);
  for (const [, options] of requests) {
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
  }
});

test('unexpected session evidence shows recovery without asserting a session', async () => {
  for (const response of [{ status: 200 }, { status: 204, redirected: true }, { status: 403 }, { status: 503 }, new Error('offline')]) {
    const { nodes, refresh } = accountFixture([response]);
    await refresh();
    assert.equal(nodes['signed-in'].hidden, true);
    assert.equal(nodes.guest.hidden, false);
    assert.equal(nodes.retry.hidden, false);
    assert.match(nodes.status.textContent, /couldn’t check your sign-in/);
  }
});

test('a lost sign-out reply is reconciled once and never claims success if still signed in', async () => {
  const { nodes, requests, refresh, signOut } = accountFixture([
    { status: 204 }, new Error('connection interrupted'), { status: 204 },
  ]);
  await refresh();
  await Promise.all([signOut(), signOut()]);
  assert.equal(requests.filter(([, request]) => request.method === 'POST').length, 1);
  assert.equal(nodes['signed-in'].hidden, false);
  assert.match(nodes.status.textContent, /couldn’t sign you out/);
});

test('owner sign-out distinguishes confirmed revocation from a local exit', async () => {
  for (const result of [{ status: 204 }, { status: 503 }, new Error('acknowledgment lost')]) {
    const { nodes, requests, refresh, signOut } = accountFixture([{ status: 204 }, result, { status: 401 }],
      { base: '/api/ask-owner/auth', signedOutMessage: '' });
    await refresh();
    await signOut();
    assert.equal(nodes.guest.hidden, false);
    assert.equal(nodes['signed-in'].hidden, true);
    assert.equal(requests[1][0], '/api/ask-owner/auth/sign-out');
    assert.match(requests[1][1].headers['x-amz-content-sha256'], /^[a-f0-9]{64}$/);
    if (result.status === 204) assert.equal(nodes.status.textContent, '');
    else assert.match(nodes.status.textContent, /Signed out on this device.*couldn’t confirm/);
  }
});

test('public entry shows access without a simulated app or an unqualified form', () => {
  const site = renderSite(templates);
  assert.match(site['index.html'], /<h1 id="hero-title"><span>Go beyond answers\.<\/span> <span>Accomplish more\.<\/span><\/h1>/);
  assert.match(site['index.html'], /<p class="hero-subtitle"><span>Meet Ask PAIGE\. A new vision for intelligent work\.<\/span> <span>Think, research, create, and move things forward—all through conversation\.<\/span><\/p>/);
  assert.match(site['index.html'], /href="#capabilities">Explore capabilities/);
  assert.match(site['index.html'], /href="\.\/access\.html">Check availability/);
  assert.match(site['index.html'], /Web chat is coming/);
  assert.match(site['access.html'], /Web chat is coming/);
  assert.match(site['account.html'], /Sign-in from this website is coming/);
  assert.doesNotMatch(site['workspace.html'], /Start with a request/);
  for (const html of Object.values(site)) {
    assert.doesNotMatch(html, /Field Notes Studio|Illustrative workspace|start-chat-form|Download for Windows|private preview|\{\{\w+\}\}/);
  }
});

test('the homepage capability choices each control one worked example', () => {
  const home = renderSite(templates)['index.html'];
  const options = [...home.matchAll(/name="capability" id="capability-([\w-]+)" aria-controls="(example-[\w-]+)"( checked)?>/g)];
  assert.deepEqual(options.map(([, name]) => name), [
    'think', 'research', 'computer', 'learn', 'work', 'build', 'create', 'customize',
  ]);
  assert.deepEqual(options.filter(([, , , checked]) => checked).map(([, name]) => name), ['think']);
  for (const [, name, example] of options) {
    assert.equal(example, 'example-' + name);
    const panel = home.slice(home.indexOf(`id="${example}"`)).split('</article>')[0];
    assert.equal(home.split(`id="${example}"`).length, 2);
    assert.match(panel, /Example request/);
    assert.match(panel, /Example result/);
  }
});

test('the homepage carries the full product tour through to a working closing action', () => {
  const home = renderSite(templates)['index.html'];
  const story = [...home.matchAll(/<section class="home-story[^"]*"(?: id="([\w-]+)")? aria-labelledby="(home-[\w-]+-title)">/g)];
  assert.deepEqual(story.map(([, id, headingId]) => [id, headingId]), [
    ['conversation', 'home-conversation-title'],
    ['teach', 'home-teach-title'],
    ['work', 'home-work-title'],
    ['skills', 'home-skills-title'],
    ['solutions', 'home-solutions-title'],
    ['trust', 'home-trust-title'],
    [undefined, 'home-closing-title'],
  ]);
  const tour = home.match(/<nav class="home-tour" aria-label="On this page">([\s\S]*?)<\/nav>/)?.[1] ?? '';
  assert.deepEqual([...tour.matchAll(/href="#([\w-]+)"/g)].map(([, id]) => id),
    story.flatMap(([, id]) => id ? [id] : []));
  assert.match(home, /href="\.\/use-cases\.html#case-compare">See an example result/);
  assert.match(renderSite(templates, authOnlyRoutes)['index.html'],
    /aria-labelledby="home-closing-title">[\s\S]*?href="https:\/\/ask\.paigeagent\.ai\/signup">Get access/);
  assert.match(renderSite(templates, accountRoutes)['index.html'],
    /aria-labelledby="home-closing-title">[\s\S]*?href="#start-chat">Start a conversation/);
});

test('all navigation, footers and calls to action lead to real pages or anchors', () => {
  const site = renderSite(templates);
  for (const page of sitePages) {
    const html = site[page.file];
    assert.equal([...html.matchAll(/<h1[\s>]/g)].length, 1, page.file);
    assert.equal([...html.matchAll(/<link rel="canonical"/g)].length, 1, page.file);
    assert.match(html, /aria-label="Site directory"/, page.file);
    assert.match(html, /href="\.\/sdks\.html">SDKs and tools/, page.file);
    const primary = [...html.matchAll(/<nav class="(?:site|compact)-nav" aria-label="Main navigation">([\s\S]*?)<\/nav>/g)];
    assert.equal(primary.length, 2, page.file);
    for (const [, nav] of primary) {
      for (const item of sitePages.filter((entry) => entry.nav)) {
        assert.equal(nav.split(`href="./${item.file}"`).length - 1, 1, page.file);
      }
      assert.equal([...nav.matchAll(/aria-current="page"/g)].length, page.nav ? 1 : 0, page.file);
      if (page.nav) assert.ok(nav.includes(`href="./${page.file}" aria-current="page"`), page.file);
    }
    const ids = [...html.matchAll(/ id="([\w-]+)"/g)].map((match) => match[1]);
    assert.equal(new Set(ids).size, ids.length, page.file);
    for (const [, path] of html.matchAll(/href="((?:\.\/|#)[^"]+)"/g)) {
      if (['./landing.css', './instrument-sans.woff2', './paige-command-mark.svg', './favicon.png'].includes(path)) continue;
      const link = new URL(path, origin + '/' + page.file);
      const found = site[link.pathname.slice(1)];
      assert.ok(found, page.file + ' -> ' + path);
      if (link.hash) assert.ok(found.includes(' id="' + link.hash.slice(1) + '"'), page.file + ' -> ' + path);
    }
  }
  assert.match(site['account.html'], /name="robots" content="noindex"/);
});

test('indexable pages have distinct search metadata, a canonical URL and the approved favicon', async () => {
  const site = renderSite(templates);
  const titles = new Set();
  const descriptions = new Set();
  for (const page of sitePages.filter((entry) => entry.index !== false)) {
    const html = site[page.file];
    titles.add(html.match(/<title>([^<]+)<\/title>/)?.[1]);
    descriptions.add(html.match(/<meta name="description" content="([^"]+)"\s*>/)?.[1]);
    const path = page.file === 'index.html' ? '/' : '/' + page.file;
    assert.ok(html.includes(`rel="canonical" href="${origin}${path}"`));
    assert.ok(html.includes(`property="og:image" content="${origin}/favicon.png"`));
    assert.match(html, /rel="icon" href="\.\/favicon\.png" type="image\/png" sizes="256x256"/);
    assert.doesNotMatch(html, /name="keywords"|name="robots" content="noindex"/);
  }
  assert.equal(titles.size, 10);
  assert.equal(descriptions.size, 10);
  assert.ok(!titles.has(undefined) && !descriptions.has(undefined));
  assert.match(site['index.html'], /<script type="application\/ld\+json">\{[^<]*"@type":"WebSite"/);
  const icon = await readFile(new URL('favicon.png', import.meta.url));
  assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(icon.readUInt32BE(16), 256);
  assert.equal(icon.readUInt32BE(20), 256);
});

test('developer and SDK pages link to qualified documentation and read-only tools', () => {
  const site = renderSite(templates);
  assert.match(site['developers.html'], /paigecloud\.tech\/sign-in\?from=integrations">Sign in to PAIGE Cloud/);
  assert.match(site['sdks.html'], /paigecloud\.tech\/sign-in\?from=integrations">Check access in PAIGE Cloud/);
  assert.match(site['sdks.html'], /developer-platform\/README\.md">Read the PAIGE Cloud source guide/);
  assert.match(site['developers.html'].replaceAll('<wbr>', ''), /GET \/api\/cloud\/v1\/organizations\/\{organization\}\/projects\/\{project\}\/applications\/\{application\}\/environments\/\{environment\}\/services/);
  assert.match(site['developers.html'], /<dt>404 · Operation unavailable<\/dt><dd>Check the operation catalog/);
  assert.match(site['developers.html'], /<dt>429 · Request limit reached<\/dt><dd>Wait, then retry the read\./);
  for (const page of ['developers.html', 'integrations.html']) {
    assert.match(site[page], /PAIGE Cloud is still testing self-service production deployment and rollback\./);
  }
  assert.match(site['developers.html'], /X-Paige-Engineering-Agent/);
  assert.match(site['sdks.html'], /Node\.js 22 or later/);
  assert.match(site['sdks.html'], /read_service_catalog/);
  assert.match(site['sdks.html'], /Package publication is pending/);
  assert.doesNotMatch(site['sdks.html'], /npm install|pip install/);
});

test('the published access list names separate web, desktop and mobile options', () => {
  const access = renderSite(templates)['access.html'];
  for (const heading of ['Web', 'Desktop', 'Windows', 'macOS', 'Mobile', 'iOS', 'Android']) {
    assert.match(access, new RegExp('<h[34]>' + heading + '</h[34]>'));
  }
  assert.match(access, /Chromebooks and Linux laptops/);
  assert.match(access, /Planned for the App Store/);
  assert.match(access, /Planned for Google Play/);
  assert.match(access, /Plans and pricing will be listed here when they’re published/);
  assert.match(access, /href="\.\/use-cases\.html#case-compare">See an example result/);
  assert.doesNotMatch(access, /Windows desktop|View on Google Play|View on the App Store|Download for Mac/);
});

test('the beta waitlist is advertised only for the exact configured endpoint without opening account signup', () => {
  const route = origin + '/api/beta-waitlist';
  const site = renderSite(templates, { waitlistUrl: route });
  assert.match(site['index.html'], /href="#beta-waitlist">Join the Beta Waitlist/);
  for (const { file } of sitePages) {
    assert.match(site[file], /class="account-nav"[^>]*>[\s\S]*?href="\.\/index\.html#beta-waitlist">Join beta<\/a>/, file);
  }
  assert.match(site['index.html'], /form action="https:\/\/ask\.paigeagent\.ai\/api\/beta-waitlist" method="post"/);
  assert.match(site['index.html'], /name="email" type="email"[^>]*required/);
  assert.match(site['index.html'], /name="name" type="text"[^>]*autocomplete="name"/);
  assert.match(site['index.html'], /name="company" type="text"[^>]*autocomplete="organization"/);
  assert.match(site['index.html'], /src="\.\/beta-waitlist\.mjs"/);
  assert.doesNotMatch(site['index.html'], /start-chat-form|https:\/\/ask\.paigeagent\.ai\/signup/);
  assert.doesNotMatch(renderSite(templates)['index.html'], /data-beta-waitlist|Join the Beta Waitlist/);
  for (const unsafe of [origin + '/signup', route + '?debug=1', 'https://other.example/api/beta-waitlist']) {
    assert.throws(() => renderSite(templates, { waitlistUrl: unsafe }), /direct release URL/);
  }
});

test('individual platform releases and access requests never enable other products', () => {
  const web = renderSite(templates, { appUrl: origin + '/app' });
  assert.match(web['access.html'], /Open Ask PAIGE/);
  assert.doesNotMatch(web['access.html'], /See an example result/);
  assert.doesNotMatch(web['index.html'], /start-chat-form/);

  const releases = [
    ['windowsDownloadUrl', origin + '/downloads/Ask-PAIGE.msix', 'Download for Windows'],
    ['macDownloadUrl', origin + '/downloads/Ask-PAIGE.dmg', 'Download for Mac'],
    ['iosAppStoreUrl', appStoreFixture, 'View on the App Store'],
    ['androidPlayStoreUrl', googlePlayFixture, 'View on Google Play'],
    ['requestAccessUrl', origin + '/request-access', 'Request access'],
  ];
  for (const [field, url, label] of releases) {
    const access = renderSite(templates, { [field]: url })['access.html'];
    assert.ok(access.includes('href="' + url + '">' + label));
    assert.doesNotMatch(access, /Open Ask PAIGE/);
    const hasDownload = field !== 'requestAccessUrl';
    const title = hasDownload ? 'Downloads and availability' : 'Availability';
    const navLabel = hasDownload ? 'Downloads' : 'Availability';
    assert.ok(access.includes(`<h1 id="page-title">${title}</h1>`));
    assert.ok(access.includes(`href="./access.html" aria-current="page">${navLabel}</a>`));
    assert.equal(access.includes('See an example result'), hasDownload);
    for (const [otherField, , otherLabel] of releases) {
      if (otherField !== field) assert.ok(!access.includes(otherLabel), field + ' showed ' + otherLabel);
    }
  }
});

test('a qualified protected entry and both account choices enable the real form', () => {
  const site = renderSite(templates, accountRoutes);
  assert.match(site['index.html'], /class="button primary" href="#start-chat">Start a conversation/);
  assert.match(site['index.html'], /<form id="start-chat-form" action="https:\/\/ask\.paigeagent\.ai\/app\/new"/);
  assert.match(site['index.html'], /src="\.\/start-chat\.mjs"/);
  assert.match(site['index.html'], /id="start-chat-account" href="\.\/account\.html">Sign in or create an account/);
  assert.match(site['workspace.html'], /href="\.\/index\.html#start-chat">Start with a request/);
  assert.doesNotMatch(site['index.html'], /<textarea[^>]+name=/);
  assert.match(site['account.html'], /href="https:\/\/ask\.paigeagent\.ai\/signup">Create an account/);
  assert.match(site['account.html'], /href="https:\/\/ask\.paigeagent\.ai\/sign-in">Sign in/);
  assert.throws(() => renderSite(templates, { startChatUrl: accountRoutes.startChatUrl }));
  assert.throws(() => renderSite(templates, { ...accountRoutes, signInUrl: accountRoutes.signUpUrl }));
});

test('the production build cannot render an information-only site or incomplete account choices', () => {
  const options = { requireChat: true };
  assert.throws(() => renderSite(templates, {}, options), /needs startChatUrl/);
  for (const field of ['startChatUrl', 'signInUrl', 'signUpUrl']) {
    const incomplete = { ...accountRoutes };
    delete incomplete[field];
    assert.throws(() => renderSite(templates, incomplete, options), /needs startChatUrl/);
  }
  assert.throws(() => renderSite(templates, {
    ...accountRoutes, signInUrl: accountRoutes.signUpUrl,
  }, options), /signInUrl must be a direct release URL/);
  assert.throws(() => renderSite(templates, {
    ...accountRoutes, signUpUrl: 'https://elsewhere.example/account',
  }, options), /direct release URL/);
  assert.deepEqual(renderSite(templates, accountRoutes, options), renderSite(templates, accountRoutes));
});

test('ordinary site pages cannot stand in for protected production routes', () => {
  for (const [field, path] of [
    ['appUrl', '/workspace.html'],
    ['startChatUrl', '/help.html'],
    ['signInUrl', '/trust.html'],
    ['signUpUrl', '/access.html'],
  ]) {
    assert.throws(() => renderSite(templates, { ...accountRoutes, [field]: origin + path }, {
      requireChat: true,
    }), new RegExp(`${field} must be a direct release URL`));
  }
});

test('a same-tab draft stores text without putting it in the destination URL', () => {
  const storage = new Map();
  const setItem = storage.set.bind(storage);
  const now = 1_797_125_270_000;
  const text = 'Please review "Budget" & prepare a decision.';
  const url = stagePublicDraft('  ' + text + '  ', accountRoutes.startChatUrl, origin + '/', { setItem }, now);
  assert.equal(url, origin + '/app/new?entry=website');
  assert.deepEqual(JSON.parse(storage.get(publicDraftKey)), { text, createdAt: now });
  assert.equal(storage.size, 1);
});

test('invalid drafts and foreign or ambiguous targets are rejected before writing storage', () => {
  const storage = { setItem() { assert.fail('Invalid input was stored'); } };
  for (const text of [' ', 'x'.repeat(maxDraftLength + 1)]) {
    assert.throws(() => stagePublicDraft(text, accountRoutes.startChatUrl, origin, storage), /invalid_draft/);
  }
  for (const target of ['https://elsewhere.example/app', 'blob:' + origin + '/app', origin + '/app?x=y', origin + '/', origin + '/app#resume']) {
    assert.throws(() => stagePublicDraft('Start a chat', target, origin, storage), /invalid_destination/);
  }
  assert.throws(() => stagePublicDraft('Keep my text', accountRoutes.startChatUrl, origin, {
    setItem() { throw new Error('storage denied'); },
  }), /storage denied/);
});

test('qualified pricing, policy, status and release notes use real footer links', () => {
  const resources = [
    ['pricingUrl', '/pricing', 'Pricing'], ['supportUrl', '/support', 'Support'],
    ['privacyUrl', '/privacy', 'Privacy'], ['termsUrl', '/terms', 'Terms of use'],
    ['securityUrl', '/security', 'Security'], ['statusUrl', '/status', 'Service status'],
    ['releaseNotesUrl', '/release-notes', 'Release notes'],
  ];
  const config = Object.fromEntries(resources.map(([field, path]) => [field, origin + path]));
  const site = renderSite(templates, config);
  for (const [, path, label] of resources) {
    assert.ok(site['index.html'].includes('href="' + origin + path + '">' + label + '<'));
  }
  assert.match(site['access.html'], /See the published Ask PAIGE plans and pricing/);
});

test('release links accept only direct and expected HTTPS destinations', () => {
  const invalid = [
    { appUrl: 'https://preview.example.com/sign-in' },
    { appUrl: 'https://ask.paigeagent.ai.example.com/app' },
    { appUrl: origin + '/' },
    { appUrl: origin + '/app?token=preview' },
    { appUrl: origin + '/#access' },
    { appUrl: 'http://ask.paigeagent.ai/app' },
    { appUrl: 'https://name@ask.paigeagent.ai/app' },
    { appUrl: 'javascript:alert(1)' },
    { windowsDownloadUrl: origin + '/downloads/' },
    { windowsDownloadUrl: 'blob:' + origin + '/App.msix' },
    { macDownloadUrl: origin + '/downloads/Ask-PAIGE.exe' },
    { iosAppStoreUrl: 'https://apps.apple.com/us/developer/sample/id1234567890' },
    { iosAppStoreUrl: appStoreFixture + '?ref=campaign' },
    { androidPlayStoreUrl: 'https://play.google.com/store/search?q=sample' },
    { androidPlayStoreUrl: googlePlayFixture + '&id=com.example.duplicate' },
    { androidPlayStoreUrl: googlePlayFixture + '&token=private' },
    { supportUrl: 'mailto:someone@example.com' },
    { privacyUrl: 42 },
    { signupUrl: origin + '/signup' },
  ];
  for (const options of invalid) assert.throws(() => renderSite(templates, options));
});
