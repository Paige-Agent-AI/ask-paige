/**
 * Controlled local integration environment for REAL-BROWSER acceptance.
 *
 * Serves the actual built hosted React workspace (/app/) against the REAL
 * inference accept handler + generation worker + durable reference store, with
 * a fixture owner session and a DELIBERATELY DELAYED simulated free-model
 * provider. The streaming endpoint is the REAL production eventsHandler
 * (composeAwsInference) wrapped over HTTP, so cookie handling, 401 denial and
 * Last-Event-ID reconnection behave exactly as deployed. State is journaled to
 * disk so a genuine process restart recovers conversations with zero inference.
 * No live inference, no AWS, no paid service. Local only.
 *
 * Run: node scripts/local-integration-server.mjs [port] [--fresh]
 * Test controls (not part of the product):
 *   /__set_pause?ms=      pause after the first committed delta
 *   /__set_stall?ms=      stall after provider response headers, before first text
 *   /__fail_terminal?on=  make the worker's terminal write fail (read-path recovery)
 *   /__redeliver          re-dispatch the last accepted turn with the SAME key
 *   /__provider_count     provider invocation counter
 *   /__state              terminals + generation state for assertions
 */
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createInferenceHandler } from "../website/inference/handler.mjs";
import { createConversationStore } from "../website/inference/store.mjs";
import { composeAwsInference } from "../website/inference/aws.mjs";
import { TERMINAL_STATES } from "../website/inference/events.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const port = Number(process.argv[2] ?? 4173);
const fresh = process.argv.includes("--fresh");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OWNER_ACTOR = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const OWNER_ACTOR_B = "8f60b74c-a915-4619-8349-50f764ec84ee";
const SCOPE = "e5e8967a-215f-4716-8daa-3b6346e08c0d/ask-paige/ask-paige/production";
const SESSION = "a".repeat(64);
const CONVERSATION_SCOPE = "c".repeat(64);
const ACCOUNT_ISSUER = "https://cognito-idp.us-east-2.amazonaws.com/us-east-2_7GELbwTCI";
const accountAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const deriveAccount = (issuer, subject) => {
  const digest = createHash("sha256").update("ask-paige:account-number:v1\0").update(issuer).update("\0").update(subject).digest("hex");
  const bits = BigInt(`0x${digest.slice(0, 20)}`);
  let number = "";
  for (let shift = 75n; shift >= 0n; shift -= 5n) number += accountAlphabet[Number((bits >> shift) & 31n)];
  return `AP-${number.match(/.{4}/g).join("-")}`;
};
const ACCOUNT = deriveAccount(ACCOUNT_ISSUER, OWNER_ACTOR);
const ACCOUNT_B = deriveAccount(ACCOUNT_ISSUER, OWNER_ACTOR_B);
const authorityBase = { productionScope: SCOPE, productionSession: SESSION };

// Durable journal: survives a genuine process restart (rehydrated below).
const stateFile = process.env.ASK_LOCAL_STATE ?? path.join(process.env.TEMP ?? "/tmp", "opencode", "ask-local-integration-state.json");
if (fresh && existsSync(stateFile)) rmSync(stateFile);
const journal = {
  read: () => (existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : null),
  write: (state) => writeFileSync(stateFile, JSON.stringify(state)),
};
const store = createConversationStore({ journal });
const providerRequests = [];
let providerPauseMs = 700;
let providerStallMs = 0;
let failTerminal = false;
let lastAsk = null;

// Deliberately delayed simulated provider: optional stall after headers (slow
// provider case) and pause after the first chunk (progressive rendering window).
const providerServer = createServer(async (request, response) => {
  const chunks = []; for await (const c of request) chunks.push(c);
  const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  providerRequests.push(payload);
  const lastUser = [...(payload.messages ?? [])].reverse().find((m) => m.role === "user")?.content ?? "";
  const priorAssistant = (payload.messages ?? []).filter((m) => m.role === "assistant").length;
  let words;
  if (/2\s*\+\s*2/.test(lastUser)) words = priorAssistant > 0 ? ["Following", " up:", " 2 + 2", " = 4."] : ["2 + 2", " = 4."];
  else if (/introduce/i.test(lastUser)) words = ["Hello", " there.", " I am", " PAIGE,", " your", " assistant."];
  else if (/name/i.test(lastUser)) words = ["My", " name", " is", " PAIGE."];
  else words = ["I", " understand:", " ", lastUser.slice(0, 40), "."];
  response.writeHead(200, { "content-type": "text/event-stream" });
  if (providerStallMs) await sleep(providerStallMs); // headers sent, no text yet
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

// The worker's terminal write can be made to fail; read-path reconciliation
// (store.readEvents) still completes the saved turn on browser reconnect.
const workerAppendEvent = async (entry) => {
  if (failTerminal && TERMINAL_STATES.includes(entry.name)) return false;
  return store.appendEvent(entry);
};
const handler = createInferenceHandler({
  readApiKey: async () => "local-test-key", baseUrl: providerOrigin, ...store,
  appendEvent: workerAppendEvent, privacyQualified: () => true, heartbeatMs: 5000,
});

const mime = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };
const sessions = new Map(); // token -> actor (two authorized fixture identities for isolation)
const cookieOf = (req) => (req.headers.cookie ?? "").split(";").map((c) => c.trim()).find((c) => c.startsWith("ask_owner_local="))?.slice("ask_owner_local=".length) ?? "";
const signedIn = (req) => sessions.has(cookieOf(req));
const actorOf = (req) => sessions.get(cookieOf(req)) ?? OWNER_ACTOR;
const authorityFor = (req) => ({ ...authorityBase, productionActor: actorOf(req) });

// REAL production streaming role over HTTP (same code path as the function URL).
const { eventsHandler } = composeAwsInference(store, {
  verifySession: async (cookie) => {
    const token = (cookie ?? "").split(";").map((c) => c.trim()).find((c) => c.startsWith("ask_owner_local="))?.slice("ask_owner_local=".length) ?? "";
    return sessions.has(token) ? { actor: sessions.get(token) } : null;
  },
  eventsMaxMs: 4000,
});
const httpStream = (res) => ({
  setStatus: (s) => { res.statusCode = s; },
  setContentType: (type) => { res.setHeader("content-type", type); },
  write: (chunk) => res.write(chunk),
  end: () => res.end(),
  on: (ev, cb) => res.on(ev, cb),
});

const shellTemplate = await readFile(path.join(root, "website", "owner-auth", "workspace.html"), "utf8");

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const p = url.pathname;
  const send = (status, body, headers = {}) => { res.writeHead(status, headers); res.end(body); };

  // --- fixture owner auth ---
  if (p === "/api/ask-owner/auth/sign-in" && req.method === "POST") {
    const chunks = []; for await (const c of req) chunks.push(c);
    let email = ""; try { email = JSON.parse(Buffer.concat(chunks).toString("utf8"))?.email ?? ""; } catch {}
    const token = crypto.randomUUID();
    sessions.set(token, /owner-b/i.test(email) ? OWNER_ACTOR_B : OWNER_ACTOR);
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
<script>document.getElementById('f').addEventListener('submit',async(e)=>{e.preventDefault();const f=e.target;await fetch('/api/ask-owner/auth/sign-in',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:f.email.value,password:f.password.value})});location.href='/app/';});</script>
</main></body></html>`, { "Content-Type": "text/html; charset=utf-8" });
  }

  // --- hosted workspace shell + assets ---
  if (p === "/app" || p === "/app/") {
    if (!signedIn(req)) return send(303, "", { Location: "/account.html" });
    return send(200, shellTemplate.replace("{{accountNumber}}", actorOf(req) === OWNER_ACTOR_B ? ACCOUNT_B : ACCOUNT), { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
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
      const rows = await store.listConversations(actorOf(req));
      return send(200, JSON.stringify(rows.map((r) => ({ id: r.chatId, title: r.title, updated_at: new Date(r.updated).toISOString(), is_archived: false, message_count: r.messageCount }))),
        { "Content-Type": "application/json", "X-Paige-Conversation-Scope": CONVERSATION_SCOPE });
    }
    if (cmd?.command === "ask_receipts") return send(200, "[]", { "Content-Type": "application/json" });
    if (cmd?.command === "chat_select") {
      const chat = await store.readConversation(actorOf(req), cmd.args?.id);
      const rows = [];
      for (const [i, m] of (chat?.messages ?? []).entries()) {
        // Reopen projection: conversation history is authoritative for confirmed
        // content. A reply confirmed AFTER a provisional terminal (stream closed)
        // is presented as saved/final here; the event log keeps its historical
        // terminal and is never reopened.
        const gs = m.role === "assistant" ? await store.generationState(m.turnId) : null;
        rows.push({ id: m.rowId ?? crypto.randomUUID(), role: m.role, content: m.content, seq: i + 1,
          ...(m.role === "assistant" ? { interactive_intent_id: m.turnId,
            interactive_terminal_state: gs?.state === "saved" ? "FINAL" : (gs?.terminal ?? "FINAL") } : {}) });
      }
      return send(200, JSON.stringify(rows), { "Content-Type": "application/json", "X-Paige-Conversation-Scope": CONVERSATION_SCOPE });
    }
    if (cmd?.command === "ask_send" || cmd?.command === "ask_cancel") {
      const event = { version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
        headers: { "content-type": "application/json", "idempotency-key": req.headers["idempotency-key"] ?? crypto.randomUUID() },
        body, requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: authorityFor(req) } } };
      const result = await handler(event);
      if (result.statusCode === 202) {
        try {
          const receipt = JSON.parse(result.body);
          lastAsk = { key: req.headers["idempotency-key"], chatId: receipt.chat_id, turnId: receipt.turn_id,
            message: cmd.args?.message ?? cmd.message ?? "" };
        } catch { /* receipt shape unchanged */ }
      }
      journal.write(store._snapshot());
      return send(result.statusCode, result.body, result.headers);
    }
    return send(200, "[]", { "Content-Type": "application/json" });
  }

  // --- streaming events: the REAL production eventsHandler over HTTP ---
  if (p === "/api/ask/v1/events") {
    return eventsHandler({ headers: req.headers, queryStringParameters: Object.fromEntries(url.searchParams) }, httpStream(res));
  }

  // --- local test controls (not part of the product) ---
  if (p === "/__provider_count") return send(200, JSON.stringify({ count: providerRequests.length }), { "Content-Type": "application/json" });
  if (p === "/__set_pause") { providerPauseMs = Number(url.searchParams.get("ms") ?? 700); return send(200, JSON.stringify({ providerPauseMs }), { "Content-Type": "application/json" }); }
  if (p === "/__set_stall") { providerStallMs = Number(url.searchParams.get("ms") ?? 0); return send(200, JSON.stringify({ providerStallMs }), { "Content-Type": "application/json" }); }
  if (p === "/__fail_terminal") { failTerminal = url.searchParams.get("on") === "1"; return send(200, JSON.stringify({ failTerminal }), { "Content-Type": "application/json" }); }
  if (p === "/__expire_lease" && lastAsk) {
    // Simulate worker loss: force the generation lease expired for the last turn.
    const g = store._generation.get(lastAsk.turnId);
    if (g) g.leaseExpires = Date.now() - 1;
    return send(200, JSON.stringify({ expired: Boolean(g) }), { "Content-Type": "application/json" });
  }
  if (p === "/__state") {
    const snapshot = store._snapshot();
    const terminalSeqOf = (id) => snapshot.events.find((e) => e.turnId === id && TERMINAL_STATES.includes(e.name))?.seq ?? Infinity;
    return send(200, JSON.stringify({
      providerCount: providerRequests.length,
      terminals: snapshot.events.filter((e) => TERMINAL_STATES.includes(e.name)).map((e) => ({ turnId: e.turnId, name: e.name, seq: e.seq })),
      generation: snapshot.generation.map(([id, g]) => ({ id, state: g.state, terminal: g.terminal, attemptStarted: g.attemptStarted })),
      lateDeltaCount: snapshot.events.filter((e) => e.name === "ask-delta" && e.seq > terminalSeqOf(e.turnId)).length,
    }), { "Content-Type": "application/json" });
  }
  if (p === "/__redeliver" && lastAsk) {
    // Duplicate delivery of the SAME accepted operation (same idempotency key).
    const body = JSON.stringify({ command: "ask_send", args: { message: lastAsk.message, chat_id: lastAsk.chatId } });
    const event = { version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
      headers: { "content-type": "application/json", "idempotency-key": lastAsk.key },
      body, requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: authorityFor(req) } } };
    const result = await handler(event);
    return send(200, JSON.stringify({ redelivered: true, status: result.statusCode, body: result.body }), { "Content-Type": "application/json" });
  }

  send(404, "not found");
});

// Durable flush: periodic + on graceful exit, so a kill -9 loses at most 150ms.
setInterval(() => journal.write(store._snapshot()), 150);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { journal.write(store._snapshot()); process.exit(0); });

server.listen(port, "127.0.0.1", () => {
  console.log(`local integration: http://127.0.0.1:${port}/app/  (pause ${providerPauseMs}ms, stall ${providerStallMs}ms)`);
  console.log(`durable state: ${stateFile}${fresh ? " (fresh)" : ""}`);
});
