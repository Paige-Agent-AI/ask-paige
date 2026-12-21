import assert from "node:assert/strict";
import { test } from "node:test";
process.env.ASK_OWNER_ORIGIN = "https://ask.test";
const { createCommercialAuth } = await import("./commercial.mjs");

const ISS = "https://cognito-idp.us-east-2.amazonaws.com/pool";
const CLIENT = "client1";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (sub) => `${b64({ alg: "RS256" })}.${b64({ iss: ISS, client_id: CLIENT, token_use: "access", sub })}.sig`;
const ev = (endpoint, data, cookies = []) => ({ requestContext: { http: { method: "POST" } }, rawPath: `/api/ask-owner/auth/${endpoint}`, headers: { origin: "https://ask.test", "content-type": "application/json" }, cookies, body: JSON.stringify(data) });
const cookieOf = (res, name) => (res.cookies ?? []).find((c) => c.startsWith(name + "="));

function fixture({ verified = true, accountWithdrawal } = {}) {
  const calls = { provision: [], deprovision: [], signUp: [], confirm: [], forgot: [], reset: [], deleteUser: [] };
  const provider = {
    signUp: async (e, p) => { calls.signUp.push([e, p]); return { UserConfirmed: false }; },
    confirm: async (e, c) => { calls.confirm.push([e, c]); },
    resend: async () => {},
    forgot: async (e) => { calls.forgot.push(e); },
    reset: async (e, c, p) => { calls.reset.push([e, c, p]); },
    signIn: async (e) => ({ AuthenticationResult: { AccessToken: token("sub-" + e), RefreshToken: "refresh-token-value" } }),
    verify: async () => ({ AuthenticationResult: { AccessToken: token("sub-x"), RefreshToken: "refresh-token-value" } }),
    user: async (t) => { const sub = JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()).sub; return { sub, email: sub.replace("sub-", ""), email_verified: verified ? "true" : "false" }; },
    revoke: async () => {},
    deleteUser: async (t) => { calls.deleteUser.push(t); },
  };
  const auth = createCommercialAuth({ client: CLIENT, issuer: ISS, provider, accountWithdrawal, provision: async (i) => { calls.provision.push(i); }, deprovision: async (i) => { calls.deprovision.push(i); } });
  return { auth, calls };
}

test("self-service sign-up then confirm auto-provisions and signs in", async () => {
  const { auth, calls } = fixture();
  const up = await auth(ev("sign-up", { email: "new@customer.test", password: "Str0ng!pass" }));
  assert.equal(up.statusCode, 202);
  const cf = await auth(ev("confirm", { email: "new@customer.test", code: "123456", password: "Str0ng!pass" }));
  assert.equal(cf.statusCode, 204);
  assert.ok(cookieOf(cf, "__Host-ask-owner-session"));
  assert.equal(calls.provision.length, 1);
  assert.equal(calls.provision[0].email, "new@customer.test");
});

test("any verified pool user may sign in (no allowlist) and is auto-provisioned", async () => {
  const { auth, calls } = fixture();
  const r = await auth(ev("sign-in", { email: "someone@else.test", password: "Str0ng!pass" }));
  assert.equal(r.statusCode, 204);
  assert.equal(calls.provision.length, 1);
});

test("unverified email is rejected", async () => {
  const { auth } = fixture({ verified: false });
  const r = await auth(ev("sign-in", { email: "x@y.test", password: "Str0ng!pass" }));
  assert.equal(r.statusCode, 401);
});

test("forgot and reset complete and sign in", async () => {
  const { auth, calls } = fixture();
  const f = await auth(ev("forgot", { email: "a@b.test" }));
  assert.equal(f.statusCode, 202);
  const r = await auth(ev("reset", { email: "a@b.test", code: "123456", password: "NewStr0ng!pass" }));
  assert.equal(r.statusCode, 204);
  assert.equal(calls.reset.length, 1);
});

test("delete deprovisions, deletes the Cognito user and clears cookies", async () => {
  const { auth, calls } = fixture();
  const session = `__Host-ask-owner-session=${encodeURIComponent(token("sub-a@b.test"))}`;
  const r = await auth(ev("delete", {}, [session]));
  assert.equal(r.statusCode, 204);
  assert.equal(calls.deprovision.length, 1);
  assert.equal(calls.deleteUser.length, 1);
});

test("weak password and bad email are rejected at sign-up", async () => {
  const { auth } = fixture();
  assert.equal((await auth(ev("sign-up", { email: "bad", password: "Str0ng!pass" }))).statusCode, 400);
  assert.equal((await auth(ev("sign-up", { email: "a@b.test", password: "short" }))).statusCode, 400);
});

test("Ask withdrawal closes current and future Ask sessions while leaving shared identity intact", async () => {
  const closed = new Set();
  const { auth, calls } = fixture({ accountWithdrawal: {
    isWithdrawn: async ({subject}) => closed.has(subject),
    begin: async ({issuer,subject}) => { assert.equal(issuer,ISS); closed.add(subject); },
  } });
  const cookies = ["__Host-ask-owner-session=" + token("sub-a@b.test")];
  const result = await auth(ev("delete", {}, cookies));
  assert.equal(result.statusCode, 202);
  assert.equal(JSON.parse(result.body).status, "account_closed_cleanup_pending");
  assert.ok(result.cookies.every(v => v.includes("Max-Age=0")));
  const session = ev("session", {}, cookies);
  session.requestContext.http.method = "GET";
  assert.equal((await auth(session)).statusCode, 401);
  assert.equal((await auth(ev("memory", {version:1,action:"list"}, cookies))).statusCode, 401);
  assert.equal((await auth(ev("sign-in", {email:"a@b.test",password:"Str0ng!pass"}))).statusCode, 401);
  assert.equal(calls.provision.length, 0);
  assert.equal((await auth(ev("sign-in", {email:"b@b.test",password:"Str0ng!pass"}))).statusCode, 204);
  assert.deepEqual(calls.deprovision, []);
  assert.deepEqual(calls.deleteUser, []);
});

test("an unconfirmed Ask withdrawal never reports cleanup or deletes a shared identity", async () => {
  const { auth, calls } = fixture({ accountWithdrawal: { isWithdrawn: async () => false, begin: async () => {} } });
  const result = await auth(ev("delete", {}, ["__Host-ask-owner-session=" + token("sub-a@b.test")]));
  assert.equal(result.statusCode, 503);
  assert.equal(JSON.parse(result.body).status, "deletion_unconfirmed");
  assert.deepEqual(calls.deprovision, []);
  assert.deepEqual(calls.deleteUser, []);
});

test("a lost withdrawal reply reopens the durable denial without repeating the request", async () => {
  let attempts = 0;
  const { auth, calls } = fixture({ accountWithdrawal: {
    isWithdrawn: async () => attempts === 1,
    begin: async () => { attempts++; throw new Error("lost response"); },
  } });
  const result = await auth(ev("delete", {}, ["__Host-ask-owner-session=" + token("sub-a@b.test")]));
  assert.equal(result.statusCode, 202);
  assert.equal(attempts, 1);
  assert.deepEqual(calls.deleteUser, []);
});

test("memory uses the same-origin verified session and rejects a changed account before opening a port", async () => {
  const { auth } = fixture();
  const list = { version: 1, action: "list" };
  const cookies = ["__Host-ask-owner-session=" + token("sub-example@customer.test")];
  const get = ev("session", {}, cookies);
  get.requestContext.http.method = "GET";
  const account = (await auth(get)).headers["X-Ask-Workspace-Account"];
  assert.ok(account);
  const event = ev("memory", list, cookies);
  assert.equal((await auth({ ...event, cookies: [] })).statusCode, 401);
  assert.equal((await auth({ ...event, headers: { ...event.headers, origin: "https://other.test" } })).statusCode, 403);
  assert.equal((await auth(event)).statusCode, 403);
  event.headers["x-ask-workspace-account"] = account;
  assert.equal((await auth(event)).statusCode, 503);
});
