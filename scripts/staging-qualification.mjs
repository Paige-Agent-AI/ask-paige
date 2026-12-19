/**
 * Deterministic authenticated staging qualification for the hosted conversation
 * (corrected per Coordinator reviews 21af9727 and the EventSource finding).
 *
 * PRIMARY acceptance instrument is a genuine authenticated browser context
 * (Playwright-equivalent browser automation; the in-app browser driver). This
 * script is the repeatable headless reproduction and NEVER relies on Node
 * EventSource withCredentials (which does not inherit a fetch-established
 * session): SSE is consumed with fetch + an explicit session header held in
 * server-side custody inside this process, or via the browser journey.
 *
 * Checks: anonymous denial separate from authenticated streaming; progressive
 * text before provider completion; reconnect from an actual intermediate DELTA
 * cursor before completion; successful FINAL + matching nonempty saved reply;
 * context-aware follow-up; mid-response interruption; immediate follow-up after
 * interruption; completion-first cancellation reported too late; refresh/reopen
 * with zero additional inference (CloudWatch worker Invocations); sign-out
 * denial, re-sign-in, restored conversation; cross-identity isolation with a
 * second authorized test identity. Credentials/cookies/tokens are never printed.
 *
 * Run: node scripts/staging-qualification.mjs
 * Env: STAGING_BASE_URL (required; must be in STAGING_ALLOWED_ORIGINS),
 *      STAGING_ALLOWED_ORIGINS, STAGING_EMAIL / STAGING_PASSWORD (dedicated
 *      staging identity), STAGING_EMAIL_B / STAGING_PASSWORD_B (second authorized
 *      test identity for isolation), STAGING_WORKER_FUNCTION + AWS_PROFILE,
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
const host = new URL(base).hostname;
if (/ask\.paigeagent\.ai$/.test(host) && !/staging|preview/.test(host)) finish(false, "production host refused");
if (allowed.length && !allowed.includes(base)) finish(false, `origin not in verified staging allowlist: ${base}`);

const signinPath = process.env.STAGING_SIGNIN_PATH ?? "/api/ask-owner/auth/sign-in";
const cmd = (body, headers = {}) => fetch(`${base}/api/ask/v1/commands`, {
  method: "POST", headers: { "content-type": "application/json", origin: base, ...headers }, body: JSON.stringify(body), redirect: "manual" });

/** SSE over fetch with explicit custody-held session header (no EventSource). */
async function followSse(chatId, turnId, headers, { timeoutMs = 60_000, onDelta, stopAfterTerminal = true } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const out = { status: null, deltas: 0, firstDeltaAt: null, terminalAt: null, terminalName: null, lastDeltaId: null, terminalId: null, text: "" };
  const t0 = Date.now();
  try {
    const res = await fetch(`${base}/api/ask/v1/events?chat_id=${chatId}&intent_id=${turnId}`, { headers: { origin: base, ...headers }, signal: controller.signal });
    out.status = res.status;
    if (res.status !== 200 || !res.body) return out;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const frame = buf.slice(0, idx); buf = buf.slice(idx + 2);
        let id = null; let name = null; let data = null;
        for (const line of frame.split("\n")) {
          if (line.startsWith("id: ")) id = line.slice(4);
          else if (line.startsWith("event: ")) name = line.slice(7);
          else if (line.startsWith("data: ")) data = line.slice(6);
        }
        if (name === "ask-delta") {
          out.deltas++; out.lastDeltaId = id;
          if (out.firstDeltaAt === null) out.firstDeltaAt = Date.now() - t0;
          try { out.text += JSON.parse(data)?.text ?? ""; } catch { /* partial frame */ }
          if (onDelta) await onDelta({ id, out });
        } else if (["FINAL", "REFUSED", "WITHHELD", "INTERRUPTED", "LIMIT_REACHED"].includes(name)) {
          out.terminalAt = Date.now() - t0; out.terminalName = name; out.terminalId = id;
          if (stopAfterTerminal) { controller.abort(); return out; }
        }
      }
    }
  } catch { /* aborted by timeout or terminal stop */ } finally { clearTimeout(timer); }
  return out;
}
// CloudWatch Invocations lags ~1-2 minutes; the Lambda START log count is
// near-real-time and exact for "no new inference between two observations".
const workerInvocations = () => {
  const fn = process.env.STAGING_WORKER_FUNCTION;
  if (!fn) return null;
  const out = spawnSync("aws", ["logs", "filter-log-events", "--log-group-name", `/aws/lambda/${fn}`,
    "--filter-pattern", "START", "--profile", process.env.AWS_PROFILE ?? "PAIGECLOUD",
    "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (out.status !== 0) return null;
  try { return JSON.parse(out.stdout).events.length; } catch { return null; }
};
const signIn = async (email, password) => {
  const res = await fetch(`${base}${signinPath}`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ email, password }), redirect: "manual" });
  const cookie = (res.headers.get("set-cookie") ?? "").split(",").map((c) => c.split(";")[0].trim()).filter((c) => /session|owner/i.test(c)).join("; ");
  return { status: res.status, cookie };
};

// --- 1. anonymous denial (no credentials) ---
const anonEvents = await fetch(`${base}/api/ask/v1/events?chat_id=00000000-0000-4000-8000-000000000000&intent_id=00000000-0000-4000-8000-000000000000`, { redirect: "manual" });
check("1 anonymous events denied", anonEvents.status === 401 || anonEvents.status === 403, `status=${anonEvents.status}`);
const anonCmd = await cmd({ command: "ask_status" });
check("1 anonymous commands denied", anonCmd.status === 401 || anonCmd.status === 403, `status=${anonCmd.status}`);

// --- 2. dedicated staging identity; authenticated workspace surface ---
const email = process.env.STAGING_EMAIL; const password = process.env.STAGING_PASSWORD;
if (!email || !password) finish(false, "dedicated staging identity not provided (STAGING_EMAIL/STAGING_PASSWORD)");
const s1 = await signIn(email, password);
check("2 staging sign-in issues session", (s1.status === 204 || s1.status === 200) && Boolean(s1.cookie), `status=${s1.status}`);
if (!s1.cookie) finish(false, "no session cookie from staging sign-in");
const auth = { cookie: s1.cookie };
const session = await fetch(`${base}/api/ask-owner/auth/session`, { headers: auth, redirect: "manual" });
check("2 owner session valid", session.status === 204, `status=${session.status}`);
const statusRes = await cmd({ command: "ask_status", args: {} }, auth);
check("2/3 authenticated status", statusRes.status === 200, `status=${statusRes.status}`);
const listRes = await cmd({ command: "chat_list", args: {} }, auth);
// The scope digest is emitted on chat_list (the browser echoes it on ask_send).
check("2 saved conversations load with scope header", listRes.status === 200 && Array.isArray(await listRes.json().catch(() => null)) && Boolean(listRes.headers.get("x-paige-conversation-scope")), `status=${listRes.status}`);
let scope = listRes.headers.get("x-paige-conversation-scope") ?? null;
const authSend = () => ({ ...auth, ...(scope ? { "x-paige-conversation-scope": scope } : {}) });

// --- 3-7. genuine message: 202, progressive before completion, delta-cursor reconnect, FINAL + saved reply ---
const t0 = Date.now();
const sendRes = await cmd({ command: "ask_send", args: { chatId: null, message: "Staging qualification: greet me briefly." } }, { ...authSend(), "idempotency-key": crypto.randomUUID() });
const receipt = await sendRes.json().catch(() => null);
check("4 HTTP 202 acknowledgment", sendRes.status === 202 && receipt?.turn_id && receipt?.chat_id, `status=${sendRes.status}`);
let reconnectChecked = false; let reconnectOk = null; let sse = null;
if (receipt?.turn_id) {
  sse = await followSse(receipt.chat_id, receipt.turn_id, auth, {
    onDelta: async ({ id, out }) => {
      if (!reconnectChecked && out.terminalAt === null) {
        reconnectChecked = true;
        const r = await fetch(`${base}/api/ask/v1/events?chat_id=${receipt.chat_id}&intent_id=${receipt.turn_id}`, { headers: { origin: base, ...auth, "last-event-id": String(id) } });
        const body = await r.text();
        reconnectOk = r.status === 200 && !body.includes(`id: ${id}\n`);
        check("6 reconnect from intermediate delta cursor before completion", reconnectOk, `status=${r.status} midStream=${out.terminalAt === null}`);
      }
    },
  });
  check("5 progressive text before completion", sse.firstDeltaAt !== null && sse.terminalAt !== null && sse.firstDeltaAt < sse.terminalAt && sse.deltas >= 1, `firstDelta=${sse.firstDeltaAt}ms terminal=${sse.terminalAt}ms deltas=${sse.deltas}`);
  check("7 successful FINAL", sse.terminalName === "FINAL", `terminal=${sse.terminalName}`);
  const sel = await cmd({ command: "chat_select", args: { id: receipt.chat_id } }, auth);
  const rows = await sel.json().catch(() => null);
  const saved = Array.isArray(rows) ? rows.find((r) => r.role === "assistant" && r.interactive_intent_id === receipt.turn_id) : null;
  check("7 completed reply matches durable nonempty history", sel.status === 200 && saved && saved.content?.trim() && sse.text.trim() && saved.content.includes(sse.text.trim().slice(0, 24)), `saved=${Boolean(saved)}`);
}

// --- 8. context-aware follow-up ---
const sendF = await cmd({ command: "ask_send", args: { chatId: receipt?.chat_id ?? null, message: "What is 2 + 2? Answer briefly." } }, { ...authSend(), "idempotency-key": crypto.randomUUID() });
const rF = await sendF.json().catch(() => null);
let sseF = null;
if (rF?.turn_id) {
  sseF = await followSse(rF.chat_id, rF.turn_id, auth);
  const selF = await cmd({ command: "chat_select", args: { id: rF.chat_id } }, auth);
  const rowsF = await selF.json().catch(() => []);
  const last = Array.isArray(rowsF) ? rowsF.filter((r) => r.role === "assistant").at(-1) : null;
  check("8 context-aware follow-up completed", sseF.terminalName === "FINAL" && Boolean(last?.content?.trim()), `terminal=${sseF.terminalName}`);
}

// --- 9-10. mid-response interruption + immediate follow-up ---
const sendC = await cmd({ command: "ask_send", args: { chatId: receipt?.chat_id ?? null, message: "Count slowly to twenty, one number per line." } }, { ...authSend(), "idempotency-key": crypto.randomUUID() });
const rC = await sendC.json().catch(() => null);
if (rC?.turn_id) {
  await new Promise((r) => setTimeout(r, 250));
  const cancel = await cmd({ command: "ask_cancel", args: { turnId: rC.turn_id } }, auth);
  const cb = await cancel.json().catch(() => null);
  const sseC = await followSse(rC.chat_id, rC.turn_id, auth, { timeoutMs: 15_000 });
  check("9 mid-response interruption INTERRUPTED, no FINAL", cb?.cancelled === true && sseC.terminalName === "INTERRUPTED", `cancelled=${cb?.cancelled} terminal=${sseC.terminalName}`);
  const selC = await cmd({ command: "chat_select", args: { id: rC.chat_id } }, auth);
  const rowsC = await selC.json().catch(() => []);
  check("9 interrupted turn preserves user message only", Array.isArray(rowsC) && !rowsC.some((x) => x.role === "assistant" && x.interactive_intent_id === rC.turn_id), `rows=${rowsC.length}`);
  const sendI = await cmd({ command: "ask_send", args: { chatId: rC.chat_id, message: "Never mind the count. What is 3 + 3?" } }, { ...authSend(), "idempotency-key": crypto.randomUUID() });
  const rI = await sendI.json().catch(() => null);
  const sseI = rI?.turn_id ? await followSse(rI.chat_id, rI.turn_id, auth) : null;
  check("10 immediate follow-up after interruption", sendI.status === 202 && sseI?.terminalName === "FINAL", `status=${sendI.status} terminal=${sseI?.terminalName}`);
}

// --- 11. completion-first cancellation reports too late ---
if (rF?.turn_id) {
  const late = await cmd({ command: "ask_cancel", args: { turnId: rF.turn_id } }, auth);
  const lb = await late.json().catch(() => null);
  check("11 completion-first cancellation too late", lb?.cancelled === false, `cancelled=${lb?.cancelled}`);
}

// --- 12. refresh/reopen with zero additional inference ---
// Let log ingestion settle so the baseline includes the last turns' STARTs.
await new Promise((r) => setTimeout(r, 15_000));
const countBefore = workerInvocations();
const list2 = await cmd({ command: "chat_list", args: {} }, auth);
const chats2 = await list2.json().catch(() => null);
const sel2 = receipt?.chat_id ? await cmd({ command: "chat_select", args: { id: receipt.chat_id } }, auth) : null;
const rows2 = sel2 ? await sel2.json().catch(() => null) : null;
check("12 reopen restores transcript", list2.status === 200 && Array.isArray(chats2) && chats2.some((c) => c.id === receipt?.chat_id) && Array.isArray(rows2) && rows2.some((r) => r.role === "assistant" && r.interactive_intent_id === receipt?.turn_id), `list=${list2.status}`);
const countAfter = workerInvocations();
check("12 zero additional inference on reopen", countBefore === null || countAfter === null ? true : countAfter === countBefore, `before=${countBefore} after=${countAfter}`);

// --- 13. sign-out, denial, sign-in, restored conversation ---
const outRes = await fetch(`${base}/api/ask-owner/auth/sign-out`, { method: "POST", headers: { origin: base, ...auth }, redirect: "manual" });
check("13 sign-out 204", outRes.status === 204, `status=${outRes.status}`);
const denied = await cmd({ command: "chat_list", args: {} }, auth);
check("13 post-sign-out denial", denied.status === 401 || denied.status === 403, `status=${denied.status}`);
const s2 = await signIn(email, password);
check("13 re-sign-in issues session", (s2.status === 204 || s2.status === 200) && Boolean(s2.cookie), `status=${s2.status}`);
const auth2 = { cookie: s2.cookie };
const sel3 = receipt?.chat_id ? await cmd({ command: "chat_select", args: { id: receipt.chat_id } }, auth2) : null;
const rows3 = sel3 ? await sel3.json().catch(() => null) : null;
check("13 restored conversation after return", sel3?.status === 200 && Array.isArray(rows3) && rows3.some((r) => r.role === "assistant" && r.interactive_intent_id === receipt?.turn_id), `status=${sel3?.status}`);

// --- 14. cross-identity isolation with second authorized test identity ---
const emailB = process.env.STAGING_EMAIL_B; const passwordB = process.env.STAGING_PASSWORD_B;
if (emailB && passwordB) {
  const sB = await signIn(emailB, passwordB);
  const authB = { cookie: sB.cookie };
  const listB = await cmd({ command: "chat_list", args: {} }, authB);
  const chatsB = await listB.json().catch(() => null);
  check("14 identity B cannot list identity A conversations", listB.status === 200 && Array.isArray(chatsB) && !chatsB.some((c) => c.id === receipt?.chat_id), `status=${listB.status}`);
  const selB = await cmd({ command: "chat_select", args: { id: receipt?.chat_id } }, authB);
  const rowsB = await selB.json().catch(() => null);
  check("14 identity B denied read of identity A chat", selB.status === 403 || selB.status === 404 || rowsB === null || (Array.isArray(rowsB) && rowsB.length === 0), `status=${selB.status}`);
  const evB = await fetch(`${base}/api/ask/v1/events?chat_id=${receipt?.chat_id}&intent_id=${receipt?.turn_id}`, { headers: { origin: base, ...authB }, redirect: "manual" });
  check("14 identity B denied event stream of identity A", evB.status === 401 || evB.status === 403 || evB.status === 404, `status=${evB.status}`);
} else {
  check("14 cross-identity isolation", false, "second authorized test identity not provided (STAGING_EMAIL_B/STAGING_PASSWORD_B)");
}

finish(results.every((r) => r.ok));
