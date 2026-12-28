import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const commands = ["workflow_outputs", "workflow_read_output", "workflow_reveal_output", "workflow_decide_output"];
test("the four restored operations are local to the main desktop window", () => {
  const caps = JSON.parse(source("src-tauri/capabilities/default.json"));
  assert.deepEqual(caps.windows, ["main"]);
  assert.equal(caps.remote, undefined);
  for (const command of commands) {
    assert.equal(caps.permissions.filter(p => p === "allow-" + command.replaceAll("_","-")).length, 1);
    assert(source("src-tauri/build.rs").includes('"'+command+'"'));
    assert(source("src-tauri/src/lib.rs").includes("outputs::"+command+","));
    assert(!source("src/adapter/web.ts").includes(command));
  }
});
test("outputs tab uses native navigation only, never the hosted transport", () => {
  const shell = source("src/screens/AskPaige.tsx");
  assert(source("src/workspaceNavigation.tsx").includes('"Outputs"'));
  assert(!shell.match(/const hostedWorkbenchTabs = .*Outputs/));
  assert(shell.includes('id="workbench-view-Outputs"'));
  assert(shell.includes('aria-labelledby="workbench-tab-Outputs"'));
  assert(shell.includes('visible && rightOpen && !teamPicker && workbenchTab === "Outputs"'));
});
test("approval status follows the exact artifact, not another decision in the turn", async () => {
  const { outputReview } = await import("../src/ask/outputReview.ts");
  const artifact = {path: "a.md",sha:"d".repeat(64)};
  const entry = {turn_id:"t",kind:"approval",tool:"workflow_output_decision",outcome:"discarded",
    details:JSON.stringify({id:"k",path:"a.md",sha256:artifact.sha})};
  assert.equal(outputReview([entry],"t",artifact), "discarded");
  assert.equal(outputReview([entry],"t",{...artifact,path:"b.md"}), null);
  assert.equal(outputReview([entry],"t",{...artifact,sha:"b".repeat(64)}), null);
  assert.equal(outputReview([entry],"other",artifact), null);
  for (const change of [{details:"?"},{outcome:"declined"},{kind:"tool"},{tool:"other"}]) {
    assert.equal(outputReview([{...entry,...change}],"t",artifact),null);
  }
  assert.equal(outputReview([{...entry,tool:"workflow_acceptance",outcome:"accepted"}],"t",artifact),"accepted");
});

test("connection setup stays in the picker and successful status updates clear stale failures", () => {
  const shell = source("src/screens/AskPaige.tsx");
  assert.doesNotMatch(shell, /ask-connect-banner|productionReady|ask-status-chip/);
  assert.match(shell, /onConnections=\{\(\) => onNavigate\("models"\)\}/);
  const hook = source("src/hooks/useAsk.ts");
  assert.doesNotMatch(hook, /setError\("Gateway probe failed/);
  assert.doesNotMatch(hook, /setStatus\(s\);(?!\s*setStatusFailure\(null\);)/);
});
