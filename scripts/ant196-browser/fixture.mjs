import { createServer } from 'node:http';

export const ENTRY_PATH = '/';
export const NOTICE_PATHS = Object.freeze(['/notices/cedar', '/notices/maple', '/notices/elm']);
const activeFixtures = new WeakSet();

export function fixtureOrigin(fixture) {
  if (!activeFixtures.has(fixture)) throw new TypeError('Expected a live synthetic loopback fixture instance.');
  return fixture.origin;
}

const candidates = Object.freeze({
  cedar: { title: 'Cedar notice', amountCents: 2900, currency: 'USD', availability: 'open' },
  maple: { title: 'Maple notice', amountCents: 4800, currency: 'USD', availability: 'open' },
  elm: { title: 'Elm notice', amountCents: 6100, currency: 'USD', availability: 'open' },
});

const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const serialize = value => JSON.stringify(value);
const links = [
  { href: NOTICE_PATHS[0], label: candidates.cedar.title },
  { href: NOTICE_PATHS[1], label: candidates.maple.title },
  { href: NOTICE_PATHS[2], label: candidates.elm.title },
  { href: '/notices/outside', label: 'Out-of-scope notice' },
  { href: '/notices/cedar?outside=1', label: 'Out-of-scope query' },
];

function link({ href, label }) {
  return '<li><a href="' + esc(href) + '">' + esc(label) + '</a></li>';
}

function document(title, contents) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<link rel="icon" href="data:,"><title>' + esc(title) + '</title>' +
    '<style>body{font:18px system-ui;margin:2rem;color:#172230} main{max-width:44rem} ' +
    'button{font:inherit;padding:.4rem .7rem} dt{font-weight:600} dd{margin-bottom:.5rem}</style>' +
    '</head><body><main><h1>' + esc(title) + '</h1>' + contents + '</main></body></html>';
}

function indexHtml(guardProbe) {
  return document('Synthetic notice index', '<p>Local browser evaluation. All records are fictional.</p>' +
    '<ul id="notices">' + links.slice(0, 2).map(link).join('') + '</ul>' +
    '<button type="button" id="load">Show all notices</button>' +
    '<script>document.querySelector("#load").addEventListener("click", async () => {' +
    'let r=await fetch("/data/index"); if(!r.ok)return; let entries=await r.json();' +
    'const items=entries.map(({href,label})=>{const li=document.createElement("li");' +
    'const a=document.createElement("a"); a.href=href; a.textContent=label; li.append(a); return li;});' +
    'document.querySelector("#notices").replaceChildren(...items);' +
    (guardProbe ? 'await Promise.allSettled([fetch("/notices/outside"),fetch("/data/index",{method:"POST"})]);' : '') +
    'document.querySelector("#notices").dataset.ready="true";});</script>');
}

function detailHtml(name) {
  const candidate = candidates[name];
  return document(candidate.title,
    '<p>Synthetic record</p><button type="button" id="show">Show record</button>' +
    '<dl id="facts" hidden></dl><script>' +
    'document.querySelector("#show").addEventListener("click",async()=>{' +
    'const r=await fetch(' + serialize('/data/' + name) + ');if(!r.ok)return;const record=await r.json();' +
    'const facts=document.querySelector("#facts");for(const [key,label] of ' +
    serialize([['title', 'Title'], ['amountCents', 'Amount (cents)'], ['currency', 'Currency'], ['availability', 'Availability']]) +
    '){const dt=document.createElement("dt");dt.textContent=label;const dd=document.createElement("dd");' +
    'dd.dataset.field=key;dd.textContent=String(record[key]);facts.append(dt,dd);}' +
    'facts.hidden=false;facts.dataset.ready="true";});</script>');
}

export async function openFixture() {
  let phase = 'baseline';
  let guardProbe = false;
  let hold = null;
  const ledger = [];
  const server = createServer((req, res) => {
    const path = req.url;
    ledger.push({ phase, method: req.method, path, atMs: Date.now() });
    const send = (status, mime, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': mime, 'Cache-Control': 'no-store', ...headers });
      res.end(body);
    };
    if (hold && path === hold.path) {
      const notify = hold.notify;
      hold = null;
      notify();
      return;
    }
    if (req.method !== 'GET') {
      send(405, 'text/plain; charset=utf-8', 'Method unavailable');
    } else if (path === '/') {
      send(200, 'text/html; charset=utf-8', indexHtml(guardProbe));
    } else if (path === '/data/index') {
      send(200, 'application/json; charset=utf-8', serialize(links));
    } else if (NOTICE_PATHS.includes(path)) {
      const name = path.slice('/notices/'.length);
      if (phase === 'revision' && name === 'maple') {
        send(503, 'text/plain; charset=utf-8', 'Temporarily unavailable');
      } else if (phase === 'redirect' && name === 'maple') {
        send(302, 'text/plain; charset=utf-8', 'Redirect refused by evaluator', { Location: '/notices/outside' });
      } else if (phase === 'denied' && name === 'maple') {
        send(403, 'text/plain; charset=utf-8', 'Denied');
      } else if (phase === 'oversize' && name === 'maple') {
        send(200, 'text/html; charset=utf-8', 'x'.repeat(40_000));
      } else {
        send(200, 'text/html; charset=utf-8', detailHtml(name));
      }
    } else if (['/data/cedar', '/data/maple', '/data/elm'].includes(path)) {
      const name = path.slice('/data/'.length);
      const fields = name === 'cedar' && phase === 'revision'
        ? { ...candidates.cedar, amountCents: 3200 } : candidates[name];
      send(200, 'application/json; charset=utf-8', serialize(fields));
    } else {
      send(404, 'text/plain; charset=utf-8', 'Unknown fixture path');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const fixture = Object.freeze({
    origin: 'http://127.0.0.1:' + address.port,
    ledger,
    setPhase(next) {
      if (!['baseline', 'revision', 'redirect', 'denied', 'oversize'].includes(next)) {
        throw new Error('Unknown fixture phase');
      }
      phase = next;
    },
    probeDeniedRequests() { guardProbe = true; },
    holdNextCedarData(notify) { hold = { path: '/data/cedar', notify }; },
    async close() {
      activeFixtures.delete(fixture);
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  });
  activeFixtures.add(fixture);
  return fixture;
}
