/** Commercial acceptance: existing account + newly self-registered customer.
 * Staging email is non-deliverable, so the verification code step is completed via
 * AdminConfirmSignUp (engineering verification, clearly labelled). Credentials never printed. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
const aws = (a) => { const r = spawnSync("aws", [...a, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr || r.stdout); return r.stdout.trim() ? JSON.parse(r.stdout) : null; };
const base = "https://dzckkyrt71wtk.cloudfront.net";
const POOL = "us-east-2_jXAjAdTj5";
const creds = (n) => JSON.parse(aws(["secretsmanager", "get-secret-value", "--secret-id", n]).SecretString);
const signIn = async (email, password) => {
  const res = await fetch(`${base}/api/ask-owner/auth/sign-in`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ email, password }), redirect: "manual" });
  const cookie = (res.headers.get("set-cookie") ?? "").split(",").map((x) => x.split(";")[0].trim()).filter((x) => x.startsWith("__Host-ask-owner-session=")).join("; ");
  return { status: res.status, cookie };
};
const cmd = (cookie, body, extra = {}) => fetch(`${base}/api/ask/v1/commands`, { method: "POST", headers: { "content-type": "application/json", origin: base, cookie, ...extra }, body: JSON.stringify(body) });

// Existing engineering owner.
const owner = creds("paige-cloud/staging-ask-qualification-staging-ask-owner");
const o = await signIn(owner.email, owner.password);
const oList = await cmd(o.cookie, { command: "chat_list", args: {} });
const oChats = await oList.json();

// New self-registered customer.
const email = `cust-${randomBytes(3).toString("hex")}@paigeagentai.test`;
const password = "Cust0mer!Pass" + randomBytes(2).toString("hex");
const up = await fetch(`${base}/api/ask-owner/auth/sign-up`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ email, password }) });
aws(["cognito-idp", "admin-confirm-sign-up", "--user-pool-id", POOL, "--username", email]);
aws(["cognito-idp", "admin-update-user-attributes", "--user-pool-id", POOL, "--username", email, "--user-attributes", "Name=email_verified,Value=true"]);
const c = await signIn(email, password);
const cList = await cmd(c.cookie, { command: "chat_list", args: {} });
const cScope = cList.headers.get("x-paige-conversation-scope");
const cSend = await cmd(c.cookie, { command: "ask_send", args: { chatId: null, message: "Hello PAIGE, what can you help me with?" } }, { "idempotency-key": crypto.randomUUID(), ...(cScope ? { "x-paige-conversation-scope": cScope } : {}) });
const receipt = await cSend.json();
let reply = null;
if (receipt.turn_id) for (let i = 0; i < 30 && !reply; i++) { await new Promise((r) => setTimeout(r, 1500)); const sel = await cmd(c.cookie, { command: "chat_select", args: { id: receipt.chat_id } }); const rows = await sel.json(); reply = Array.isArray(rows) ? rows.find((r) => r.role === "assistant")?.content ?? null : null; }
// Isolation: new customer cannot read owner's chat.
const ownerChat = Array.isArray(oChats) && oChats[0]?.id;
const cross = ownerChat ? await cmd(c.cookie, { command: "chat_select", args: { id: ownerChat } }) : null;
console.log(JSON.stringify({
  existing: { signIn: o.status, list: oList.status },
  newCustomer: { signUp: up.status, signIn: c.status, list: cList.status, send: cSend.status, reply: reply ? reply.slice(0, 60) : null, crossReadOwner: cross ? cross.status : null },
}, null, 1));