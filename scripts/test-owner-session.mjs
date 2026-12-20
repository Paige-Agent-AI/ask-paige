import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const source = readFileSync(new URL("../src/ownerSession.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exports = {};
new Function("exports", outputText)(exports);
const { readOwnerAccount, verifyOwnerSession, signOutOwner } = exports;

const documentWith = (value) => ({
  querySelector(selector) {
    assert.equal(selector, 'meta[name="ask-owner-account"]');
    if (value === undefined) return null;
    return { getAttribute: (name) => { assert.equal(name, "content"); return value; } };
  },
});

test("the owner account is read only from the exact pinned meta shape", () => {
  assert.equal(readOwnerAccount(documentWith("AP-0123-4567-89AB-CDEF")), "AP-0123-4567-89AB-CDEF");
  assert.equal(readOwnerAccount(documentWith("  AP-0123-4567-89AB-CDEF  ")), "AP-0123-4567-89AB-CDEF");
  assert.equal(readOwnerAccount({ querySelector: () => null }), null);
  for (const invalid of [undefined, null, "", "owner@example.test", "AP-0123-4567-89AB-CDEI",
    "ap-0123-4567-89ab-cdef", "AP-0123-4567-89AB-CDEF-EXTRA", "AP-0123-4567-89AB-CDEF<script>"]) {
    assert.equal(readOwnerAccount(documentWith(invalid)), null);
  }
});

test("owner session and sign-out stay same-origin and never read cookies or credentials", async () => {
  const calls = [];
  const request = async (path, options) => {
    calls.push([path, options]);
    return new Response(null, { status: 204 });
  };
  assert.equal(await verifyOwnerSession(request), "signed-in");
  assert.equal(calls[0][0], "/api/ask-owner/auth/session");
  assert.deepEqual({ method: calls[0][1].method, credentials: calls[0][1].credentials,
    cache: calls[0][1].cache, redirect: calls[0][1].redirect },
  { method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error" });
  assert.equal(await verifyOwnerSession(async () => new Response(null, { status: 401 })), "signed-out");
  assert.equal(await verifyOwnerSession(async () => new Response(null, { status: 503 })), "unavailable");
  assert.equal(await verifyOwnerSession(async () => ({ status: 204, redirected: true })), "unavailable");
  assert.equal(await verifyOwnerSession(async () => { throw new Error("offline"); }), "unavailable");

  const signOutCalls = [];
  const sequence = (responses) => async (path, options) => {
    signOutCalls.push([path, options]);
    const next = responses[signOutCalls.length - 1];
    if (next instanceof Error) throw next;
    return new Response(null, { status: next });
  };
  assert.equal(await signOutOwner(sequence([204, 401])), "confirmed");
  assert.equal(signOutCalls[0][0], "/api/ask-owner/auth/sign-out");
  assert.equal(signOutCalls[0][1].method, "POST");
  assert.equal(signOutCalls[0][1].credentials, "same-origin");
  assert.equal(signOutCalls[0][1].cache, "no-store");
  assert.equal(signOutCalls[0][1].redirect, "error");
  assert.equal(signOutCalls[0][1].headers["x-amz-content-sha256"], EMPTY_SHA256);
  assert.equal(signOutCalls[0][1].body, undefined);
  assert.equal(signOutCalls[1][0], "/api/ask-owner/auth/session");

  const outcome = async (responses) => {
    signOutCalls.length = 0;
    return signOutOwner(sequence(responses));
  };
  assert.equal(await outcome([503, 401]), "unconfirmed");
  assert.equal(await outcome([503, 204]), "failed");
  assert.equal(await outcome([204, 204]), "failed");
  assert.equal(await outcome([200, 401]), "unconfirmed");
  assert.equal(await outcome([new Error("offline"), 401]), "unconfirmed");
  assert.equal(await outcome([new Error("offline"), new Error("offline")]), "unavailable");
  assert.equal(await outcome([204, new Error("offline")]), "unavailable");
  assert.doesNotMatch(source, /document\.cookie|localStorage|sessionStorage|Authorization|Bearer/);
});
