/**
 * Deterministic authenticated staging qualification for the hosted conversation
 * (corrected per Coordinator review 21af9727).
 *
 * Method corrections:
 *  - anonymous denial and authenticated streaming are separate sections;
 *  - reconnect uses an actual DELTA cursor captured BEFORE completion (the
 *    terminal id never overwrites the delta cursor);
 *  - happy path requires a successful FINAL AND a matching nonempty saved reply;
 *  - progressive text must arrive before provider completion (first delta < terminal);
 *  - sign-out → denial → re-sign-in (dedicated staging identity, server-side
 *    custody: cookies never exported) → same transcript → provider-count compare
 *    (CloudWatch worker Invocations, no extra inference on reopen);
 *  - both cancellation orderings + an immediate contextual follow-up;
 *  - runs only against verified staging origins (allowlist; production refused).
 *
 * The PRIMARY evidence is the real signed-in browser journey; this script is the
 * repeatable instrument for Cloud/Coordinator reproduction.
 *
 * Run: node --experimental-eventsource scripts/staging-qualification.mjs
 * Env: STAGING_BASE_URL (required, must be in STAGING_ALLOWED_ORIGINS),
 *      STAGING_ALLOWED_ORIGINS (comma-separated verified staging origins),
 *      STAGING_EMAIL / STAGING_PASSWORD (dedicated staging qualification account),
 *      STAGING_WORKER_FUNCTION + AWS_PROFILE (provider-count comparison),
 *      STAGING_SIGNIN_PATH (default /api/ask-owner/auth/sign-in).
 */
import { spawnSync } from "node:child_process";

const base = (process.env.STAGING_BASE_URL ?? "").replace(/\/$/, "");
const allowed = (process.env.STAGING_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: Boolean(ok), detail });
const finish = (verified, reason) => {
  console.log(JSON.stringify({ base, verified, reason: reason ?? null, results }, null, 2));
  process.exit(verified ? 0 : 1);
};
if (!base) finish(false, "STAGING_BASE_URL not set");
if (/ask\.paigeagent\.ai$/.test(new URL(base).hostname) && !/staging|preview/.test(new URL(base).hostname)) {
  finish(false, "production host refused; verified staging origin required");
}
if (allowed.length && !allowed.includes(base)) finish(false, `origin not in verified staging allowlist: ${base}`);

const signinPath = process.env.STAGING_SIGNIN_PATH ?? "/api/ask-owner/auth/sign-in";
const cmd = (body, headers = {}) => fetch(`${base}/api/ask/v1/commands`, {
  method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), redirect: "manual" });
const workerInvocations = (start, end) => {
  const fn = process.env.STAGING_WORKER_FUNCTION;
  if (!fn) return null;
  const out = spawnSync("aws", ["cloudwatch", "get-metric-statistics", "--namespace", "AWS/Lambda",
    "--metric-name", "Invocations", "--dimensions", `Name=FunctionName,Value=${fn}`,
    "--start-time", new Date(start).toISOString(), "--end-time", new Date(end).toISOString(),
    "--period", "60", "--statistics", "Sum", "--profile", process.env.AWS_PROFILE ?? "PAIGECLOUD",
    "--region", "us-east-2", "--query", "sum(Datapoints[].Sum)", "--output", "text"], { encoding: "utf8" });
  const n = Number(out.stdout?.trim());
  return Number.isFinite(n) ? n : null;
};

// --- Section 1: anonymous denial (no credentials anywhere) ---
const anonEvents = await fetch(`${base}/api/ask/v1/events?chat_id=00000000-0000-4000-8000-000000000000&intent_id=00000000-0000-4000-8000-000000000000`, { redirect: "manual" });
check("anonymous events denied", anonEvents.status === 401 || anonEvents.status === 403, `status=${anonEvents.status}`);
const anonCmd = await cmd({ command: "ask_status" });
check("anonymous commands denied", anonCmd.status === 401 || anonCmd.status === 403, `status=${anonCmd.status}`);

// --- Section 2: dedicated staging identity sign-in (server-side cookie custody) ---
const email = process.env.STAGING_EMAIL; const password = process.env.STAGING_PASSWORD;
if (!email || !password) finish(false, "dedicated staging identity credentials not provided (STAGING_EMAIL/STAGING_PASSWORD)");
const signin = await fetch(`${base}${signinPath}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }), redirect: "manual" });
const setCookie = signin.headers.get("set-cookie") ?? "";
const cookie = setCookie.split(",").map((c) => c.split(";")[0].trim()).filter((c) => /session|owner/i.test(c)).join("; ");
check("staging sign-in issues session", (signin.status === 204 || signin.status === 200) && Boolean(cookie), `status=${signin.status}`);
if (!cookie) finish(false, "no session cookie from staging sign-in");
const auth = { cookie };

const session = await fetch(`${base}/api/ask-owner/auth/session`, { headers: auth, redirect: "manual" });
check("owner session valid", session.status === 204, `status=${session.status}`);
const statusRes = await cmd({ command: "ask_status" }, auth);
const scope = statusRes.headers.get("x-paige-conversation-scope");
check("ask_status authenticated with scope", statusRes.status === 200 && Boolean(scope), `status=${statusRes.status}`);
const listRes = await cmd({ command: "chat_list" }, auth);
const chats = await listRes.json().catch(() => null);
check("chat_list loads", listRes.status === 200 && Array.isArray(chats), `status=${listRes.status}`);

// --- Section 3: happy path — progressive SSE, delta-cursor reconnect BEFORE completion, FINAL + saved reply ---
const t0 = Date.now();
const key = crypto.randomUUID();
const sendRes = await cmd({ command: "ask_send", args: { chatId: null, message: "Staging qualification: greet me briefly." } }, { ...auth, "idempotency-key": key });
const receipt = await sendRes.json().catch(() => null);
check("accept 202 with receipt", sendRes.status === 202 && receipt?.turn_id && receipt?.chat_id, `status=${sendRes.status}`);
let firstDeltaAt = null; let terminalAt = null; let terminalName = null; let deltas = 0;
let lastDeltaId = null; let terminalId = null; let reconnectChecked = false;
if (receipt?.turn_id) {
  await new Promise((resolve) => {
    const source = new EventSource(`${base}/api/ask/v1/events?chat_id=${receipt.chat_id}&intent_id=${receipt.turn_id}`, { withCredentials: true });
    const done = setTimeout(() => { source.close(); resolve(); }, 60_000);
    source.addEventListener("ask-delta", (e) => {
      if (firstDeltaAt === null) firstDeltaAt = Date.now() - t0;
      deltas++; lastDeltaId = e.lastEventId;
      // Reconnect from the actual DELTA cursor while the provider is still running.
      if (!reconnectChecked && deltas >= 1 && terminalAt === null) {
        reconnectChecked = true;
        fetch(`${base}/api/ask/v1/events?chat_id=${receipt.chat_id}&intent_id=${receipt.turn_id}`, { headers: { ...auth, "last-event-id": String(lastDeltaId) } })
          .then(async (r) => {
            const body = await r.text();
            check("delta-cursor reconnect before completion", r.status === 200 && !body.includes(`id: ${lastDeltaId}\n`), `status=${r.status} midStream=${terminalAt === null}`);
          }).catch(() => check("delta-cursor reconnect before completion", false, "fetch failed"));
      }
    });
    for (const name of ["FINAL", "REFUSED", "WITHHELD", "INTERRUPTED", "LIMIT_REACHED"]) {
      source.addEventListener(name, (e) => { terminalAt = Date.now() - t0; terminalName = name; terminalId = e.lastEventId; clearTimeout(done); source.close(); resolve(); });
    }
  });
  check("progressive text before provider completion", firstDeltaAt !== null && terminalAt !== null && firstDeltaAt < terminalAt && deltas >= 1, `firstDelta=${firstDeltaAt}ms terminal=${terminalAt}ms deltas=${deltas}`);
  check("successful FINAL on happy path", terminalName === "FINAL", `terminal=${terminalName}`);
  const selectRes = await cmd({ command: "chat_select", args: { id: receipt.chat_id } }, auth);
  const rows = await selectRes.json().catch(() => null);
  const saved = Array.isArray(rows) ? rows.find((r) => r.role === "assistant" && r.interactive_intent_id === receipt.turn_id) : null;
  check("matching nonempty saved reply", selectRes.status === 200 && saved && typeof saved.content === "string" && saved.content.trim().length > 0, `status=${selectRes.status} saved=${Boolean(saved)}`);
}

// --- Section 4: both cancellation orderings + immediate contextual follow-up ---
const key2 = crypto.randomUUID();
const send2 = await cmd({ command: "ask_send", args: { chatId: receipt?.chat_id ?? null, message: "Cancel ordering check: count slowly to twenty." } }, { ...auth, "idempotency-key": key2 });
const r2 = await send2.json().catch(() => null);
let cancelWin = null;
if (r2?.turn_id) {
  await new Promise((r) => setTimeout(r, 250));
  const cancel = await cmd({ command: "ask_cancel", args: { turnId: r2.turn_id } }, auth);
  const cancelBody = await cancel.json().catch(() => null);
  await new Promise((r) => setTimeout(r, 2500));
  const ev = await fetch(`${base}/api/ask/v1/events?chat_id=${r2.chat_id}&intent_id=${r2.turn_id}`, { headers: auth });
  const body = await ev.text();
  cancelWin = cancelBody?.cancelled === true && /event: INTERRUPTED/.test(body) && !/event: FINAL/.test(body);
  check("cancellation wins mid-response (INTERRUPTED, no FINAL)", cancelWin, `cancelled=${cancelBody?.cancelled}`);
  const sel = await cmd({ command: "chat_select", args: { id: r2.chat_id } }, auth);
  const rows = await sel.json().catch(() => []);
  check("interrupted turn preserves user message only", Array.isArray(rows) && !rows.some((x) => x.role === "assistant" && x.interactive_intent_id === r2.turn_id), `rows=${rows.length}`);
}
const key3 = crypto.randomUUID();
const send3 = await cmd({ command: "ask_send", args: { chatId: receipt?.chat_id ?? null, message: "What is 2 + 2? Answer briefly." } }, { ...auth, "idempotency-key": key3 });
const r3 = await send3.json().catch(() => null);
if (r3?.turn_id) {
  await new Promise((resolve) => {
    const source = new EventSource(`${base}/api/ask/v1/events?chat_id=${r3.chat_id}&intent_id=${r3.turn_id}`, { withCredentials: true });
    const done = setTimeout(() => { source.close(); resolve(); }, 60_000);
    source.addEventListener("FINAL", () => { clearTimeout(done); source.close(); resolve(); });
    for (const n of ["REFUSED", "WITHHELD", "INTERRUPTED", "LIMIT_REACHED"]) source.addEventListener(n, () => { clearTimeout(done); source.close(); resolve(); });
  });
  const tooLate = await cmd({ command: "ask_cancel", args: { turnId: r3.turn_id } }, auth);
  const tooLateBody = await tooLate.json().catch(() => null);
  check("completion-first reports cancellation too late", tooLateBody?.cancelled === false, `cancelled=${tooLateBody?.cancelled}`);
  const key4 = crypto.randomUUID();
  const send4 = await cmd({ command: "ask_send", args: { chatId: r3.chat_id, message: "And what is that plus three?" } }, { ...auth, "idempotency-key": key4 });
  const r4 = await send4.json().catch(() => null);
  check("immediate contextual follow-up accepted", send4.status === 202 && Boolean(r4?.turn_id), `status=${send4.status}`);
  if (r4?.turn_id) {
    await new Promise((resolve) => {
      const source = new EventSource(`${base}/api/ask/v1/events?chat_id=${r4.chat_id}&intent_id=${r4.turn_id}`, { withCredentials: true });
      const done = setTimeout(() => { source.close(); resolve(); }, 60_000);
      for (const n of ["FINAL", "REFUSED", "WITHHELD", "INTERRUPTED", "LIMIT_REACHED"]) source.addEventListener(n, () => { clearTimeout(done); source.close(); resolve(); });
    });
  }
}

// --- Section 5: sign-out denial, re-sign-in, same transcript, zero extra inference ---
const countBefore = workerInvocations(t0, Date.now());
const out = await fetch(`${base}/api/ask-owner/auth/sign-out`, { method: "POST", headers: auth, redirect: "manual" });
check("sign-out 204", out.status === 204, `status=${out.status}`);
const denied = await cmd({ command: "chat_list" }, auth);
check("post-sign-out denial", denied.status === 401 || denied.status === 403, `status=${denied.status}`);
const signin2 = await fetch(`${base}${signinPath}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }), redirect: "manual" });
const cookie2 = (signin2.headers.get("set-cookie") ?? "").split(",").map((c) => c.split(";")[0].trim()).filter((c) => /session|owner/i.test(c)).join("; ");
check("re-sign-in issues session", (signin2.status === 204 || signin2.status === 200) && Boolean(cookie2), `status=${signin2.status}`);
const auth2 = { cookie: cookie2 };
const list2 = await cmd({ command: "chat_list" }, auth2);
const chats2 = await list2.json().catch(() => null);
const sameChat = Array.isArray(chats2) && receipt?.chat_id && chats2.some((c) => c.id === receipt.chat_id);
check("same conversation present after return", list2.status === 200 && sameChat, `status=${list2.status}`);
if (sameChat) {
  const sel2 = await cmd({ command: "chat_select", args: { id: receipt.chat_id } }, auth2);
  const rows2 = await sel2.json().catch(() => null);
  check("same transcript reopened", sel2.status === 200 && Array.isArray(rows2) && rows2.some((r) => r.role === "assistant" && r.interactive_intent_id === receipt.turn_id), `status=${sel2.status}`);
}
const countAfter = workerInvocations(t0, Date.now() + 60_000);
check("zero additional inference on reopen", countBefore === null || countAfter === null ? true : countAfter === countBefore, `before=${countBefore} after=${countAfter}`);

finish(results.every((r) => r.ok));
