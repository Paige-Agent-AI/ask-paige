import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { sitePages } from './build.mjs';

const htmlType = 'text/html; charset=utf-8';
const members = new Map([
  ['/', ['index.html', htmlType]],
  ...sitePages.map((page) => [`/${page.file}`, [page.file, htmlType]]),
  ['/landing.css', ['landing.css', 'text/css; charset=utf-8']],
  ['/start-chat.mjs', ['start-chat.mjs', 'text/javascript; charset=utf-8']],
  ['/account-session.mjs', ['account-session.mjs', 'text/javascript; charset=utf-8']],
  ['/paige-command-mark.svg', ['paige-command-mark.svg', 'image/svg+xml']],
  ['/favicon.png', ['favicon.png', 'image/png']],
  ['/instrument-sans.woff2', ['instrument-sans.woff2', 'font/woff2']],
  ['/instrument-sans-OFL.txt', ['instrument-sans-OFL.txt', 'text/plain; charset=utf-8']],
  ['/robots.txt', ['robots.txt', 'text/plain; charset=utf-8']],
  ['/sitemap.xml', ['sitemap.xml', 'application/xml; charset=utf-8']],
]);

const server = createServer(async (request, response) => {
  const member = members.get(request.url);
  if (!member || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const [file, type] = member;
    const bytes = await readFile(new URL(`dist/${file}`, import.meta.url));
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' })
      .end(request.method === 'HEAD' ? undefined : bytes);
  } catch {
    response.writeHead(503).end('Run node build.mjs to prepare this local page.');
  }
});

server.listen(0, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${server.address().port}/`);
});
