import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const source = new URL('./', import.meta.url);
const publicOrigin = 'https://ask.paigeagent.ai';
export const sitePages = [
  {
    file: 'index.html', label: 'Home', title: 'Ask PAIGE | AI Workspace for People and Teams',
    description: 'Tell PAIGE what you need, show her how you work, or teach her a process. Explore an AI workspace designed for collaboration and authorized delegation.',
  },
  {
    file: 'workspace.html', label: 'Workspace', title: 'AI Workspace and Workbench | Ask PAIGE', nav: true,
    description: 'See how Ask PAIGE connects conversation, work in progress, versions, approvals, and saved work in one workspace.',
  },
  {
    file: 'use-cases.html', label: 'Use cases', title: 'AI Use Cases for Research, Coding and Team Work | Ask PAIGE', nav: true,
    description: 'Explore ways to use Ask PAIGE to compare sources, review a website or code change, teach a workflow, and delegate work over time.',
  },
  {
    file: 'integrations.html', label: 'Integrations', title: 'AI Integrations, GitHub and Connected Tools | Ask PAIGE', nav: true,
    description: 'Explore how Ask PAIGE connects to authorized sources and PAIGE applications, and see GitHub repository and delivery availability in PAIGE Cloud.',
  },
  {
    file: 'connections.html', label: 'Connection setup', title: 'Connect Accounts and Tools | Ask PAIGE',
    description: 'Learn to choose an account and workspace, review permissions, verify a connection, and reconnect or revoke access in Ask PAIGE.',
  },
  {
    file: 'developers.html', label: 'Developers', title: 'PAIGE Cloud Developer Platform and API | Ask PAIGE', nav: true,
    description: 'Find PAIGE Cloud developer access, a scoped REST API example, GitHub connection guidance, and the permissions your application or agent needs.',
  },
  {
    file: 'sdks.html', label: 'SDKs', title: 'PAIGE Cloud SDK, CLI, MCP and REST API | Ask PAIGE', nav: true,
    description: 'Explore the PAIGE Cloud JavaScript SDK source, CLI, stdio MCP adapter, and REST API. Check availability and find the first service catalog example.',
  },
  {
    file: 'trust.html', label: 'Trust', title: 'AI Permissions, Approvals and Trust | Ask PAIGE', nav: true,
    description: 'See how Ask PAIGE uses workspace roles, connection permissions, approvals, and saved evidence to support oversight of AI work.',
  },
  {
    file: 'access.html', label: 'Availability', title: 'Ask PAIGE Availability | Web, Desktop and Mobile', nav: true,
    description: 'Check Ask PAIGE access in a browser, including Chromebooks and Linux, and see availability for Windows, Mac, iOS, and Android.',
  },
  {
    file: 'help.html', label: 'Help', title: 'Ask PAIGE Help | Accounts, Connections and Saved Work',
    description: 'Get help with Ask PAIGE access, Workbench, expired connections, saved work, and account or workspace privacy controls.',
  },
  { file: 'account.html', label: 'Your account', description: 'Sign in or create an Ask PAIGE account.', index: false },
];
const fields = new Set([
  'appUrl', 'startChatUrl', 'signInUrl', 'signUpUrl', 'requestAccessUrl', 'windowsDownloadUrl', 'macDownloadUrl',
  'iosAppStoreUrl', 'androidPlayStoreUrl', 'pricingUrl', 'supportUrl',
  'privacyUrl', 'termsUrl', 'securityUrl', 'statusUrl', 'releaseNotesUrl', 'waitlistUrl', 'ownerAuthUrl', 'ownerWorkspaceUrl',
]);
const directHost = { origin: publicOrigin, path: /^\/.+/ };
const releaseDestinations = {
  appUrl: { ...directHost, path: /^\/app\/?$/ },
  startChatUrl: { ...directHost, path: /^\/app\/new$/ },
  signInUrl: { ...directHost, path: /^\/sign-in$/ },
  signUpUrl: { ...directHost, path: /^\/signup$/ },
  waitlistUrl: { ...directHost, path: /^\/api\/beta-waitlist$/ },
  ownerAuthUrl: { ...directHost, path: /^\/api\/ask-owner\/auth$/ },
  ownerWorkspaceUrl: { ...directHost, path: /^\/app\/$/ },
  windowsDownloadUrl: { ...directHost, path: /\.(?:exe|msi|msix|msixbundle)$/i },
  macDownloadUrl: { ...directHost, path: /\.(?:dmg|pkg)$/i },
  iosAppStoreUrl: {
    origin: 'https://apps.apple.com',
    path: /^\/(?:[a-z]{2}\/)?app\/(?:[a-z0-9-]+\/)?id\d+\/?$/i,
  },
  androidPlayStoreUrl: {
    origin: 'https://play.google.com',
    path: /^\/store\/apps\/details$/,
    query: /^\?id=[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/i,
  },
};
const assets = ['landing.css', 'start-chat.mjs', 'account-session.mjs', 'paige-command-mark.svg', 'favicon.png', 'instrument-sans.woff2', 'instrument-sans-OFL.txt'];
const commercialAccountAssets = ['account.css', 'account.js'];
const enrollmentPages = [
  { file: 'signup.html', view: 'signup', title: 'Create your account' },
  { file: 'verify-email.html', view: 'verify', title: 'Verify your email' },
];
const enrollmentScript = 'account-enrollment.mjs';
const stableFileTime = new Date('2000-01-01T00:00:00Z');

function escapeHtml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function releaseUrl(value, field) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`${field} must be a public HTTPS URL.`);
  const url = URL.parse(value);
  const { origin, path, query = /^$/ } = releaseDestinations[field] ?? directHost;
  if (url?.protocol !== 'https:' || url.origin !== origin || url.username || url.password || url.hash
    || !path.test(url.pathname) || !query.test(url.search)) {
    throw new Error(`${field} must be a direct release URL on ${origin}.`);
  }
  return escapeHtml(url.href);
}

function releaseContent(release, { requireChat, requireAccounts }) {
  if (!release || typeof release !== 'object' || Array.isArray(release)
    || Object.keys(release).some((key) => key !== 'commercialAccount' && !fields.has(key))) {
    throw new Error(`Release configuration supports these fields: ${[...fields, 'commercialAccount'].join(', ')}.`);
  }
  const urls = Object.fromEntries([...fields].map((field) => [field, releaseUrl(release[field], field)]));
  const {
    appUrl, startChatUrl, signInUrl, signUpUrl, requestAccessUrl, windowsDownloadUrl, macDownloadUrl, iosAppStoreUrl,
    androidPlayStoreUrl, pricingUrl, supportUrl, privacyUrl, termsUrl, securityUrl, statusUrl, releaseNotesUrl, waitlistUrl,
    ownerAuthUrl, ownerWorkspaceUrl,
  } = urls;
  if (ownerWorkspaceUrl && !ownerAuthUrl) throw new Error('The owner workspace requires owner sign-in.');
  if (release.commercialAccount !== undefined && release.commercialAccount !== true) {
    throw new Error('commercialAccount must be true when configured.');
  }
  if (release.commercialAccount && (!ownerAuthUrl || !ownerWorkspaceUrl || signInUrl || signUpUrl)) {
    throw new Error('The commercial account page requires its same-origin owner-auth and workspace routes.');
  }
  if ((requireChat || startChatUrl) && (!startChatUrl || !signInUrl || !signUpUrl)) {
    throw new Error('The public chat entry needs startChatUrl and distinct signInUrl and signUpUrl destinations.');
  }
  const button = (url, label, style = 'primary') => `<a class="button ${style}" href="${url}">${label}</a>`;
  const webUrl = appUrl ?? startChatUrl;
  const hasAccountRoutes = Boolean(signInUrl && signUpUrl);
  const hasDownloads = Boolean(windowsDownloadUrl || macDownloadUrl || iosAppStoreUrl || androidPlayStoreUrl);
  const accountsOnly = hasAccountRoutes && !webUrl;
  if (requireAccounts && !accountsOnly) {
    throw new Error('The account release requires both Ask sign-in and signup routes and must omit appUrl and startChatUrl.');
  }
  const webAction = webUrl ? button(webUrl, 'Open Ask PAIGE')
    : requestAccessUrl ? button(requestAccessUrl, 'Request access') : '';
  const windowsAction = windowsDownloadUrl ? button(windowsDownloadUrl, 'Download for Windows') : '';
  const macAction = macDownloadUrl ? button(macDownloadUrl, 'Download for Mac') : '';
  const iosAction = iosAppStoreUrl ? button(iosAppStoreUrl, 'View on the App Store') : '';
  const androidAction = androidPlayStoreUrl ? button(androidPlayStoreUrl, 'View on Google Play') : '';
  const accessAction = button('./access.html', 'Check availability', webAction ? 'secondary' : 'primary');
  const accountActions = hasAccountRoutes
    ? button(signUpUrl, 'Create an account') + button(signInUrl, 'Sign in', 'secondary')
    : '';
  const workspaceActions = startChatUrl ? button('./index.html#start-chat', 'Start with a request') : accessAction;
  const homeEntry = startChatUrl ? button('#start-chat', 'Start a conversation')
    : hasAccountRoutes ? button(signUpUrl, 'Get access') : webAction;
  const startChat = startChatUrl
    ? `<section class="start-panel" id="start-chat" aria-label="Start a conversation">
      <form id="start-chat-form" action="${startChatUrl}" method="get">
        <label for="start-chat-text">What would you like PAIGE to help with?</label>
        <textarea id="start-chat-text" rows="3" maxlength="8000" required aria-describedby="start-chat-help"></textarea>
        <div class="start-panel-footer">
          <p id="start-chat-help">Your message opens as an editable draft in a new chat.</p>
          <button class="button primary" type="submit" disabled>Start a chat</button>
        </div>
        <p class="start-feedback" role="alert" hidden></p>
      </form>
      <a class="start-account-link" id="start-chat-account" href="./account.html">Sign in or create an account</a>
      <noscript><p>${button(webUrl, 'Open Ask PAIGE')}</p></noscript>
      <script type="module" src="./start-chat.mjs"></script>
    </section>`
    : `<section class="start-panel start-availability" id="start-chat" aria-label="Web access">
      <p>${webUrl ? 'Open Ask PAIGE to start working.' : 'Web chat is coming.'}</p>
      <div class="page-actions">${accountsOnly ? accountActions : webAction + accessAction}</div>
    </section>`;
  const accountMessage = accountsOnly ? 'Web chat is coming.'
    : hasAccountRoutes ? 'Sign in or create an account to continue. Return in this tab to open any draft you brought from the homepage.'
      : 'Ask PAIGE is in private testing. Sign-in from this website is coming.';
  const accountSession = accountsOnly ? `
  <div class="page-actions" data-account-signed-in hidden>
    <button class="button secondary" type="button" data-account-sign-out>Sign out</button>
  </div>
  <button class="button secondary" type="button" data-account-retry hidden>Check sign-in again</button>
  <script type="module" src="./account-session.mjs"></script>` : '';
  const ownerForm = ownerAuthUrl ? `<div data-account-guest hidden>
    <form class="owner-form" data-owner-password action="${ownerAuthUrl}/sign-in" method="post">
      <label for="owner-email">Email address</label>
      <input id="owner-email" type="email" name="email" autocomplete="username" maxlength="254" required>
      <label for="owner-password">Password</label>
      <input id="owner-password" type="password" name="password" autocomplete="current-password" maxlength="256" required>
      <button class="button primary" type="submit" disabled>Sign in</button>
    </form>
    <form class="owner-form" data-owner-code action="${ownerAuthUrl}/verify-code" method="post" hidden>
      <p id="owner-code-instructions" data-owner-code-instructions></p>
      <label for="owner-code">Verification code</label>
      <input id="owner-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" aria-describedby="owner-code-instructions" required>
      <div class="page-actions">
        <button class="button primary" type="submit" disabled>Verify code</button>
        <button class="button secondary" type="button" data-owner-back>Back to sign in</button>
      </div>
    </form>
  </div>
  <div class="page-actions" data-account-signed-in hidden>
    ${ownerWorkspaceUrl ? `<a class="button primary" data-owner-workspace-link href="/app/">Open workspace</a>` : ''}
    <button class="button secondary" type="button" data-account-sign-out>Sign out</button>
  </div>
  <button class="button secondary" type="button" data-account-retry hidden>Check sign-in again</button>
  <noscript><p>Enable JavaScript to sign in.</p></noscript>
  <script type="module" src="./owner-sign-in.mjs"></script>` : '';
  const waitlistLabel = 'Join the Beta Waitlist';
  const waitlistEntry = waitlistUrl ? button('#beta-waitlist', waitlistLabel) : '';
  const betaAccess = !hasAccountRoutes || waitlistUrl ? `<section class="account-beta" id="beta-access" aria-labelledby="account-beta-title">
    <h2 id="account-beta-title">Beta access</h2>
    <p>${waitlistUrl ? 'Join the waitlist for an invitation to the Ask PAIGE beta.' : 'The beta waitlist is currently closed.'}</p>
    ${waitlistUrl ? button('./index.html#beta-waitlist', waitlistLabel) : ''}
  </section>` : '';
  const betaWaitlist = waitlistUrl ? `<section class="beta-waitlist" id="beta-waitlist" aria-labelledby="beta-waitlist-title">
    <div class="home-section-intro">
      <h2 id="beta-waitlist-title">${waitlistLabel}</h2>
      <p>Leave your email and we’ll let you know when Ask PAIGE beta access opens.</p>
    </div>
    <form action="${waitlistUrl}" method="post" data-beta-waitlist aria-describedby="beta-waitlist-use">
      <label for="beta-email">Email address</label>
      <input id="beta-email" name="email" type="email" maxlength="254" autocomplete="email" required>
      <label for="beta-name">Name <span>(optional)</span></label>
      <input id="beta-name" name="name" type="text" maxlength="120" autocomplete="name">
      <label for="beta-company">Company <span>(optional)</span></label>
      <input id="beta-company" name="company" type="text" maxlength="120" autocomplete="organization">
      <p id="beta-waitlist-use">We’ll use your email to contact you about the Ask PAIGE beta.</p>
      <button class="button primary" type="submit" disabled>${waitlistLabel}</button>
      <p class="beta-waitlist-status" role="status" tabindex="-1"></p>
      <noscript><p>Enable JavaScript to join the waitlist.</p></noscript>
    </form>
  </section><script type="module" src="./beta-waitlist.mjs"></script>` : '';
  const resourceLinks = [
    [pricingUrl, 'Pricing'], [supportUrl, 'Support'], [privacyUrl, 'Privacy'],
    [termsUrl, 'Terms of use'], [securityUrl, 'Security'], [statusUrl, 'Service status'],
    [releaseNotesUrl, 'Release notes'],
  ].filter(([url]) => url).map(([url, label]) => `<a href="${url}">${label}</a>`).join('\n          ');
  return {
    homePrimary: homeEntry || button('#capabilities', 'Explore capabilities'),
    closingPrimary: homeEntry || waitlistEntry || button('./use-cases.html#case-compare', 'See an example result'),
    betaWaitlist,
    betaAccess,
    startChat,
    workspaceActions,
    accountActions: ownerAuthUrl ? '' : accountActions,
    accountMessage: ownerAuthUrl ? '' : accountMessage,
    accountHeading: accountsOnly && !ownerAuthUrl ? 'Your Ask PAIGE account' : 'Sign in to Ask PAIGE',
    accountEntry: ownerAuthUrl ? ' data-owner-account' : accountsOnly ? ' data-account-session' : '',
    accountStatus: ownerAuthUrl || accountsOnly ? ' data-account-status role="status" tabindex="-1"' : '',
    accountGuestActions: !ownerAuthUrl && accountsOnly ? ' data-account-guest' : '',
    signupUrl: hasAccountRoutes ? signUpUrl : '',
    headerSignIn: hasAccountRoutes && !ownerAuthUrl ? signInUrl : './account.html',
    headerJoin: waitlistUrl ? ['./index.html#beta-waitlist', 'Join beta']
      : hasAccountRoutes ? [signUpUrl, 'Sign up'] : ['./account.html#beta-access', 'Beta access'],
    accountSession: ownerForm || accountSession,
    webStatus: webUrl ? 'Sign in to use Ask PAIGE on the web.'
      : requestAccessUrl ? 'Access requests are open.' : 'Web chat is coming.',
    availabilityLabel: hasDownloads ? 'Downloads' : 'Availability',
    availabilityHeading: hasDownloads ? 'Downloads and availability' : 'Availability',
    availabilityLead: webAction || hasAccountRoutes || hasDownloads
      ? 'Find the web, desktop, or mobile option for your device.'
      : 'Web chat and app downloads are in development. See what’s planned for your device.',
    accessWebAction: accountsOnly ? accountActions
      : webAction || (waitlistUrl ? button('./index.html#beta-waitlist', waitlistLabel)
        : button('./use-cases.html#case-compare', 'See an example result', 'secondary')),
    windowsStatus: windowsDownloadUrl ? 'Available for Windows x64.' : 'The Windows installer is in preparation.',
    windowsAction,
    macStatus: macDownloadUrl ? 'Available for macOS.' : 'The Mac app is planned.',
    macAction,
    iosStatus: iosAppStoreUrl ? 'Available on the App Store.' : 'Planned for the App Store.',
    iosAction,
    androidStatus: androidPlayStoreUrl ? 'Available on Google Play.' : 'Planned for Google Play.',
    androidAction,
    pricingAnswer: pricingUrl ? `<a href="${pricingUrl}">See the published Ask PAIGE plans and pricing.</a>`
      : 'Plans and pricing will be listed here when they’re published.',
    resourceLinks,
  };
}

function fill(template, entries) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    if (!Object.hasOwn(entries, name)) throw new Error(`Unknown page field ${name}.`);
    return entries[name];
  });
}

const canonicalPage = (page) => new URL(page.file === 'index.html' ? '/' : page.file, publicOrigin).href;
const websiteIdentity = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'Ask PAIGE',
  url: `${publicOrigin}/`,
  publisher: { '@type': 'Organization', name: 'PAIGE Agent AI Inc.', url: 'https://paigeagent.ai/' },
});

export async function readSiteTemplates() {
  const read = (name) => readFile(new URL(name, source), 'utf8');
  const pages = [...sitePages, ...enrollmentPages];
  const [layout, enrollmentLayout, commercialAccount, ...bodies] = await Promise.all(
    [read('index.html'), read('enrollment.html'), read('pages/account.html'),
      ...pages.map(({ file }) => read(`pages/${file === 'account.html' ? 'account-entry.html' : file}`))],
  );
  return { layout, enrollmentLayout, commercialAccount, bodies: Object.fromEntries(pages.map((page, index) => [page.file, bodies[index]])) };
}

export function renderSite({ layout, enrollmentLayout, commercialAccount, bodies }, release = {}, { requireChat = false, requireAccounts = false } = {}) {
  const content = releaseContent(release, { requireChat, requireAccounts });
  const pages = Object.fromEntries(sitePages.map((page) => {
    if (page.file === 'account.html' && release.commercialAccount) return [page.file, commercialAccount];
    const navigation = sitePages.filter((item) => item.nav).map((item) => {
      const active = item.file === page.file ? ' aria-current="page"' : '';
      const label = item.file === 'access.html' ? content.availabilityLabel : item.label;
      return `<a href="./${item.file}"${active}>${label}</a>`;
    });
    const [joinUrl, joinLabel] = content.headerJoin;
    const accountCurrent = page.file === 'account.html' && content.headerSignIn === './account.html' ? ' aria-current="page"' : '';
    return [page.file, fill(layout, {
      title: escapeHtml(page.title ?? `${page.label} | Ask PAIGE`),
      description: escapeHtml(page.description),
      canonical: canonicalPage(page),
      robots: page.index === false ? '<meta name="robots" content="noindex">' : '',
      socialImage: `${publicOrigin}/favicon.png`,
      siteIdentity: page.file === 'index.html' ? `<script type="application/ld+json">${websiteIdentity}</script>` : '',
      navigation: navigation.join('\n        '),
      headerAccount: `<a class="button header-sign-in" href="${content.headerSignIn}"${accountCurrent}>Sign in</a>
        <a class="button primary" href="${joinUrl}">${joinLabel}</a>`,
      availabilityHeading: content.availabilityHeading,
      resourceLinks: content.resourceLinks,
      body: fill(bodies[page.file], content),
    })];
  }));
  if (content.signupUrl) {
    for (const page of enrollmentPages) {
      pages[page.file] = fill(enrollmentLayout, {
        title: page.title,
        view: page.view,
        body: bodies[page.file],
      });
    }
  }
  return pages;
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function listHostedFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await listHostedFiles(new URL(`${entry.name}/`, directory), relative));
    else if (entry.isFile()) files.push(relative);
  }
  return files;
}

async function hostedWorkspaceFiles() {
  const built = new URL('../dist/', source);
  const shell = await readFile(new URL('owner-auth/workspace.html', source), 'utf8');
  const index = await readFile(new URL('index.html', built), 'utf8');
  for (const reference of ['src="/app/assets/index.mjs"', 'href="/app/assets/index.css"']) {
    if (!index.includes(reference)) {
      throw new Error(`The hosted app build is missing ${reference}. Run npm run build:hosted before the website build.`);
    }
    if (!shell.includes(reference)) throw new Error(`The owner workspace shell is missing ${reference}.`);
  }
  const references = [...shell.matchAll(/(?:src|href)="\/app\/([^"?#]+)"/g)].map((match) => match[1]);
  if (!references.length) throw new Error('The owner workspace must reference its hosted app assets.');
  const assets = await listHostedFiles(new URL('assets/', built), 'assets');
  for (const reference of references) {
    if (reference.startsWith('assets/') && !assets.includes(reference)) {
      throw new Error(`The owner workspace shell references a missing hosted asset: ${reference}.`);
    }
  }
  const required = new Set([...references.filter((reference) => !reference.startsWith('assets/')), ...assets]);
  const files = [];
  for (const relative of [...required].sort()) {
    if (!/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(relative) || relative.split('/').includes('..')
        || relative.split('/').some((segment) => segment.startsWith('.'))) {
      throw new Error(`The hosted app file ${relative} is not a public release path.`);
    }
    const url = new URL(relative, built);
    await readFile(url);
    files.push({ rel: relative, url });
  }
  return files;
}

async function build(configPath, options) {
  const config = configPath === undefined ? {} : JSON.parse(await readFile(configPath, 'utf8'));
  const generated = {
    ...renderSite(await readSiteTemplates(), config, options),
    'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitePages.filter((page) => page.index !== false).map((page) => `  <url><loc>${canonicalPage(page)}</loc></url>`).join('\n')}\n</urlset>\n`,
    'robots.txt': `User-agent: *\nSitemap: ${publicOrigin}/sitemap.xml\n`,
  };
  const hosted = config.ownerAuthUrl ? await hostedWorkspaceFiles() : [];
  const hostedByPath = new Map(hosted.map(({ rel, url }) => [`app/${rel}`, url]));
  const dist = new URL('./dist/', source);
  const archive = new URL('ask-paige-public-landing.zip', source);
  await mkdir(dist, { recursive: true });
  await rm(new URL('app/', dist), { recursive: true, force: true });
  const includesAccounts = Object.hasOwn(generated, 'signup.html');
  const includesLegacyOwnerForm = Boolean(config.ownerAuthUrl && !config.commercialAccount);
  const includesSession = includesAccounts || includesLegacyOwnerForm;
  const files = [...Object.keys(generated), ...assets.filter((asset) => includesSession || asset !== 'account-session.mjs'), ...hostedByPath.keys()];
  if (includesAccounts) {
    files.push(enrollmentScript);
  } else {
    const previousAccountFiles = [...enrollmentPages.map(({ file }) => file), enrollmentScript];
    await Promise.all(previousAccountFiles.map((file) => rm(new URL(file, dist), { force: true })));
  }
  if (!includesSession) await rm(new URL('account-session.mjs', dist), { force: true });
  if (includesLegacyOwnerForm) files.push('owner-sign-in.mjs');
  else await rm(new URL('owner-sign-in.mjs', dist), { force: true });
  if (config.commercialAccount) files.push(...commercialAccountAssets);
  else await Promise.all(commercialAccountAssets.map((file) => rm(new URL(file, dist), { force: true })));
  const waitlistScript = 'beta-waitlist.mjs';
  if (config.waitlistUrl) {
    files.push(waitlistScript);
  } else {
    await rm(new URL(waitlistScript, dist), { force: true });
  }
  const members = [];
  for (const path of files) {
    const sourcePath = commercialAccountAssets.includes(path) ? `pages/${path}` : path;
    const bytes = Object.hasOwn(generated, path) ? Buffer.from(generated[path])
      : await readFile(hostedByPath.get(path) ?? new URL(sourcePath, source));
    const asset = new URL(path, dist);
    await mkdir(new URL('.', asset), { recursive: true });
    await writeFile(asset, bytes);
    await utimes(asset, stableFileTime, stableFileTime);
    members.push({ path, bytes: bytes.length, sha256: sha256(bytes) });
  }
  const windows = process.platform === 'win32';
  // Direct Windows bsdtar input also stores wall-clock creation times.
  // Specify the same stable release metadata for each entry with mtree.
  const result = windows
    ? spawnSync('tar', ['--format', 'zip', '-cf', fileURLToPath(archive), '@-'], {
        cwd: fileURLToPath(dist),
        env: { ...process.env, TZ: 'UTC' },
        input: '#mtree\n' + members.map(({ path, bytes }) => {
          if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(path)) {
            throw new Error('Unexpected release path for Windows packaging.');
          }
          return path + ' type=file mode=0644 uid=0 gid=0 time=' + stableFileTime.getTime() / 1000
            + ' size=' + bytes + ' content=' + path + '\n';
        }).join(''),
      })
    : spawnSync('zip', ['-q', '-X', '-', ...files], { cwd: fileURLToPath(dist) });
  if (result.error || result.status !== 0) {
    throw new Error(result.stderr?.toString().trim() || result.error?.message || 'Could not package the landing site.');
  }
  if (!windows) await writeFile(archive, result.stdout);
  const bytes = await readFile(archive);
  const manifest = { archive: 'ask-paige-public-landing.zip', bytes: bytes.length, sha256: sha256(bytes), members };
  await writeFile(new URL('landing-build.json', source), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`${manifest.archive} SHA-256 ${manifest.sha256}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const requireChat = args.includes('--require-chat');
  const requireAccounts = args.includes('--require-accounts');
  const paths = args.filter((arg) => arg !== '--require-chat' && arg !== '--require-accounts');
  if (paths.length > 1 || paths[0]?.startsWith('-') || (requireChat && requireAccounts) || ((requireChat || requireAccounts) && !paths[0])) {
    throw new Error('Usage: node website/build.mjs [release.json] (a release file is required with --require-chat or --require-accounts).');
  }
  await build(paths[0], { requireChat, requireAccounts });
}
