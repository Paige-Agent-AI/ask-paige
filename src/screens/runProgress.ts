import type { ExecutionEvent } from "../types/chats";

export type RunStep = {
  title: string;
  detail?: string;
  tone: "neutral" | "success" | "warning" | "error";
  tab: "Plan" | "Changes" | "Terminal" | "Activity";
};

function facts(event: ExecutionEvent): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(event.details);
    if (value && typeof value === "object") return value as Record<string, unknown>;
  } catch { /* Older receipts may have plain-text details. */ }
  return {};
}

function testCommand(command: unknown) {
  return typeof command === "string" && /(?:^|[/\\\s])(?:cargo(?:\.exe)?\s+test\b|npm(?:\.cmd)?\s+(?:run\s+)?test\b|node(?:\.exe)?\s+--test\b|pytest\b|go\s+test\b|dotnet\s+test\b)/i.test(command);
}

function testSummary(output: string): { passed?: number; failed?: boolean } {
  const cargo = [...output.matchAll(/^test result:[ \t]*([^\r\n]*)/gm)].map(([, summary]) => summary);
  const node = [...output.matchAll(/^(?:#|ℹ)[ \t]+(tests|pass|fail|cancelled|skipped|todo)[ \t]+(\d+)[ \t]*\r?$/gm)];
  const cargoFailure = /^(?:FAILED\b|ok\.[ \t]+\d+ passed;[ \t]+[1-9]\d* failed\b)/;
  if (cargo.some((summary) => cargoFailure.test(summary))
    || node.some(([, label, count]) => label === "fail" && Number(count) > 0)) return { failed: true };
  if (cargo.length && node.length) return {};
  if (cargo.length) {
    const suiteCounts = /^ok\.[ \t]+(\d+) passed;[ \t]+0 failed;/;
    const suiteEnd = /^[ \t]+\d+ ignored;[ \t]+\d+ measured;[ \t]+\d+ filtered out;[ \t]+finished in \d+(?:\.\d+)?s[ \t]*$/;
    let passed = 0;
    for (const summary of cargo) {
      const counts = summary.match(suiteCounts);
      if (!counts || !suiteEnd.test(summary.slice(counts[0].length))) return {};
      passed += Number(counts[1]);
    }
    return Number.isSafeInteger(passed) ? { passed } : {};
  }
  const counts = new Map(node.map(([, label, count]) => [label, Number(count)]));
  if (counts.size !== node.length || [...counts.values()].some((count) => !Number.isSafeInteger(count))) return {};
  const tests = counts.get("tests");
  const passed = counts.get("pass");
  if (tests === undefined || passed === undefined || counts.get("fail") !== 0 || (counts.get("cancelled") ?? 0) > 0) return {};
  return tests === passed + (counts.get("skipped") ?? 0) + (counts.get("todo") ?? 0) ? { passed } : {};
}

export function runStep(event: ExecutionEvent): RunStep | undefined {
  if (event.kind === "plan" && event.tool === "submit_workbench_plan" && event.outcome === "ok")
    return { title: "Plan saved", tone: "success", tab: "Plan" };
  if (event.kind === "tool" && event.tool === "write_file" && event.outcome === "committed_verified") {
    const { path } = facts(event);
    return { title: "Edit verified", detail: typeof path === "string" ? path : undefined, tone: "success", tab: "Changes" };
  }
  if (event.kind === "tool" && event.tool === "run_command") {
    const { command, exit_code: code, stdout, stderr, timed_out: timedOut, visual_css_verified: visualVerified } = facts(event);
    const tests = testCommand(command);
    if (typeof code !== "number" || timedOut)
      return { title: timedOut ? "Command timed out" : "Command result recorded", tone: timedOut || event.outcome === "error" ? "error" : "neutral", tab: "Terminal" };
    if (visualVerified === false)
      return { title: "Test file verification failed", detail: "Exit code " + code, tone: "error", tab: "Terminal" };
    if (code === 0 && event.outcome === "error")
      return { title: "Command reported an error", detail: "Exit code 0", tone: "error", tab: "Terminal" };
    const detail = `Exit code ${code}`;
    if (code !== 0) return { title: tests ? "Test command failed" : "Command failed", detail, tone: "error", tab: "Terminal" };
    if (!tests) return { title: "Command finished", detail, tone: "success", tab: "Terminal" };
    const output = [stdout, stderr].filter((part): part is string => typeof part === "string").join("\n");
    const { passed, failed } = testSummary(output);
    if (failed) return { title: "Test output reports failures", detail, tone: "error", tab: "Terminal" };
    if (passed === undefined) return { title: "Test results unverified", detail: `No complete test summary · ${detail}`, tone: "warning", tab: "Terminal" };
    if (passed === 0) return { title: "No passing tests reported", detail, tone: "warning", tab: "Terminal" };
    return { title: "Tests reported passing", detail: `${passed.toLocaleString()} passed · ${detail}`, tone: "success", tab: "Terminal" };
  }
  if (event.kind === "tool" && event.tool === "git_diff" && event.outcome === "ok")
    return { title: "Diff recorded", tone: "success", tab: "Changes" };
  if (event.kind === "handoff")
    return { title: "Specialist handoff", detail: event.summary, tone: "neutral", tab: "Activity" };
  if (event.kind === "approval" && event.outcome === "declined")
    return { title: "Approval declined", detail: event.summary, tone: "warning", tab: "Activity" };
  if (event.tool === "task_paused" && event.outcome === "paused")
    return { title: "Checkpoint saved", tone: "warning", tab: "Activity" };
  if (event.tool === "workflow_batch_continued" || event.tool === "workflow_restart_test")
    return { title: "Continued from saved work", tone: "neutral", tab: "Activity" };
  if (event.tool === "turn_ended" && event.outcome === "cancelled")
    return { title: "Task stopped", tone: "neutral", tab: "Activity" };
  return undefined;
}

export function liveRunLabel(event: ExecutionEvent | undefined, tool: string | undefined, starting: boolean) {
  if (starting) return "Starting your request";
  if (event?.tool === "workflow_batch_continued") return "Continuing from the saved checkpoint";
  if (event?.tool === "workflow_restart_test") return "Preparing the saved tests";
  if (event?.tool === "model_recovery" && event.outcome === "retrying") return "Retrying the model from saved results";
  if (tool === "run_command") return "Running the command in your project";
  if (tool === "list_files") return "Checking the project structure";
  if (tool === "read_file") return "Inspecting the project files";
  if (tool === "git_diff" || tool === "git_log" || tool === "git_status") return "Reviewing the repository";
  if (tool === "write_file") return "Applying the approved edit";
  if (tool === "submit_workbench_plan") return "Saving the plan";
  if (event?.kind === "handoff") return "Coordinating with a specialist";
  return "Working on your request";
}
