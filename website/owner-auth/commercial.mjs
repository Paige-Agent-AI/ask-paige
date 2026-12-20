import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const origin = process.env.ASK_OWNER_ORIGIN || 'https://ask.paigeagent.ai';
const root = '/api/ask-owner/auth/';
const workspacePath = '/app/';
const session = '__Host-ask-owner-session';
const refresh = '__Host-ask-owner-renewal';
const challenge = '__Host-ask-owner-challenge';
const credential = /^[A-Za-z0-9._+\/=-]{1,3500}$/;
const windowSeconds = 1800;
const workspace = readFileSync(new URL('./workspace.html', import.meta.url), 'utf8');
const accountAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const privateHeaders = {
  'Cache-Control': 'private, no-store', 'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; media-src blob:; img-src 'self'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'",
};

function accountNumber(issuer, subject) {
  const digest = createHash('sha256').update('ask-paige:account-number:v1\0').update(issuer).update('\0').update(subject).digest('hex');
  const bits = BigInt(`0x${digest.slice(0, 20)}`);
  let number = '';
  for (let shift = 75n; shift >= 0n; shift -= 5n) number += accountAlphabet[Number((bits >> shift) & 31n)];
  return `AP-${number.match(/.{4}/g).join('-')}`;
}
const response = (statusCode, status, cookies) => ({
  statusCode, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
  ...(status ? { body: JSON.stringify({ status }) } : {}), ...(cookies?.length ? { cookies } : {}),
});
const setCookie = (name, value, age) => `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;
const clear = (...names) => names.map((n) => setCookie(n, '', 0));
function getCookie(event, name) {
  const values = (event.cookies ?? []).flatMap((l) => l.split(';')).map((v) => v.trim()).filter((v) => v.startsWith(`${name}=`));
  if (values.length !== 1) return '';
  try { return decodeURIComponent(values[0].slice(name.length + 1)); } catch { return ''; }
}
function body(event) {
  if (!/^application\/json(?:\s*;|$)/i.test(event.headers?.['content-type'] ?? '') || typeof event.body !== 'string' || event.body.length > 4096) return null;
  const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try { const d = JSON.parse(text); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch { return null; }
}
const emailOk = (e) => typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
const passwordOk = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 256;

/** Commercial customer lifecycle. No email allowlists: any verified Cognito user in
 * the pool may sign in; registration auto-provisions a private workspace (member).
 */
export function createCommercialAuth({ client, issuer, provider, provision, deprovision, synthesize }) {
  async function current(token) {
    if (!credential.test(token)) return false;
    try {
      const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
      if (claims?.iss !== issuer || claims.client_id !== client || claims.token_use !== 'access') return false;
      const identity = await provider.user(token);
      if (identity.sub !== claims.sub || identity.email_verified !== 'true' || !emailOk(identity.email)) return false;
      return { email: identity.email.toLowerCase(), subject: identity.sub };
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
  async function signInAndProvision(email, password) {
    const result = await provider.signIn(email, password);
    const who = await current(result?.AuthenticationResult?.AccessToken ?? '');
    if (who) await provision({ issuer, subject: who.subject, email: who.email }).catch((e) => console.warn(JSON.stringify({ event: 'provision_failed', name: e?.name, message: String(e?.message).slice(0, 500) })));
    return completed(result);
  }

  return async (event) => {
    const method = event.requestContext?.http?.method;
    const path = event.rawPath;
    if ((path === workspacePath || path === '/app') && (method === 'GET' || method === 'HEAD')) {
      if (path === '/app') return { statusCode: 308, headers: { ...privateHeaders, Location: workspacePath } };
      try {
        const who = await current(getCookie(event, session));
        if (!who) return { statusCode: 303, headers: { ...privateHeaders, Location: '/account.html' } };
        return { statusCode: 200, headers: privateHeaders, ...(method === 'GET' ? { body: workspace.replace('{{accountNumber}}', accountNumber(issuer, who.subject)) } : {}) };
      } catch { return { statusCode: 503, headers: privateHeaders }; }
    }
    const endpoint = path?.startsWith(root) ? path.slice(root.length) : '';
    if (endpoint === 'session' && method === 'GET') {
      try { return await current(getCookie(event, session)) ? response(204) : response(401, 'signed_out'); }
      catch { return response(503, 'unavailable'); }
    }
    if (endpoint === 'voice' && method === 'POST') {
      if (event.headers?.origin !== origin) return response(403, 'denied');
      const data = body(event);
      if (typeof data?.text !== 'string' || !data.text.trim() || data.text.length > 2000) return response(400, 'invalid');
      try {
        const who = await current(getCookie(event, session));
        if (!who) return response(401, 'signed_out');
        if (!synthesize) return response(503, 'voice_unavailable');
        const audio = await synthesize({ text: data.text, signal: AbortSignal.timeout(13500) });
        // Lambda proxy responses include base64 overhead within the 6 MB limit.
        const parts = [];
        let size = 0;
        for await (const part of audio.body) {
          size += part.byteLength;
          if (size > 4_000_000) return response(413, 'voice_too_long');
          parts.push(part);
        }
        if (!size) return response(502, 'voice_empty');
        return { statusCode: 200, isBase64Encoded: true, body: Buffer.concat(parts).toString('base64'),
          headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } };
      } catch (err) {
        return err?.status === 429 ? response(429, 'voice_limit') : response(503, 'voice_unavailable');
      }
    }
    const post = ['sign-in', 'verify-code', 'sign-out', 'sign-up', 'confirm', 'resend', 'forgot', 'reset', 'delete'];
    if (method !== 'POST' || !post.includes(endpoint)) return response(404, 'unavailable');
    if (event.headers?.origin !== origin) return response(403, 'denied');

    if (endpoint === 'sign-out') {
      const renewal = getCookie(event, refresh);
      const cookies = clear(session, refresh, challenge);
      if (!credential.test(renewal)) return getCookie(event, session) ? response(503, 'revocation_unconfirmed', cookies) : response(204, null, cookies);
      try { await provider.revoke(renewal); return response(204, null, cookies); }
      catch { return response(503, 'revocation_unconfirmed', cookies); }
    }
    if (endpoint === 'delete') {
      const token = getCookie(event, session);
      const who = await current(token);
      const cookies = clear(session, refresh, challenge);
      if (!who) return response(401, 'signed_out', cookies);
      try {
        await deprovision({ issuer, subject: who.subject }).catch(() => {});
        await provider.deleteUser(token);
        return response(204, null, cookies);
      } catch { return response(503, 'deletion_unconfirmed', cookies); }
    }

    try {
      const data = body(event);
      if (!data) return response(400, 'invalid');
      const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';

      if (endpoint === 'sign-up') {
        if (!emailOk(email) || !passwordOk(data.password)) return response(400, 'invalid');
        const r = await provider.signUp(email, data.password);
        return response(202, r?.UserConfirmed ? 'sign_in' : 'confirm');
      }
      if (endpoint === 'confirm') {
        if (!emailOk(email) || !/^\d{6}$/.test(data.code ?? '')) return response(400, 'invalid_code');
        await provider.confirm(email, data.code);
        if (typeof data.password === 'string' && passwordOk(data.password)) return await signInAndProvision(email, data.password);
        return response(204, 'confirmed');
      }
      if (endpoint === 'resend') {
        if (!emailOk(email)) return response(400, 'invalid');
        await provider.resend(email);
        return response(202, 'confirm');
      }
      if (endpoint === 'forgot') {
        if (!emailOk(email)) return response(400, 'invalid');
        await provider.forgot(email);
        return response(202, 'reset');
      }
      if (endpoint === 'reset') {
        if (!emailOk(email) || !/^\d{6}$/.test(data.code ?? '') || !passwordOk(data.password)) return response(400, 'invalid_code');
        await provider.reset(email, data.code, data.password);
        return await signInAndProvision(email, data.password);
      }
      if (endpoint === 'verify-code') {
        const stored = getCookie(event, challenge);
        const split = stored.indexOf(':');
        const mode = stored.slice(0, split);
        const rest = split > 0 ? stored.slice(split + 1) : '';
        const second = rest.indexOf(':');
        const cemail = second > 0 ? rest.slice(0, second) : email;
        const upstream = second > 0 ? rest.slice(second + 1) : rest;
        if (!['SOFTWARE_TOKEN_MFA', 'SMS_MFA', 'EMAIL_OTP'].includes(mode) || !credential.test(upstream) || !/^\d{6}$/.test(data.code ?? '')) return response(400, 'invalid_code');
        return await completed(await provider.verify(cemail, mode, data.code, upstream));
      }
      // sign-in
      if (!emailOk(email) || typeof data.password !== 'string' || !data.password || data.password.length > 256) return response(401, 'invalid');
      const result = await provider.signIn(email, data.password);
      if (['SOFTWARE_TOKEN_MFA', 'SMS_MFA', 'EMAIL_OTP'].includes(result?.ChallengeName) && credential.test(result.Session ?? '')) {
        return response(202, { SOFTWARE_TOKEN_MFA: 'app', SMS_MFA: 'text', EMAIL_OTP: 'email' }[result.ChallengeName], [setCookie(challenge, `${result.ChallengeName}:${email}:${result.Session}`, 180)]);
      }
      return await signInAndProvision(email, data.password);
    } catch (error) {
      if (error?.name === 'TooManyRequestsException') return response(429, 'try_later');
      if (error?.name === 'UsernameExistsException') return response(409, 'exists');
      if (error?.name === 'CodeMismatchException' || error?.name === 'ExpiredCodeException') return response(401, 'invalid_code');
      if (error?.name === 'NotAuthorizedException' || error?.name === 'UserNotFoundException') return response(401, 'invalid');
      if (error?.name === 'InvalidPasswordException') return response(400, 'weak_password');
      return response(503, 'unavailable');
    }
  };
}