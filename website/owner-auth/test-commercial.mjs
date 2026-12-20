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

function fixture({ verified = true, synthesize } = {}) {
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
  const auth = createCommercialAuth({ synthesize, client: CLIENT, issuer: ISS, provider, provision: async (i) => { calls.provision.push(i); }, deprovision: async (i) => { calls.deprovision.push(i); } });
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
test('voice requires a verified session, same origin and enabled synthesis', async () => {
  const cookies = ['__Host-ask-owner-session=' + token('sub-test@example.com')];
  const request = ev('voice', { text: 'Hello' }, cookies);
  let calls = 0;
  const synthesize = async ({ text }) => {
    calls++;
    assert.equal(text, 'Hello');
    return new Response(Uint8Array.of(255, 251, 0, 1));
  };
  const { auth } = fixture({ synthesize });
  assert.equal((await fixture().auth(request)).statusCode, 503);
  assert.equal((await auth({ ...request, cookies: [] })).statusCode, 401);
  assert.equal((await auth({ ...request, headers: {} })).statusCode, 403);
  assert.equal((await auth(ev('voice', { text: 'x'.repeat(2001) }, cookies))).statusCode, 400);
  assert.equal(calls, 0);
  const result = await auth(request);
  assert.equal(calls, 1);
  assert.equal(result.headers['Content-Type'], 'audio/mpeg');
  assert.match(result.headers['Cache-Control'], /no-store/);
  assert.equal(result.isBase64Encoded, true);
  assert.deepEqual([...Buffer.from(result.body,'base64')], [255,251,0,1]);
});
