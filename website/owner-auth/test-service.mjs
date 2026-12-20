import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOwnerAuth } from './service.mjs';

const origin = 'https://ask.paigeagent.ai';
const owner = 'owner@example.test';
const subject = '00000000-0000-4000-8000-000000000001';
const client = 'ask-sign-in';
const issuer = 'https://cognito-idp.us-east-2.amazonaws.com/fixture';
const access = (claims = {}) => `test.${Buffer.from(JSON.stringify({ iss: issuer, sub: subject, client_id: client, token_use: 'access', ...claims })).toString('base64url')}.test`;
const token = access();
const signedIn = { AuthenticationResult: { AccessToken: token, RefreshToken: 'renewal.fixture' } };
const expected = { sub: subject, email: owner, email_verified: 'true' };
const credentials = { email: owner, password: 'fixture-password' };
const request = (path, data, cookies = []) => ({
  rawPath: `/api/ask-owner/auth/${path}`, cookies, headers: { origin, 'content-type': 'application/json' },
  requestContext: { http: { method: path === 'session' ? 'GET' : 'POST' } }, body: JSON.stringify(data),
});

function fixture(overrides = {}) {
  const calls = [];
  const provider = {
    signIn: (...args) => { calls.push(['login', ...args]); return signedIn; },
    verify: (...args) => { calls.push(['verify', ...args]); return signedIn; },
    user: () => expected,
    revoke: (value) => { calls.push(['revoke', value]); },
    ...overrides,
  };
  return { calls, handle: createOwnerAuth({ owner, subject, client, issuer, provider }) };
}

test('owner sign-in closes the path to unrelated email addresses, foreign origins, and account creation', async () => {
  const { handle, calls } = fixture();
  const local = request('sign-in', credentials);
  assert.equal((await handle({ ...local, headers: { ...local.headers, origin: 'https://wrong.test' } })).statusCode, 403);
  assert.equal((await handle(request('sign-in', { ...credentials, email: 'someone@else.test' }))).statusCode, 401);
  assert.equal((await handle(request('register', credentials))).statusCode, 404);
  assert.deepEqual(calls, []);
});

test('only the pinned provider account and exact app token establish a session', async () => {
  const attempts = [
    { user: () => ({ ...expected, sub: 'different' }) },
    { user: () => ({ ...expected, email_verified: 'false' }) },
    { signIn: () => ({ AuthenticationResult: { ...signedIn.AuthenticationResult, AccessToken: access({ client_id: 'other-client' }) } }) },
    { signIn: () => ({ AuthenticationResult: { ...signedIn.AuthenticationResult, AccessToken: access({ iss: 'https://other.test' }) } }) },
  ];
  for (const overrides of attempts) {
    const { handle } = fixture(overrides);
    const result = await handle(request('sign-in', credentials));
    assert.equal(result.statusCode, 401);
    assert.ok(result.cookies.every((cookie) => cookie.includes('Max-Age=0')));
  }
  const { handle, calls } = fixture();
  const signed = await handle(request('sign-in', credentials));
  assert.equal(signed.statusCode, 204);
  assert.equal(signed.body, undefined);
  assert.ok(signed.cookies.every((cookie) => cookie.includes('Path=/') && cookie.includes('HttpOnly; Secure; SameSite=Lax')));
  const cookies = signed.cookies.map((value) => value.split(';')[0]);
  assert.equal((await handle(request('session', undefined, cookies))).statusCode, 204);
  assert.equal((await handle(request('session', undefined, [...cookies, cookies[0]]))).statusCode, 401);
  const signedOut = await handle(request('sign-out', undefined, cookies));
  assert.equal(signedOut.statusCode, 204);
  assert.ok(signedOut.cookies.every((cookie) => cookie.includes('Max-Age=0')));
  assert.equal((await handle(request('session'))).statusCode, 401);
  assert.deepEqual(calls.at(-1), ['revoke', 'renewal.fixture']);
});

test('Cognito challenge stays in a short secure cookie and requires a verified provider response', async () => {
  const { handle, calls } = fixture({ signIn: () => ({ ChallengeName: 'SOFTWARE_TOKEN_MFA', Session: 'upstream.fixture' }) });
  const login = await handle(request('sign-in', credentials));
  assert.equal(login.statusCode, 202);
  assert.deepEqual(JSON.parse(login.body), { status: 'app' });
  assert.match(login.cookies[0], /Max-Age=180; HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await handle(request('verify-code', { code: '123456' }))).statusCode, 400);
  const cookies = [login.cookies[0].split(';')[0]];
  assert.equal((await handle(request('verify-code', { code: 'wrong' }, cookies))).statusCode, 400);
  assert.equal((await handle(request('verify-code', { code: '123456' }, cookies))).statusCode, 204);
  assert.deepEqual(calls, [['verify', owner, 'SOFTWARE_TOKEN_MFA', '123456', 'upstream.fixture']]);
});

test('unconfirmed provider revocation still clears this browser’s cookies', async () => {
  const cookies = [`__Host-ask-owner-session=${token}`, '__Host-ask-owner-renewal=renewal.fixture'];
  for (const error of [new Error('provider offline'), Object.assign(new Error('unknown access'), { name: 'NotAuthorizedException' })]) {
    const { handle } = fixture({ revoke() { throw error; } });
    const result = await handle(request('sign-out', undefined, cookies));
    assert.equal(result.statusCode, 503);
    assert.deepEqual(JSON.parse(result.body), { status: 'revocation_unconfirmed' });
    assert.ok(result.cookies.every((cookie) => cookie.includes('Max-Age=0')));
    assert.equal((await handle(request('session'))).statusCode, 401);
  }
  let revoked = false;
  const accepted = fixture({ revoke() { revoked = true; }, user() {
    if (revoked) throw Object.assign(new Error('token revoked'), { name: 'NotAuthorizedException' });
    return expected;
  } }).handle;
  assert.equal((await accepted(request('session', undefined, cookies))).statusCode, 204);
  assert.equal((await accepted(request('sign-out', undefined, cookies))).statusCode, 204);
  assert.equal((await accepted(request('session', undefined, cookies))).statusCode, 401);
});

test('the workspace validates the current owner session before serving an account number', async () => {
  let revoked = false;
  const { handle } = fixture({ user() {
    if (revoked) throw Object.assign(new Error('token revoked'), { name: 'NotAuthorizedException' });
    return expected;
  } });
  const workspace = (cookie, method = 'GET', rawPath = '/app/') => handle({
    rawPath, cookies: cookie ? [`__Host-ask-owner-session=${cookie}`] : [], requestContext: { http: { method } },
  });
  for (const cookie of [undefined, access({ sub: 'another-owner' }), access({ client_id: 'another-app' }),
    access({ iss: 'https://different.test' }), access({ token_use: 'id' })]) {
    const denied = await workspace(cookie);
    assert.equal(denied.statusCode, 303);
    assert.equal(denied.headers.Location, '/account.html');
    assert.equal(denied.body, undefined);
  }
  const canonical = await workspace(token, 'GET', '/app');
  assert.equal(canonical.statusCode, 308);
  const ownPath = canonical.headers.Location;
  assert.match(ownPath, /^\/app\/[a-z0-9]{18}\/$/);
  assert.equal((await workspace(token)).headers.Location, ownPath);
  assert.equal((await workspace(token, 'GET', '/app/ap0000000000000000/')).headers.Location, ownPath);
  assert.equal((await workspace(token, 'GET', '/app/new')).statusCode, 404);
  assert.equal((await workspace(token, 'POST')).statusCode, 404);
  const granted = await workspace(token, 'GET', ownPath);
  assert.equal(granted.statusCode, 200);
  assert.equal(granted.headers['Cache-Control'], 'private, no-store');
  assert.equal(granted.headers['X-Robots-Tag'], 'noindex, nofollow');
  assert.match(granted.headers['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.doesNotMatch(granted.body, /\{\{\w+\}\}/);
  const number = granted.body.match(/<meta name="ask-owner-account" content="(AP-(?:[0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4})">/)?.[1];
  assert.ok(number);
  assert.match(granted.body, /<link rel="stylesheet" href="\/app\/assets\/index\.css">/);
  assert.match(granted.body, /<script type="module" src="\/app\/assets\/index\.mjs"><\/script>/);
  assert.doesNotMatch(granted.body, /<script(?![^>]*\bsrc=)[^>]*>|<style\b|\son\w+=/i);
  assert.doesNotMatch(granted.body, /data-owner-copy|Copy number|Chat is temporarily unavailable|preview/);
  assert.ok(!granted.body.includes(subject) && !granted.body.includes(owner) && !granted.body.includes(token));
  assert.match(granted.headers['Content-Security-Policy'], /media-src blob:/);
  assert.equal((await workspace(token, 'HEAD', ownPath)).body, undefined);
  assert.ok((await workspace(access({ jti: 'another-issued-token' }), 'GET', ownPath)).body.includes(number));
  assert.equal((await handle(request('session', undefined, [`__Host-ask-owner-session=${token}`])))
    .headers['X-Ask-Workspace-Account'], number);
  revoked = true;
  assert.equal((await workspace(token)).statusCode, 303);
});

test('workspace verification outages show a retry without account details', async () => {
  const { handle } = fixture({ user() { throw new Error('provider offline'); } });
  const result = await handle({ rawPath: '/app/', cookies: [`__Host-ask-owner-session=${token}`], requestContext: { http: { method: 'GET' } } });
  assert.equal(result.statusCode, 503);
  assert.match(result.body, /<a href="\/app\/">Try again<\/a>/);
  assert.doesNotMatch(result.body, /data-owner-account-number/);
});

test('additional authorized staging identities sign in and derive their own account number', async () => {
  const subB = '00000000-0000-4000-8000-000000000002';
  const emailB = 'second@example.test';
  const tokenB = access({ sub: subB });
  const provider = {
    signIn: (name) => ({ AuthenticationResult: { AccessToken: name === emailB ? tokenB : token, RefreshToken: 'renewal.fixture' } }),
    verify: () => signedIn,
    user: (t) => (t === tokenB ? { sub: subB, email: emailB, email_verified: 'true' } : expected),
    revoke: () => {},
  };
  const handle = createOwnerAuth({ owner, subject, client, issuer, provider, additionalOwners: [{ email: emailB, subject: subB }] });
  const signed = await handle(request('sign-in', { email: emailB, password: 'fixture-password' }));
  assert.equal(signed.statusCode, 204);
  const cookies = signed.cookies.map((v) => v.split(';')[0]);
  assert.equal((await handle(request('session', undefined, cookies))).statusCode, 204);
  const requestWorkspace = (rawPath) => handle({ rawPath, cookies, headers: { origin }, requestContext: { http: { method: 'GET' } } });
  const route = await requestWorkspace('/app/');
  assert.equal(route.statusCode, 303);
  const ws = await requestWorkspace(route.headers.Location);
  assert.equal(ws.statusCode, 200);
  assert.ok(!ws.body.includes('{{accountNumber}}'), 'account number derived for the second identity');
  const signedA = await handle(request('sign-in', credentials));
  assert.equal(signedA.statusCode, 204, 'primary owner unaffected');
  assert.equal((await handle(request('sign-in', { email: 'stranger@else.test', password: 'x' }))).statusCode, 401, 'unrelated emails remain closed');
});
