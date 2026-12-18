const origin = 'https://ask.paigeagent.ai';
const root = '/api/ask-owner/auth/';
const session = '__Host-ask-owner-session';
const refresh = '__Host-ask-owner-renewal';
const challenge = '__Host-ask-owner-challenge';
const challengeNames = { SOFTWARE_TOKEN_MFA: 'app', SMS_MFA: 'text', EMAIL_OTP: 'email' };
const credential = /^[A-Za-z0-9._+\/=-]{1,3500}$/;
const windowSeconds = 1800;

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

export function createOwnerAuth({ owner, subject, client, issuer, provider }) {
  if (!owner || !subject || !client || !issuer) throw new Error('The existing PAIGE owner and Cognito client must be bound.');

  async function current(token) {
    if (!credential.test(token)) return false;
    try {
      // Cognito verifies the bearer token before we use its client and issuer claims.
      const identity = await provider.user(token);
      if (identity.sub !== subject || identity.email?.toLowerCase() !== owner || identity.email_verified !== 'true') return false;
      const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
      return claims.iss === issuer && claims.client_id === client && claims.token_use === 'access' && claims.sub === subject;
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

  return async (event) => {
    const method = event.requestContext?.http?.method;
    const path = event.rawPath;
    const endpoint = path?.startsWith(root) ? path.slice(root.length) : '';
    if (endpoint === 'session' && method === 'GET') {
      try {
        return await current(getCookie(event, session)) ? response(204) : response(401, 'signed_out');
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
        const upstream = split > 0 ? stored.slice(split + 1) : '';
        if (!Object.hasOwn(challengeNames, mode) || !credential.test(upstream) || !/^\d{6}$/.test(data.code ?? '')) {
          return response(400, 'invalid_code');
        }
        return await completed(await provider.verify(owner, mode, data.code, upstream));
      }
      if (typeof data.email !== 'string' || data.email.trim().toLowerCase() !== owner || typeof data.password !== 'string'
          || !data.password || data.password.length > 256) return response(401, 'invalid');
      const result = await provider.signIn(owner, data.password);
      if (Object.hasOwn(challengeNames, result?.ChallengeName) && credential.test(result.Session ?? '')) {
        return response(202, challengeNames[result.ChallengeName], [setCookie(challenge, `${result.ChallengeName}:${result.Session}`, 180)]);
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
