import { test } from "node:test";
import assert from "node:assert/strict";
import { liveRunLabel, runStep } from "../src/screens/runProgress.ts";

test("source inspection shows the actual active operation", () => {
  assert.equal(liveRunLabel(undefined,"search_files",false),"Searching project files");
  assert.equal(liveRunLabel(undefined,"git_worktrees",false),"Checking the project’s worktrees");
  assert.notEqual(liveRunLabel(undefined,"search_files",false), liveRunLabel(undefined,"read_file",false));
});

function step(extra, outcome = "ok") {
  return runStep({
    kind: "tool", tool: "run_command", outcome, summary: "Check effects before retrying.",
    details: JSON.stringify({
      command: "cargo test --offline", stdout: "test result: ok. 1 passed",
      exit_code: 0, timed_out: false, ...extra,
    }),
  });
}

test("interrupted command receipts cannot display a passing result", () => {
  assert.equal(step({cancelled: true, killed: true, exit_code: null}, "cancelled").title, "Command stopped");
  assert.equal(step({timed_out: true, killed: true, exit_code: null}, "error").title, "Command timed out");
  assert.equal(step({exit_code: null}, "error").title, "Command unresolved");
  assert.equal(step({output_complete: false}).title, "Test result unconfirmed");
  assert.equal(step({output_complete: false, exit_code: 1}, "error").tone, "error");
  assert.equal(step({output_complete: true}).title, "Test command passed");
  assert.equal(step({}).title, "Test command passed");
});
