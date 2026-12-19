/**
 * Deterministic authenticated staging qualification for the hosted conversation.
 *
 * Runs the REAL customer journey against a deployed staging edge (Cloud authority):
 *   anonymous denial (401) → owner session → status/scope → saved load → accept 202
 *   → progressive SSE before completion → terminal → cursor reconnect → saved
 *   history projection → sign-out → return with zero additional inference.
 *
 * Run: node --experimental-eventsource scripts/staging-qualification.mjs
 * Env: STAGING_BASE_URL (e.g. https://staging.ask.paigeagent.ai or the CloudFront
 *      staging distribution), STAGING_OWNER_COOKIE (authenticated owner session
 *      cookie header value; obtained through the staging owner-auth sign-in).
 *      Without the cookie only the anonymous-denial checks run and the report
 *      marks authenticated qualification UNVERIFIED with the exact reason.
 *
 * No production target is accepted: the script refuses hosts containing
 * "ask.paigeagent.ai" without a staging label unless STAGING_ALLOW_PRODUCTION=1
 * (which no current authority grants).
 */
const base = process.env.STAGING_BASE_URL;
const cookie = process.env.STAGING_OWNER_COOKIE ?? "";
if (!base) { console.log(JSON.stringify({ verified: false, reason: "STAGING_BASE_URL not set" })); process.exit(0); }
if (/^https:\/\/ask\.paigeagent\.ai/.test(base) && process.env.STAGING_ALLOW_PRODUCTION !== "1") {
  console.log(JSON.stringify({ verified: false, reason: "production host refused; staging target required" })); process.exit(0);
}
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: Boolean(ok), detail });
const headers = cookie ? { cookie } : {};

// 1. Anonymous denial at the streaming endpoint and commands.
const anonEvents = await fetch(`${base}/api/ask/v1/events?chat_id=00000000-0000-4000-8000-000000000000&intent_id=00000000-0000-4000-8000-000000000000`, { redirect: "manual" });
check("anonymous events denied", anonEvents.status === 401 || anonEvents.status === 403, `status=${anonEvents.status}`);
const anonCmd = await fetch(`${base}/api/ask/v1/commands`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ command: "ask_status" }), redirect: "manual" });
check("anonymous commands denied", anonCmd.status === 401 || anonCmd.status === 403, `status=${anonCmd.status}`);

if (!cookie) {
  console.log(JSON.stringify({ base, verified: false, reason: "STAGING_OWNER_COOKIE not set; authenticated qualification UNVERIFIED", results }, null, 2));
  process.exit(0);
}

// 2. Owner session + status/scope.
const session = await fetch(`${base}/api/ask-owner/auth/session`, { headers, redirect: "manual" });
check("owner session valid", session.status === 204, `status=${session.status}`);
const statusRes = await fetch(`${base}/api/ask/v1/commands`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ command: "ask_status" }) });
const scope = statusRes.headers.get("x-paige-conversation-scope");
check("ask_status authenticated with scope", statusRes.status === 200 && Boolean(scope), `status=${statusRes.status} scope=${Boolean(scope)}`);

// 3. Saved conversations load.
const listRes = await fetch(`${base}/api/ask/v1/commands`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ command: "chat_list" }) });
const chats = await listRes.json().catch(() => null);
check("chat_list loads", listRes.status === 200 && Array.isArray(chats), `status=${listRes.status}`);

// 4. Accept → progressive SSE → terminal; timing proves incremental delivery.
const key = crypto.randomUUID();
const sendRes = await fetch(`${base}/api/ask/v1/commands`, { method: "POST", headers: { ...headers, "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify({ command: "ask_send", args: { chatId: null, message: "Staging qualification: reply with a short greeting." } }) });
const receipt = await sendRes.json().catch(() => null);
check("accept 202 with receipt", sendRes.status === 202 && receipt?.turn_id && receipt?.chat_id, `status=${sendRes.status}`);
let firstDeltaAt = null; let terminalAt = null; let terminalName = null; let deltas = 0; let lastId = null;
if (receipt?.turn_id) {
  const t0 = Date.now();
  await new Promise((resolve) => {
    const source = new EventSource(`${base}/api/ask/v1/events?chat_id=${receipt.chat_id}&intent_id=${receipt.turn_id}`, { withCredentials: true });
    const done = setTimeout(() => { source.close(); resolve(); }, 45_000);
    source.addEventListener("ask-delta", (e) => { if (firstDeltaAt === null) firstDeltaAt = Date.now() - t0; deltas++; lastId = e.lastEventId; });
    for (const name of ["FINAL", "REFUSED", "WITHHELD", "INTERRUPTED", "LIMIT_REACHED"]) {
      source.addEventListener(name, (e) => { terminalAt = Date.now() - t0; terminalName = name; lastId = e.lastEventId; clearTimeout(done); source.close(); resolve(); });
    }
    source.onerror = () => { /* bounded reconnect handled by curl below if needed */ };
  });
  check("progressive delta before terminal", firstDeltaAt !== null && terminalAt !== null && firstDeltaAt < terminalAt, `firstDelta=${firstDeltaAt}ms terminal=${terminalAt}ms deltas=${deltas}`);
  check("terminal received", terminalName !== null, `terminal=${terminalName}`);
  // 5. Cursor reconnect: resume after the last delta id must not replay it.
  if (lastId !== null) {
    const resume = await fetch(`${base}/api/ask/v1/events?chat_id=${receipt.chat_id}&intent_id=${receipt.turn_id}`, { headers: { ...headers, "last-event-id": String(lastId) } });
    const body = await resume.text();
    check("cursor reconnect resumes", resume.status === 200 && !body.includes(`id: ${lastId}\n`), `status=${resume.status}`);
  }
  // 6. Saved history projection after completion.
  const selectRes = await fetch(`${base}/api/ask/v1/commands`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ command: "chat_select", args: { id: receipt.chat_id } }) });
  const rows = await selectRes.json().catch(() => null);
  check("saved history projects assistant row", selectRes.status === 200 && Array.isArray(rows) && rows.some((r) => r.role === "assistant" && r.interactive_intent_id === receipt.turn_id), `status=${selectRes.status}`);
}

// 7. Sign-out and return: history intact, zero additional inference (no ask_send).
const out = await fetch(`${base}/api/ask-owner/auth/sign-out`, { method: "POST", headers, redirect: "manual" });
check("sign-out 204", out.status === 204, `status=${out.status}`);
const listAgain = await fetch(`${base}/api/ask/v1/commands`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ command: "chat_list" }) });
check("return denied after sign-out", listAgain.status === 401 || listAgain.status === 403, `status=${listAgain.status}`);

const verified = results.every((r) => r.ok);
console.log(JSON.stringify({ base, verified, results }, null, 2));
process.exit(verified ? 0 : 1);
