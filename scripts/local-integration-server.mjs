/**
 * Controlled local integration environment for REAL-BROWSER acceptance.
 *
 * Serves the actual built hosted React workspace (/app/) against the REAL
 * inference accept handler + generation worker + durable reference store, with
 * a fixture owner session and a DELIBERATELY DELAYED simulated free-model
 * provider. No live inference, no AWS, no paid service. Local only.
 *
 * Run: node scripts/local-integration-server.mjs [port]
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createInferenceHandler } from "../website/inference/handler.mjs";
import { createConversationStore } from "../website/inference/store.mjs";
import { sseFrame, cursorFromLastEventId, TERMINAL_STATES } from "../website/inference/events.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const port = Number(process.argv[2] ?? 4173);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OWNER_ACTOR = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const SCOPE = "e5e8967a-215f-4716-8daa-3b6346e08c0d/ask-paige/ask-paige/production";
const SESSION = "a".repeat(64);
const CONVERSATION_SCOPE = "c".repeat(64);
const ACCOUNT = "AP-FH01-2W2J-J2HW-GYHP";
const authority = { productionScope: SCOPE, productionActor: OWNER_ACTOR, productionSession: SESSION };

const store = createConversationStore();
const providerRequests = [];
// Deliberately delayed simulated provider: pauses after the first chunk so the
// browser visibly renders progressive text before generation completes.
let providerPauseMs = 700;
const providerServer = createServer(async (request, response) => {
  const chunks = []; for await (const c of request) chunks.push(c);
  const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  providerRequests.push(payload);
  // Context-aware simulated reply: reflect the latest user message and prior context.
  const lastUser = [...(payload.messages ?? [])].reverse().find((m) => m.role === "user")?.content ?? "";
  const priorAssistant = (payload.messages ?? []).filter((m) => m.role === "assistant").length;
  let words;
  if (/2\s*\+\s*2/.test(lastUser)) words = ["2 + 2", " = 4."];
  else if (/introduce/i.test(lastUser)) words = ["Hello", " there.", " I am", " PAIGE,", " your", " assistant."];
  else if (/name/i.test(lastUser)) words = ["My", " name", " is", " PAIGE."];
  else words = ["I", " understand:", " ", lastUser.slice(0, 40), "."];
  if (priorAssistant > 0 && /2\s*\+\s*2/.test(lastUser)) words = ["Following", " up:", " 2 + 2", " = 4."];
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (let i = 0; i < words.length; i++) {
    response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: { content: words[i] } }] })}\n\n`);
    if (i === 0) await sleep(providerPauseMs);
    else await sleep(120);
  }
  response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 8, completion_tokens: 12 } })}\n\n`);
  response.end("data: [DONE]\n\n");
});
await new Promise((r) => providerServer.listen(0, "127.0.0.1", r));
const providerOrigin = `http://127.0.0.1:${providerServer.address().port}`;

const handler = createInferenceHandler({
  readApiKey: async () => "local-test-key", baseUrl: providerOrigin, ...store,
  privacyQualified: () => true,
});

const mime = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };
const sessions = new Set();
const cookieOf = (req) => (req.headers.cookie ?? "").split(";").map((c) => c.trim()).find((c) => c.startsWith("ask_owner_local="))?.slice("ask_owner_local=".length) ?? "";
const signedIn = (req) => sessions.has(cookieOf(req));

const shellTemplate = await readFile(path.join(root, "website", "owner-auth", "workspace.html"), "utf8");

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const p = url.pathname;
  const send = (status, body, headers = {}) => { res.writeHead(status, headers); res.end(body); };

  // --- fixture owner auth ---
  if (p === "/api/ask-owner/auth/sign-in" && req.method === "POST") {
    const token = crypto.randomUUID(); sessions.add(token);
    return send(204, "", { "Set-Cookie": `ask_owner_local=${token}; Path=/; HttpOnly; SameSite=Lax`, "Cache-Control": "no-store" });
  }
  if (p === "/api/ask-owner/auth/session") return send(signedIn(req) ? 204 : 401, "", { "Cache-Control": "no-store" });
  if (p === "/api/ask-owner/auth/sign-out" && req.method === "POST") {
    sessions.delete(cookieOf(req));
    return send(204, "", { "Set-Cookie": "ask_owner_local=; Path=/; Max-Age=0", "Cache-Control": "no-store" });
  }
  if (p === "/account.html") {
    return send(200, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in | Ask PAIGE</title></head>
<body><main><h1>Sign in to Ask PAIGE</h1><form id="f"><label>Email <input name="email" value="owner@example.test"></label>
<label>Password <input name="password" type="password" value="local-fixture"></label><button type="submit">Sign in</button></form>
<script>document.getElementById('f').addEventListener('submit',async(e)=>{e.preventDefault();await fetch('/api/ask-owner/auth/sign-in',{method:'POST'});location.href='/app/';});</script>
</main></body></html>`, { "Content-Type": "text/html; charset=utf-8" });
  }

  // --- hosted workspace shell + assets ---
  if (p === "/app" || p === "/app/") {
    if (!signedIn(req)) return send(303, "", { Location: "/account.html" });
    return send(200, shellTemplate.replace("{{accountNumber}}", ACCOUNT), { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  }
  if (p.startsWith("/app/")) {
    const rel = p.slice("/app/".length);
    const file = path.join(dist, rel);
    if (existsSync(file) && !rel.includes("..")) {
      return send(200, await readFile(file), { "Content-Type": mime[path.extname(file)] ?? "application/octet-stream" });
    }
    return send(404, "not found");
  }

  // --- conversation commands ---
  if (p === "/api/ask/v1/commands" && req.method === "POST") {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString("utf8");
    let cmd = null; try { cmd = JSON.parse(body); } catch {}
    if (!signedIn(req)) return send(401, JSON.stringify({ error: "unauthorized" }), { "Content-Type": "application/json" });
    if (cmd?.command === "ask_status") {
      return send(200, JSON.stringify({ gateways: [{ gateway: "paige_cloud", label: "PAIGE Cloud", reachable: true, authenticated: true, catalog_count: 1, rank: 0 }],
        catalog: [{ id: "openrouter/free", gateway: "paige_cloud", coding_tier: 4, tools: true, context_bytes: 800000 }] }),
        { "Content-Type": "application/json", "X-Paige-Conversation-Scope": CONVERSATION_SCOPE });
    }
    if (cmd?.command === "chat_list") {
      const rows = await store.listConversations(OWNER_ACTOR);
      return send(200, JSON.stringify(rows.map((r) => ({ id: r.chatId, title: r.title, updated_at: new Date(r.updated).toISOString(), is_archived: false, message_count: r.messageCount }))),
        { "Content-Type": "application/json", "X-Paige-Conversation-Scope": CONVERSATION_SCOPE });
    }
    if (cmd?.command === "ask_receipts") return send(200, "[]", { "Content-Type": "application/json" });
    if (cmd?.command === "chat_select") {
      const chat = await store.readConversation(OWNER_ACTOR, cmd.args?.id);
      const rows = chat ? chat.messages.map((m, i) => ({
        id: m.rowId ?? crypto.randomUUID(), role: m.role, content: m.content, seq: i + 1,
        ...(m.role === "assistant" ? { interactive_intent_id: m.turnId, interactive_terminal_state: "FINAL" } : {}),
      })) : [];
      return send(200, JSON.stringify(rows), { "Content-Type": "application/json", "X-Paige-Conversation-Scope": CONVERSATION_SCOPE });
    }
    if (cmd?.command === "ask_send") {
      const event = { version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
        headers: { "content-type": "application/json", "idempotency-key": req.headers["idempotency-key"] },
        body, requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: authority } } };
      const result = await handler(event);
      return send(result.statusCode, result.body, result.headers);
    }
    return send(200, "[]", { "Content-Type": "application/json" });
  }

  // --- streaming events (SSE) ---
  if (p === "/api/ask/v1/events") {
    if (!signedIn(req)) return send(401, JSON.stringify({ error: "unauthorized" }), { "Content-Type": "application/json" });
    const chatId = url.searchParams.get("chat_id");
    const turnId = url.searchParams.get("intent_id");
    let cursor = cursorFromLastEventId(req.headers["last-event-id"]);
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    const deadline = Date.now() + 30000;
    let done = false;
    while (!done && Date.now() < deadline) {
      const entries = await store.readEvents({ actor: OWNER_ACTOR, chatId, turnId, after: cursor });
      for (const entry of entries ?? []) { res.write(sseFrame(entry)); cursor = entry.seq; if (TERMINAL_STATES.includes(entry.name)) done = true; }
      if (!done) await sleep(20);
    }
    return res.end();
  }

  // --- local test controls (not part of the product) ---
  if (p === "/__provider_count") return send(200, JSON.stringify({ count: providerRequests.length }), { "Content-Type": "application/json" });
  if (p === "/__set_pause") { providerPauseMs = Number(url.searchParams.get("ms") ?? 700); return send(200, JSON.stringify({ providerPauseMs }), { "Content-Type": "application/json" }); }

  send(404, "not found");
});

server.listen(port, "127.0.0.1", () => {
  console.log(`local integration: http://127.0.0.1:${port}/app/  (provider pause ${providerPauseMs}ms)`);
  console.log(`provider requests counter exposed at /__provider_count`);
});
