import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hostedVoice } from './voice/hosted.mjs';
import { workspaceReturn } from './workspace-return.mjs';

const origin = process.env.ASK_OWNER_ORIGIN || 'https://ask.paigeagent.ai';
const root = '/api/ask-owner/auth/';
const workspacePath = '/app/';
const session = '__Host-ask-owner-session';
const refresh = '__Host-ask-owner-renewal';
const challenge = '__Host-ask-owner-challenge';
const challengeNames = { SOFTWARE_TOKEN_MFA: 'app', SMS_MFA: 'text', EMAIL_OTP: 'email' };
const credential = /^[A-Za-z0-9._+\/=-]{1,3500}$/;
const windowSeconds = 1800;
const workspace = readFileSync(new URL('./workspace.html', import.meta.url), 'utf8');
const accountAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; media-src blob:; img-src 'self'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const workspaceUnavailable = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Workspace unavailable | Ask PAIGE</title><link rel="stylesheet" href="/landing.css">
<main class="page owner-workspace-main"><h1>Workspace temporarily unavailable</h1>
<a href="${workspacePath}">Try again</a></main></html>`;

function accountNumber(issuer, subject) {
  const digest = createHash('sha256').update('ask-paige:account-number:v1\0').update(issuer).update('\0').update(subject).digest('hex');
  const bits = BigInt(`0x${digest.slice(0, 20)}`);
  let number = '';
  for (let shift = 75n; shift >= 0n; shift -= 5n) number += accountAlphabet[Number((bits >> shift) & 31n)];
  return `AP-${number.match(/.{4}/g).join('-')}`;
}

function response(statusCode, status, cookies) {
  return {
    statusCode,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
    ...(status ? { body: JSON.stringify({ status }) } : {}),
    ...(cookies?.length ? { cookies } : {}),
  };
}

function setCookie(name, value, age) {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;
}

const clear = (...names) => names.map((name) => setCookie(name, '', 0));

function getCookie(event, name) {
  const values = (event.cookies ?? []).flatMap((line) => line.split(';')).map((value) => value.trim())
    .filter((value) => value.startsWith(`${name}=`));
  if (values.length !== 1) return '';
  try { return decodeURIComponent(values[0].slice(name.length + 1)); } catch { return ''; }
}

function body(event) {
  if (!/^application\/json(?:\s*;|$)/i.test(event.headers?.['content-type'] ?? '') || typeof event.body !== 'string'
      || event.body.length > 4096) return null;
  const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    const data = JSON.parse(text);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch { return null; }
}

export function createOwnerAuth({ owner, subject, client, issuer, provider, additionalOwners = [], voice }) {
  if (!owner || !subject || !client || !issuer) throw new Error('The existing PAIGE owner and Cognito client must be bound.');
  // Staging qualification may bind additional authorized identities (same pool/client);
  // production omits them and behaves exactly as the accepted single-owner service.
  const identities = [{ email: owner, subject }, ...additionalOwners.filter((i) => i && typeof i.email === 'string' && typeof i.subject === 'string')];

  async function current(token) {
    if (!credential.test(token)) return false;
    try {
      // Unverified claims can reject a request early. Only Cognito can accept the token.
      const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
      if (claims?.iss !== issuer || claims.client_id !== client || claims.token_use !== 'access'
          || !identities.some((i) => i.subject === claims.sub)) return false;
      const identity = await provider.user(token);
      return identities.find((i) => identity.sub === i.subject && identity.email?.toLowerCase() === i.email
        && identity.email_verified === 'true') ?? false;
    } catch (error) {
      if (error?.name === 'NotAuthorizedException' || error?.name === 'UserNotFoundException' || error instanceof SyntaxError) return false;
      throw error;
    }
  }

  async function completed(result) {
    const accessToken = result?.AuthenticationResult?.AccessToken ?? '';
    const renewal = result?.AuthenticationResult?.RefreshToken ?? '';
    if (!credential.test(renewal) || !await current(accessToken)) return response(401, 'invalid', clear(challenge));
    return response(204, null, [setCookie(session, accessToken, windowSeconds), setCookie(refresh, renewal, windowSeconds), ...clear(challenge)]);
  }

  const slugOf = (who) => accountNumber(issuer, who.subject).replace(/[^0-9A-Za-z]/g, '').toLowerCase();
  const redirect = (loc) => ({ statusCode: 303, headers: { ...privateHeaders, Location: loc } });

  return async (event, context) => {
    const method = event.requestContext?.http?.method;
    const path = event.rawPath;
    const appMatch = path?.match(/^\/app\/([0-9a-z]{12,20})\/?$/);
    const personalMatch = path?.match(/^\/u\/([0-9a-z]{12,20})\/?$/);
    if ((path === workspacePath || path === '/app' || appMatch || personalMatch) && (method === 'GET' || method === 'HEAD')) {
      try {
        const who = await current(getCookie(event, session));
        if (personalMatch) {
          if (who && slugOf(who) === personalMatch[1]) return redirect(`/app/${personalMatch[1]}/`);
          return redirect(`/account.html?u=${personalMatch[1]}`);
        }
        if (!who) return redirect('/account.html');
        const own = slugOf(who);
        if (path === '/app') return { statusCode: 308, headers: { ...privateHeaders, Location: workspaceReturn(own, event.rawQueryString) } };
        if (path === workspacePath) return redirect(workspaceReturn(own, event.rawQueryString));
        if (appMatch && appMatch[1] !== own) return redirect(`/app/${own}/`);
        return {
          statusCode: 200,
          headers: privateHeaders,
          ...(method === 'GET' ? { body: workspace.replace('{{accountNumber}}', accountNumber(issuer, who.subject)) } : {}),
        };
      } catch {
        return { statusCode: 503, headers: privateHeaders, ...(method === 'GET' ? { body: workspaceUnavailable } : {}) };
      }
    }
    const endpoint = path?.startsWith(root) ? path.slice(root.length) : '';
    const verifiedSession = () => current(getCookie(event, session));
    if (endpoint === 'voice' && method === 'POST') return hostedVoice(event, { origin, session: verifiedSession, voice,
      remainingTime: context?.getRemainingTimeInMillis ? () => context.getRemainingTimeInMillis() : undefined });
    if (endpoint === 'session' && method === 'GET') {
      try {
        const who = await verifiedSession();
        if (!who) return response(401, 'signed_out');
        const result = response(204);
        result.headers['X-Ask-Workspace-Account'] = accountNumber(issuer, who.subject);
        return result;
      } catch { return response(503, 'unavailable'); }
    }
    if (method !== 'POST' || !['sign-in', 'verify-code', 'sign-out'].includes(endpoint)) return response(404, 'unavailable');
    if (event.headers?.origin !== origin) return response(403, 'denied');

    if (endpoint === 'sign-out') {
      const renewal = getCookie(event, refresh);
      const cookies = clear(session, refresh, challenge);
      if (!credential.test(renewal)) {
        return getCookie(event, session) ? response(503, 'revocation_unconfirmed', cookies) : response(204, null, cookies);
      }
      try {
        await provider.revoke(renewal);
        return response(204, null, cookies);
      } catch {
        return response(503, 'revocation_unconfirmed', cookies);
      }
    }

    try {
      const data = body(event);
      if (!data) return response(400, 'invalid');
      if (endpoint === 'verify-code') {
        const stored = getCookie(event, challenge);
        const split = stored.indexOf(':');
        const mode = stored.slice(0, split);
        const rest = split > 0 ? stored.slice(split + 1) : '';
        const second = rest.indexOf(':');
        const email = second > 0 ? rest.slice(0, second) : owner;
        const upstream = second > 0 ? rest.slice(second + 1) : rest;
        if (!Object.hasOwn(challengeNames, mode) || !credential.test(upstream) || !/^\d{6}$/.test(data.code ?? '')) {
          return response(400, 'invalid_code');
        }
        return await completed(await provider.verify(email, mode, data.code, upstream));
      }
      const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
      if (!identities.some((i) => i.email === email) || typeof data.password !== 'string'
          || !data.password || data.password.length > 256) return response(401, 'invalid');
      const result = await provider.signIn(email, data.password);
      if (Object.hasOwn(challengeNames, result?.ChallengeName) && credential.test(result.Session ?? '')) {
        return response(202, challengeNames[result.ChallengeName], [setCookie(challenge, `${result.ChallengeName}:${email}:${result.Session}`, 180)]);
      }
      return await completed(result);
    } catch (error) {
      if (error?.name === 'TooManyRequestsException') return response(429, 'try_later');
      if (['NotAuthorizedException', 'UserNotFoundException', 'CodeMismatchException', 'ExpiredCodeException'].includes(error?.name)) {
        const status = endpoint === 'verify-code' ? 'invalid_code' : 'invalid';
        return response(401, status);
      }
      return response(503, 'unavailable');
    }
  };
}
