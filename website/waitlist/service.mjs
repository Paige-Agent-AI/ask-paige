import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';

const origin = 'https://ask.paigeagent.ai';
const path = '/api/beta-waitlist';
const signupFields = new Set(['email', 'name', 'company']);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

const reply = (statusCode, status) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  body: JSON.stringify({ status }),
});

function normalizeAddress(input) {
  if (typeof input !== 'string' || input.length > 254) return null;
  const [local, domain, extra] = input.trim().toLowerCase().split('@');
  if (extra !== undefined || !local || local.length > 64 || !domain || /[\s/:?#\\%]/u.test(domain)) return null;
  if (!/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+$/i.test(local) || /(^\.|\.$|\.\.)/.test(local)) return null;
  const ascii = domainToASCII(domain);
  const labels = ascii.split('.');
  if (labels.length < 2 || labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return null;
  const email = `${local}@${ascii}`;
  return email.length <= 254 ? email : null;
}

function optionalText(value) {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || value.length > 120 || /\p{Cc}/u.test(value)) return null;
  return value.trim().normalize('NFC');
}

function decodeSignup(body) {
  if (typeof body !== 'string' || Buffer.byteLength(body) > 2048) return null;
  let data;
  try { data = JSON.parse(body); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some((key) => !signupFields.has(key))) return null;
  const email = normalizeAddress(data.email);
  const name = optionalText(data.name);
  const company = optionalText(data.company);
  return email && name !== null && company !== null ? { email, name, company } : null;
}

function viewerAddress(header) {
  if (typeof header !== 'string') return '';
  const split = header.lastIndexOf(':');
  if (split < 1 || !/^\d{1,5}$/.test(header.slice(split + 1))) return '';
  const address = header.slice(0, split).replace(/^\[|\]$/g, '');
  return isIP(address) ? address : '';
}

export function makeSignupHandler({ register, enabled, now = Date.now }) {
  return async (event) => {
    const headers = event.headers ?? {};
    if (event.rawPath !== path || event.requestContext?.http?.method !== 'POST') return reply(404, 'unavailable');
    const viewer = viewerAddress(headers['cloudfront-viewer-address']);
    if (headers.origin !== origin || !viewer) return reply(403, 'denied');
    if (!enabled) return reply(503, 'unavailable');
    if (!/^application\/json(?:\s*;|$)/i.test(headers['content-type'] ?? '')) return reply(415, 'invalid');
    const body = event.isBase64Encoded && typeof event.body === 'string' && event.body.length <= 2732
      ? Buffer.from(event.body, 'base64').toString('utf8') : event.isBase64Encoded ? null : event.body;
    const data = decodeSignup(body);
    if (!data) return reply(400, 'invalid');
    const timestamp = now();
    const hour = Math.floor(timestamp / 3_600_000);
    const rate = { id: `rate#${hour}#${sha256(`${hour}/${viewer}`)}`, expires: (hour + 2) * 3600 };
    try {
      const result = await register({
        id: `signup#${sha256(data.email)}`,
        ...data,
        consent: 'ask-paige-beta-v1',
        joinedAt: new Date(timestamp).toISOString(),
      }, rate);
      if (result === 'limited') return reply(429, 'limited');
      return result === 'stored' || result === 'existing' ? reply(202, 'accepted') : reply(503, 'unavailable');
    } catch {
      return reply(503, 'unavailable');
    }
  };
}

export function makeSignupDelivery({ claim, settle, send, from, team }) {
  if (!from || !normalizeAddress(team)) throw new Error('A verified waitlist sender and recipient are required.');
  return async (id) => {
    let retry = false;
    for (const kind of ['welcome', 'team']) {
      const entry = await claim(id, kind);
      if (!entry) continue;
      const welcome = kind === 'welcome';
      let messageId;
      try {
        messageId = await send({
          from,
          to: welcome ? entry.email : team,
          subject: welcome ? 'You’re on the Ask PAIGE beta waitlist' : 'New Ask PAIGE beta waitlist signup',
          text: welcome
            ? 'Thanks for joining the Ask PAIGE beta waitlist. We’ll email you when beta access is available for you.'
            : ['A visitor joined the Ask PAIGE beta waitlist.', `Email: ${entry.email}`,
                entry.name && `Name: ${entry.name}`, entry.company && `Company: ${entry.company}`].filter(Boolean).join('\n'),
        });
      } catch (error) {
        if (error?.name === 'TooManyRequestsException') {
          await settle(id, kind, 'pending');
          retry = true;
        } else {
          // An unconfirmed provider response needs delivery evidence before it can be retried.
          await settle(id, kind, 'needs_reconciliation');
        }
        continue;
      }
      await settle(id, kind, messageId ? 'sent' : 'needs_reconciliation', messageId);
    }
    return !retry;
  };
}
