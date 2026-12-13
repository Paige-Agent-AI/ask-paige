import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const operationId = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const workId = "86be59bf-274e-4cbf-b485-ed87f05743b9";
const tree = "a".repeat(40);
const identity = { operationId, workId, workVersion: 3, workAttempt: 1 };
const result = {
  ...identity, workVersion: 2, receiptId: "native-runner:1",
  base: "b".repeat(40), reviewRef: "refs/heads/review", tree,
  changedPaths: ["src/sample.ts"], diffDigest: "c".repeat(64),
  test: { tree, argv: ["node", "--test", "sample.test.mjs"], exitCode: 0,
    complete: true, timedOut: false, outputDigest: "d".repeat(64) },
};
const evidence = { diff: "+sample change", stdout: "runner output", stderr: "" };
const settled = { ...identity, status: "succeeded", dispatchMarked: true, result, evidence };

function load(path, globals) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("exports", ...Object.keys(globals), outputText)(exports, ...Object.values(globals));
  return exports;
}

function client(fetch) {
  const EventSource = () => assert.fail("reopening Work must not open an event stream");
  const web = load("../src/adapter/web.ts", { fetch, EventSource });
  const work = load("../src/ask/hostedEngineeringWork.ts", { require: () => web });
  return { ...web, ...work };
}

test("reopening a saved Work only reads its opaque same-origin selector", async () => {
  const calls = [];
  const fetch = async (path, request) => {
    const { credentials, cache, redirect, method, body } = request;
    calls.push({ path, credentials, cache, redirect, method, body: JSON.parse(body) });
    return Response.json(settled);
  };
  for (const web of [client(fetch), client(fetch)]) {
    const selected = web.workSelector(`?work=${operationId}`);
    const response = await web.webHostAdapter.invoke("engineering_work_read", {
      operationId: selected, path: "foreign", command: "run",
    });
    const reopened = web.decodeHostedEngineeringWork(response, selected);
    assert.equal(reopened.workId, workId);
    assert.equal(reopened.result.workVersion, 2);
    assert.deepEqual(reopened.evidence, evidence);
  }
  assert.deepEqual(calls, Array.from({ length: 2 }, () => ({
    path: "/api/ask/v1/commands", credentials: "include", cache: "no-store", redirect: "error", method: "POST",
    body: { command: "engineering_work_read", args: { operationId } },
  })));
});

test("read denial and malformed or ambiguous links cannot load saved evidence", async () => {
  const web = client(() => assert.fail("invalid selectors must not be sent"));
  assert.equal(web.workSelector(""), null);
  assert.equal(web.workSelector(`?work=${operationId}&work=${operationId}`), "");
  assert.equal(web.originalId.test(web.workSelector("?work=foreign")), false);
  for (const malformed of [undefined, "foreign", ""]) {
    await assert.rejects(web.webHostAdapter.invoke("engineering_work_read", { operationId: malformed }), /Work link is invalid/);
  }
  for (const status of [401, 403, 404]) {
    const denied = client(async () => Response.json({ error: "not_found" }, { status }));
    await assert.rejects(denied.webHostAdapter.invoke("engineering_work_read", { operationId }), { httpStatus: status });
  }
  for (const response of [
    { ...settled, operationId: workId },
    { ...settled, result: { ...result, operationId: workId } },
    { ...settled, result: { ...result, workAttempt: 2 } },
    { ...settled, result: { ...result, workVersion: 3 } },
    { ...settled, evidence: { ...evidence, stdout: null } },
    { ...settled, result: { ...result, test: { ...result.test, tree: "f".repeat(40) } } },
    { ...settled, result: { ...result, test: { ...result.test, complete: false } } },
  ]) {
    assert.throws(() => web.decodeHostedEngineeringWork(response, operationId), /could not be verified/);
  }
});

test("saved Work requires a verified read response and cannot call engineering actions", async () => {
  const unexpected = client(async () => Response.json(settled, { status: 202 }));
  await assert.rejects(unexpected.webHostAdapter.invoke("engineering_work_read", { operationId }), /could not be verified/);
  const web = client(() => assert.fail("unqualified commands must not be sent"));
  for (const command of ["engineering_work_start", "engineering_work_status"]) {
    await assert.rejects(web.webHostAdapter.invoke(command, { operationId }), { code: "UNAVAILABLE" });
  }
  assert.equal(web.hostedAppPath("/app/new"), "/app/");
  assert.equal(web.hostedAppPath("/application"), "/");
  assert.equal(web.hostedAppPath("//other.example/app/"), "/");
});

test("a saved Work recheck refuses a conflicting attempt at the same version", () => {
  const web = client(() => assert.fail("checking Work continuity must not make a request"));
  const previous = web.decodeHostedEngineeringWork(settled, operationId);
  const conflictingAttempt = web.decodeHostedEngineeringWork({
    ...settled, workAttempt: 2, result: { ...result, workAttempt: 2 },
  }, operationId);
  const laterAttempt = web.decodeHostedEngineeringWork({
    ...settled, workVersion: 4, workAttempt: 2,
    result: { ...result, workVersion: 3, workAttempt: 2 },
  }, operationId);
  const earlierVersion = web.decodeHostedEngineeringWork({ ...identity, workVersion: 2, status: "claimed" }, operationId);
  const changedWork = web.decodeHostedEngineeringWork({ ...identity, workId: operationId, status: "claimed" }, operationId);

  assert.equal(web.acceptsHostedWorkRead(previous, conflictingAttempt), false);
  assert.equal(web.acceptsHostedWorkRead(previous, earlierVersion), false);
  assert.equal(web.acceptsHostedWorkRead(previous, changedWork), false);
  assert.equal(web.acceptsHostedWorkRead(previous, previous), true);
  assert.equal(web.acceptsHostedWorkRead(previous, laterAttempt), true);
});

test("an accepted Work stays pending and a retained failure stays failed", () => {
  const web = client(() => assert.fail("decoding evidence must not make a request"));
  const pending = { ...identity, status: "claimed" };
  assert.deepEqual(web.decodeHostedEngineeringWork(pending, operationId), pending);
  const failed = { ...settled, status: "failed", result: {
    ...result, test: { ...result.test, exitCode: 1, complete: false },
  } };
  const restored = web.decodeHostedEngineeringWork(failed, operationId);
  assert.equal(restored.status, "failed");
  assert.equal(restored.result.test.exitCode, 1);
  assert.equal(restored.result.test.complete, false);
  assert.throws(() => web.decodeHostedEngineeringWork({ ...settled, status: "failed" }, operationId), /could not be verified/);
});

test("a retained truncation marker overrides a claimed complete pass on either stream", () => {
  const web = client(() => assert.fail("decoding evidence must not make a request"));
  const marker = "... [output truncated at 262144 bytes]";
  for (const stream of ["stdout", "stderr"]) {
    const truncatedEvidence = { ...evidence, [stream]: `saved log\r\n${marker}\r\n` };
    assert.throws(() => web.decodeHostedEngineeringWork({ ...settled, evidence: truncatedEvidence }, operationId), /Truncated test output/);
    const failed = { ...settled, status: "failed", evidence: truncatedEvidence,
      result: { ...result, test: { ...result.test, exitCode: 1 } } };
    const restored = web.decodeHostedEngineeringWork(failed, operationId);
    assert.equal(restored.status, "failed");
    assert.equal(restored.outputTruncated, true);
  }
});
