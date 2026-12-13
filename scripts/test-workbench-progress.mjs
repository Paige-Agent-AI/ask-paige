import assert from "node:assert/strict";
import { test } from "node:test";
import { runStep } from "../src/screens/runProgress.ts";

function step(details, outcome = "ok") {
  return runStep({
    kind: "tool", tool: "run_command", outcome,
    details: JSON.stringify({ command: "node --test", exit_code: 0, timed_out: false, ...details }),
  });
}

const passingCargoSuite = "test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.02s";

test("exit zero without a test summary stays unverified", () => {
  assert.equal(step({ stdout: "The runner exited" }).title, "Test results unverified");
  assert.equal(step({ stdout: "# pass 4\n# fail 0" }).tone, "warning");
  assert.equal(step({ stdout: "# tests 9\n# pass 4\n# fail 0" }).tone, "warning");
});

test("a recorded runner failure outranks exit zero", () => {
  assert.equal(step({ stdout: "# tests 4\n# pass 3\n# fail 1" }).tone, "error");
  assert.equal(step({ stdout: "ℹ tests 4\nℹ pass 3\nℹ fail 1" }).tone, "error");
  assert.equal(step({ command: "cargo test", stderr: "test result: FAILED. 3 passed; 1 failed; 0 ignored" }).tone, "error");
});

test("consistent positive TAP and spec summaries display the reported count", () => {
  for (const prefix of ["#", "ℹ"]) {
    const stdout = ["tests 5", "pass 4", "fail 0", "skipped 1"].map(line => `${prefix} ${line}`).join("\r\n");
    assert.deepEqual(step({ stdout }), {
      title: "Tests reported passing", detail: "4 passed · Exit code 0", tone: "success", tab: "Terminal",
    });
  }
});

test("multiple Cargo suites contribute their own counts", () => {
  const suites = [2, 0, 5].map(n => `test result: ok. ${n} passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.02s`);
  assert.equal(step({ command: "cargo test", stdout: suites.join("\n") }).detail, "7 passed · Exit code 0");
  assert.equal(step({ command: "cargo test", stdout: suites.join("\n").replace("0.02s", "") }).tone, "warning");
});

test("zero passing tests and interrupted tests use warning states", () => {
  assert.equal(step({ stdout: "# tests 0\n# pass 0\n# fail 0" }).title, "No passing tests reported");
  assert.equal(step({ stdout: "# tests 3\n# pass 2\n# fail 0\n# cancelled 1" }).tone, "warning");
});

test("a truncated second Cargo suite keeps the aggregate unverified", () => {
  const stdout = [passingCargoSuite, "test result: ok. 3 passed;"].join("\n");
  assert.equal(step({ command: "cargo test", stdout }).title, "Test results unverified");
});

test("a truncated Cargo failure takes precedence over a previous passing suite", () => {
  const stdout = [passingCargoSuite, "test result: FAILED."].join("\n");
  assert.equal(step({ command: "cargo test", stdout }).title, "Test output reports failures");
});

test("normal commands and existing hard failure receipts keep their outcomes", () => {
  assert.equal(step({ command: "npm run build" }).title, "Command finished");
  assert.equal(step({ timed_out: true }).title, "Command timed out");
  assert.equal(step({ visual_css_verified: false }).title, "Test file verification failed");
  assert.equal(step({ exit_code: 2 }).title, "Test command failed");
  assert.equal(step({}, "error").tone, "error");
});
