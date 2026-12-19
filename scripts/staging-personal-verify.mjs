/** Verify the personal staging identity + two-account isolation. Credentials read
 * from Secrets Manager into memory only; never printed. Staging-only. */
import { spawnSync } from "node:child_process";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return JSON.parse(r.stdout);
};
const base = "https://dzckkyrt71wtk.cloudfront.net";
const creds = (name) => JSON.parse(aws(["secretsmanager", "get-secret-value", "--secret-id", name]).SecretString);
const signIn = async (c) => {
  const res = await fetch(`${base}/api/ask-owner/auth/sign-in`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ email: c.email, password: c.password }), redirect: "manual" });
  const cookie = (res.headers.get("set-cookie") ?? "").split(",").map((x) => x.split(";")[0].trim()).filter((x) => x.startsWith("__Host-ask-owner-session=")).join("; ");
  return { status: res.status, cookie };
};
const cmd = (cookie, body, extra = {}) => fetch(`${base}/api/ask/v1/commands`, { method: "POST", headers: { "content-type": "application/json", origin: base, cookie, ...extra }, body: JSON.stringify(body) });

const a = await signIn(creds("paige-cloud/staging-ask-personal-antonio"));
const aList = await cmd(a.cookie, { command: "chat_list", args: {} });
const aChats = await aList.json();
const scope = aList.headers.get("x-paige-conversation-scope");
const aSend = await cmd(a.cookie, { command: "ask_send", args: { chatId: null, message: "Hello PAIGE, please introduce yourself in one sentence." } }, { "idempotency-key": crypto.randomUUID(), ...(scope ? { "x-paige-conversation-scope": scope } : {}) });
const receipt = await aSend.json();
let aReply = null;
if (receipt.turn_id) {
  for (let i = 0; i < 30 && !aReply; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const sel = await cmd(a.cookie, { command: "chat_select", args: { id: receipt.chat_id } });
    const rows = await sel.json();
    aReply = Array.isArray(rows) ? rows.find((r) => r.role === "assistant" && r.interactive_intent_id === receipt.turn_id)?.content ?? null : null;
  }
}
const b = await signIn(creds("paige-cloud/staging-ask-qualification-staging-ask-other"));
const bList = await cmd(b.cookie, { command: "chat_list", args: {} });
const bChats = await bList.json();
const bSelect = await cmd(b.cookie, { command: "chat_select", args: { id: receipt.chat_id } });
const bEvents = await fetch(`${base}/api/ask/v1/events?chat_id=${receipt.chat_id}&intent_id=${receipt.turn_id}`, { headers: { origin: base, cookie: b.cookie }, redirect: "manual" });
console.log(JSON.stringify({
  antonio: { signIn: a.status, list: aList.status, send: aSend.status, reply: aReply ? aReply.slice(0, 90) : null },
  isolation: { bSignIn: b.status, bList: bList.status, bOwnChats: Array.isArray(bChats) ? bChats.length : bChats, bSelectA: bSelect.status, bEventsA: bEvents.status },
}, null, 1));