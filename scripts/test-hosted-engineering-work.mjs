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
    calls.push({ path, credentials: request.credentials, body: JSON.parse(request.body) });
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
    path: "/api/ask/v1/commands", credentials: "include",
    body: { command: "engineering_work_read", args: { operationId } },
  })));
});

test("read denial and malformed or ambiguous links cannot load saved evidence", async () => {
  const web = client(async () => Response.json({ error: "not_found" }, { status: 404 }));
  assert.equal(web.workSelector(""), null);
  assert.equal(web.workSelector(`?work=${operationId}&work=${operationId}`), "");
  assert.equal(web.originalId.test(web.workSelector("?work=foreign")), false);
  await assert.rejects(web.webHostAdapter.invoke("engineering_work_read", { operationId }), /not_found/);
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

  assert.equal(web.acceptsHostedWorkRead(previous, conflictingAttempt), false);
  assert.equal(web.acceptsHostedWorkRead(previous, earlierVersion), false);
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

const issue = "ANT-174";
const ready = { issue, operationId, canStart: true, workId: null, status: "ready" };
const acceptedWork = { operationId, workId, status: "claimed" };

test("commercial saved work opens within the app and preserves its operation", async () => {
  const calls = [];
  const web = client(async (path, request) => {
    assert.equal(path, "/api/ask/v1/commands");
    calls.push(JSON.parse(request.body));
    return Response.json({ issue, operationId, workId, canStart: false, status: "succeeded" });
  });
  for (const pathname of ["/app", "/app/", "/app/new"]) {
    assert.equal(await web.hostedEngineeringWorkLink(issue, web.webHostAdapter.invoke, pathname), `/app/?work=${operationId}`);
    assert.equal(web.hostedAppPath(pathname), "/app/");
  }
  assert.equal(web.hostedAppPath("/"), "/");
  assert.equal(web.hostedAppPath("/application"), "/");
  assert.equal(web.hostedAppPath("//other.example/app/"), "/");
  assert.deepEqual(calls, [
    { command: "engineering_work_status", args: { issue } },
    { command: "engineering_work_status", args: { issue } },
    { command: "engineering_work_status", args: { issue } },
  ]);
});

test("only an explicit request to do a single issue enters hosted coding", () => {
  const web = client(() => assert.fail("reading the composer draft must not make requests"));
  assert.equal(web.hostedEngineeringIssue("Please work on Linear issue ant-174."), issue);
  assert.equal(web.hostedEngineeringIssue("Start ANT-174"), issue);
  assert.equal(web.hostedEngineeringIssue("Fix ANT-174"), issue);
  for (const message of ["What is ANT-174?", "Do not start ANT-174", "Start ANT-174 and ANT-175", "ANT-174", "Start ANT-174 with Admin"]) {
    assert.equal(web.hostedEngineeringIssue(message), null);
  }
});

test("the ordinary signed-in start uses one server-selected operation and its saved Work link", async () => {
  const calls = [];
  const web = client(async (path, request) => {
    assert.equal(path, "/api/ask/v1/commands");
    assert.equal(request.credentials, "include");
    assert.ok(request.headers["Idempotency-Key"]);
    const body = JSON.parse(request.body);
    calls.push(body);
    return body.command === "engineering_work_status"
      ? Response.json(ready)
      : Response.json(acceptedWork, { status: 202 });
  });
  assert.equal(await web.hostedEngineeringWorkLink(issue, web.webHostAdapter.invoke), `/?work=${operationId}`);
  assert.deepEqual(calls, [
    { command: "engineering_work_status", args: { issue } },
    { command: "engineering_work_start", args: { issue, operationId } },
  ]);
  assert.deepEqual(web.toHostedArgs("engineering_work_start", { issue, operationId, repositoryId: "client-chosen" }), { issue, operationId });
});

test("existing work opens read-only and unavailable, foreign, or malformed status never starts", async () => {
  for (const [status, body] of [
    [200, { ...acceptedWork, issue, canStart: false }],
    [200, { ...ready, issue: "ANT-175" }],
    [200, { ...ready, status: "claimed" }],
    [403, { error: "denied" }],
    [503, { error: "engineering_unavailable" }],
  ]) {
    const calls = [];
    const web = client(async (_path, request) => {
      const entry = JSON.parse(request.body);
      calls.push(entry.command);
      return Response.json(body, { status });
    });
    const next = web.hostedEngineeringWorkLink(issue, web.webHostAdapter.invoke);
    if (body.canStart === false) assert.equal(await next, `/?work=${operationId}`);
    else await assert.rejects(next, /could not be verified|doesn’t have access|unavailable/);
    assert.deepEqual(calls, ["engineering_work_status"]);
  }
});

test("unknown start acknowledgments recover the original selector without a retry or fallback", async () => {
  for (const start of [
    () => { throw new Error("network disconnected"); },
    () => Response.json({ ...acceptedWork, operationId: workId }, { status: 202 }),
    () => Response.json(acceptedWork, { status: 200 }),
  ]) {
    const calls = [];
    const web = client(async (_path, request) => {
      const body = JSON.parse(request.body);
      calls.push(body.command);
      return body.command === "engineering_work_status" ? Response.json(ready) : start();
    });
    assert.equal(await web.hostedEngineeringWorkLink(issue, web.webHostAdapter.invoke), `/?work=${operationId}`);
    assert.deepEqual(calls, ["engineering_work_status", "engineering_work_start"]);
  }
});

test("an explicit start refusal keeps the request in the composer instead of opening Work", async () => {
  const calls = [];
  const web = client(async (_path, request) => {
    const body = JSON.parse(request.body);
    calls.push(body.command);
    return body.command === "engineering_work_status"
      ? Response.json(ready)
      : Response.json({ error: "not_found" }, { status: 404 });
  });
  await assert.rejects(web.hostedEngineeringWorkLink(issue, web.webHostAdapter.invoke), /could not be started/);
  assert.deepEqual(calls, ["engineering_work_status", "engineering_work_start"]);
});
