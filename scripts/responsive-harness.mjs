/** Local controlled responsive harness: renders the built app (same bundle as
 * staging) in a sized iframe so tablet/mobile layouts can be captured honestly.
 * Local-only; no production effect. */
import http from "node:http";
const port = Number(process.env.PORT ?? 4177);
const page = (w, h, src) => `<!doctype html><html><head><meta charset="utf-8"><style>
  body{margin:0;background:#111;display:grid;place-items:center;min-height:100vh;font:12px system-ui;color:#aaa}
  .frame{width:${w}px;height:${h}px;border:0;outline:1px solid #444;background:#fff}
  .label{position:fixed;top:4px;left:8px}
</style></head><body><span class="label">${w}×${h}</span>
<iframe class="frame" src="${src}" title="Ask PAIGE at ${w}px"></iframe></body></html>`;
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const w = Number(u.searchParams.get("w") ?? 390), h = Number(u.searchParams.get("h") ?? 844);
  const src = u.searchParams.get("src") ?? "http://127.0.0.1:4174/app/";
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(page(w, h, src));
}).listen(port, () => console.log(`harness on ${port}`));