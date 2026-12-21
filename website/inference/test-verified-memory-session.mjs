import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createInferenceHandler } from "./handler.mjs";
import { verifiedSessionExpiry } from "./memory-turn.mjs";

const now = Date.parse("2026-12-20T20:00:00Z");
const expiry = now / 1000 + 900;
const cookie = "__Host-ask-owner-session=";
const tokenFor = exp => "header." + Buffer.from(JSON.stringify({ exp })).toString("base64url") + ".signature";
const token = tokenFor(expiry);
const digest = value => createHash("sha256").update(value).digest("hex");
const expected = new Date(expiry * 1000).toISOString();

test("an authenticated expiry survives array, header-only and equivalent dual ingress formats", () => {
  for (const request of [
    [cookie + token],
    { cookies: [cookie + token] },
    { headers: { cookie: "theme=p" + "; " + cookie + token } },
    { cookies: ["theme=p", cookie + token], headers: { cookie: "theme=p, " + cookie + token } },
  ]) assert.equal(verifiedSessionExpiry(request, digest(token), now), expected);
});

test("duplicate or conflicting cookie representations cannot attach Memory", () => {
  for (const request of [
    { cookies: [cookie + token, cookie + token] },
    { cookies: [cookie + token], headers: { cookie: cookie + tokenFor(expiry + 1) } },
    { cookies: ["theme=p", cookie + token], headers: { cookie: "theme=q; " + cookie + token } },
    { cookies: [], headers: { cookie: cookie + token } },
    { headers: { Cookie: cookie + token, cookie: cookie + token } },
  ]) assert.equal(verifiedSessionExpiry(request, digest(token), now), null);
});

test("unmatching, expired and out-of-window proofs leave Memory detached", () => {
  assert.equal(verifiedSessionExpiry({ cookies: [cookie + token] }, digest(tokenFor(expiry + 1)), now), null);
  for (const exp of [now / 1000, now / 1000 - 1, now / 1000 + 3601, null]) {
    const invalid = tokenFor(exp);
    assert.equal(verifiedSessionExpiry({ cookies: [cookie + invalid] }, digest(invalid), now), null);
  }
});

test("the ordinary Accept handler passes the authenticated expiry from header-only ingress", async () => {
  const actor = "aaaaaaaa-bbbb-4ccc-8ddd-000000000001";
  const key = "aaaaaaaa-bbbb-4ccc-8ddd-000000000002";
  let attached;
  let dispatch;
  const handler = createInferenceHandler({
    clock: () => now,
    readApiKey: async () => { throw new Error("The fixture does not invoke inference"); },
    claimOperation: async () => "fresh",
    privacyQualified: () => true,
    memoryEligible: true,
    acceptTurn: async value => { attached = value; return true; },
    startGeneration: value => { dispatch = value; return { ack: Promise.resolve() }; },
  });
  const path = "/api/ask/v1/commands";
  const response = await handler({
    version: "2.0", rawPath: path, routeKey: "POST " + path,
    headers: { "idempotency-key": key, cookie: cookie + token },
    requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: {
      productionActor: actor, productionScope: "fixture/ask-paige/ask-paige/production", productionSession: digest(token),
    } } },
    body: JSON.stringify({ command: "ask_send", args: { message: "Fixture question" } }),
  });
  assert.equal(response.statusCode, 202);
  assert.equal(attached.sessionUntil, expected);
  assert.equal(attached.session, digest(token));
  assert.equal(JSON.stringify(dispatch).includes(token), false);
});
