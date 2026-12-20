import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { evaluateInference } from "./evaluate-inference.mjs";

const output = process.argv[2];
if (!output) throw new Error("Provide a directory for the internal synthetic diagnostics report.");
const report = await evaluateInference();
const tokens = await readFile(new URL("../src/styles/tokens.css", import.meta.url), "utf8");
const darkTokens = tokens.match(/:root\[data-theme="dark"\]\s*\{[^}]+\}/)?.[0];
if (!darkTokens) throw new Error("The Ask PAIGE theme tokens could not be found.");

const names = {
  context: "Context limit", retrieval: "Memory retrieval", model: "Answer quality",
  application: "Application state", provider: "Provider response",
};
const terminals = {
  FINAL: "Final published", WITHHELD: "Reply withheld", INTERRUPTED: "Interrupted", LIMIT_REACHED: "Free limit reached",
  REFUSED: "Refused", pending: "Pending delivery", superseded: "Another attempt settled",
};
const persistence = {
  confirmed: "Confirmed", unconfirmed: "Unconfirmed", uncertain: "Outcome uncertain", not_attempted: "No save attempted",
};
const memoryStates = {
  disabled: "Disabled", not_run: "No read attempted", unavailable: "Unavailable", empty: "None returned", returned: "Returned",
};
const providerStates = {
  completed: "Stream completed", failed: "Stream failed", cancelled: "Cancelled", context_rejected: "Context rejected",
  consumer_closed: "Consumer closed", not_started: "Stream never started",
};
const reasons = {
  stop: "Stopped", length: "Output limit reached", tool_calls: "Tool call", content_filter: "Content filter",
  function_call: "Function call", error: "Provider error",
};

const escaped = value => String(value).replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);
const numeric = new Intl.NumberFormat("en-US");
const number = value => value == null ? "Unreported" : numeric.format(value);
const duration = value => value == null ? "Unreported" : number(value) + " ms";
const check = value => value == null ? "Unassessed" : value ? "Matched" : "Mismatch";
const field = (name, value) => `<div><dt>${escaped(name)}</dt><dd>${escaped(value ?? "Unreported")}</dd></div>`;
const group = (name, fields) => `<div class="group"><h3>${name}</h3><dl>${fields.map(pair => field(...pair)).join("")}</dl></div>`;

function card(row, index, expanded = false) {
  const { receipt, assessment } = row;
  const inference = receipt.inference ?? {};
  const counts = inference.tokens ?? {};
  const phase = assessment.cause ? names[assessment.cause] : "Passed";
  const annotation = assessment.pass ? phase : "Needs investigation";
  const model = inference.servedModel ?? (inference.modelConflict ? "Conflicting reports" : "Unreported");
  const provider = inference.servedProvider ?? (inference.providerConflict ? "Conflicting reports" : "Unreported");
  const changed = row.modelChanged == null ? "No comparable prior turn" : row.modelChanged ? "Changed" : "Same model";
  return `<details id="case-${index + 1}"${expanded ? " open" : ""}>
    <summary>
      <span class="title">${escaped(row.name)}</span>
      <span class="model">${escaped(model)}</span>
      <span class="result${assessment.pass ? "" : " review"}">${escaped(annotation)}</span>
    </summary>
    <div class="details">
      ${group("Model routing", [
        ["Requested route", receipt.requestedRoute], ["Served model", model], ["Provider", provider],
        ["Model vs prior turn", changed],
      ])}
      ${group("Response", [
        ["First text", duration(inference.firstTextMs)], ["Stream duration", duration(inference.streamMs)],
        ["Stream state", providerStates[inference.status]], ["Finish reason", reasons[inference.finishReason]],
        ["Application terminal", terminals[receipt.terminal]], ["Reply saved", persistence[receipt.persistence]],
      ])}
      ${group("Context and tokens", [
        ["Message content bytes", number(inference.inputBytes)],
        ["History used / omitted", receipt.history ? number(receipt.history.used) + " / " + number(receipt.history.omitted) : null],
        ["Input tokens", number(counts.input)], ["Output tokens", number(counts.output)],
        ["Cached input tokens", number(counts.cached)], ["Reasoning tokens", number(counts.reasoning)],
      ])}
      ${group("Memory and behavior", [
        ["Memory read", memoryStates[receipt.memory.retrieval]], ["Records returned", number(receipt.memory.retrieved)],
        ["Records in request", inference.requestAttempted ? number(receipt.memory.included) : "No request attempted"],
        ["Expected context", check(assessment.reference)],
        ["PAIGE identity", check(assessment.identity)], ["Preference and style",
          assessment.memory === null ? "Unassessed" : check(assessment.memory && assessment.style)],
        ["Completion claim", assessment.contradictedWorkEvidence ? "Contradicted by Work evidence" : check(assessment.workEvidenceMatch)],
      ])}
    </div>
  </details>`;
}

const sequence = report.rows.filter(row => row.group === "sequence");
const controls = report.rows.filter(row => row.group === "control");
const passed = report.rows.filter(row => row.assessment.pass).length;
const modelCount = new Set(sequence.map(row => row.receipt.inference.servedModel).filter(Boolean)).size;
const providerCount = new Set(sequence.map(row => row.receipt.inference.servedProvider).filter(Boolean)).size;
const style = `
  * { box-sizing: border-box; }
  html { background: var(--pd-bg); color: var(--pd-text); font-family: var(--pd-font-sans); }
  body { margin: 0; font-size: var(--pd-text-base); line-height: 1.55; }
  a { color: var(--pd-accent); text-underline-offset: .25em; }
  :focus-visible { outline: 2px solid var(--pd-focus); outline-offset: 3px; }
  .wrap { width: min(calc(100% - 2 * var(--pd-space-4)), 63rem); margin-inline: auto; }
  header { background: var(--pd-surface); border-bottom: 1px solid var(--pd-border); }
  .bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--pd-space-2) var(--pd-space-4); }
  .brand { padding-block: var(--pd-space-3); font-weight: 700; }
  nav { display: flex; flex-wrap: wrap; gap: var(--pd-space-4); font-size: var(--pd-text-sm); }
  nav a { display: inline-flex; align-items: center; min-height: var(--pd-touch-target); }
  main { padding: var(--pd-space-6) 0 var(--pd-space-10); }
  h1,h2,h3,p { margin: 0; }
  h1 { font-size: var(--pd-text-2xl); line-height: 1.2; }
  h2 { font-size: var(--pd-text-xl); line-height: 1.3; }
  h3 { font-size: var(--pd-text-base); }
  p { margin-top: var(--pd-space-1); color: var(--pd-text-muted); }
  .metrics { display: flex; flex-wrap: wrap; margin: var(--pd-space-4) 0 var(--pd-space-6);
    padding: var(--pd-space-3) 0; gap: var(--pd-space-3) var(--pd-space-8); border-block: 1px solid var(--pd-border); }
  .metrics dt { font-size: var(--pd-text-sm); color: var(--pd-text-muted); }
  .metrics dd { font-size: var(--pd-text-lg); font-weight: 650; margin: 0; font-variant-numeric: tabular-nums; }
  section + section { margin-top: var(--pd-space-8); }
  .cases { margin-top: var(--pd-space-3); border: 1px solid var(--pd-border); border-radius: var(--pd-radius-lg);
    background: var(--pd-surface); }
  details + details { border-top: 1px solid var(--pd-border); }
  summary { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr) minmax(0, .8fr); align-items: center;
    min-height: var(--pd-touch-target); gap: var(--pd-space-2) var(--pd-space-4); padding: var(--pd-space-3) var(--pd-space-4);
    cursor: pointer; overflow-wrap: anywhere; }
  summary::-webkit-details-marker { display: none; }
  summary:hover { background: var(--pd-surface-2); }
  summary:focus-visible { outline-offset: -3px; }
  .title { display: flex; align-items: baseline; gap: var(--pd-space-2); font-weight: 650; }
  .title::before { content: ""; width: .43rem; height: .43rem; flex: 0 0 auto; align-self: center;
    border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); }
  details[open] .title::before { transform: rotate(45deg); }
  .model,.result { font-size: var(--pd-text-sm); color: var(--pd-text-muted); }
  .model { font-family: var(--pd-font-mono); }
  .result { text-align: end; }
  .result.review { color: var(--pd-danger); font-weight: 650; }
  .details { padding: var(--pd-space-4); border-top: 1px solid var(--pd-border); background: var(--pd-surface-2);
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--pd-space-4) var(--pd-space-8); }
  .group dl { margin: var(--pd-space-1) 0 0; font-size: var(--pd-text-sm); }
  .group dl div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: var(--pd-space-2);
    align-items: baseline; padding-block: var(--pd-space-1); border-bottom: 1px solid var(--pd-border); }
  .group dt { color: var(--pd-text-muted); }
  .group dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  @media (max-width: 48rem) {
    summary { grid-template-columns: minmax(0, 1fr) minmax(0, .65fr); }
    .title { grid-column: 1 / -1; }
  }
  @media (max-width: 39rem) {
    .details { grid-template-columns: minmax(0, 1fr); }
    .bar { gap: 0 var(--pd-space-4); }
    .metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--pd-space-3); }
  }
  @media (forced-colors: active) { :focus-visible { outline-color: Highlight; } }
`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Response diagnostics · Ask PAIGE</title>
<style>${tokens}\n@media (prefers-color-scheme: dark) { ${darkTokens.replace(':root[data-theme="dark"]', ":root")} }\n${style}</style>
</head>
<body>
<header><div class="wrap bar">
  <div class="brand">Ask PAIGE</div>
  <nav aria-label="Report sections"><a href="#sequence">Model sequence</a><a href="#controls">Diagnostic controls</a></nav>
</div></header>
<main class="wrap">
  <h1>Response diagnostics</h1>
  <p>Internal synthetic evaluation. Timings and token counts are simulated.</p>
  <dl class="metrics">
    <div><dt>Expected results</dt><dd>${passed} of ${report.rows.length}</dd></div>
    <div><dt>Served models</dt><dd>${modelCount}</dd></div>
    <div><dt>Providers</dt><dd>${providerCount}</dd></div>
  </dl>
  <section id="sequence" aria-labelledby="sequence-title">
    <h2 id="sequence-title">Model sequence</h2>
    <div class="cases">${sequence.map((row, index) => card(row, index, index === 0)).join("")}</div>
  </section>
  <section id="controls" aria-labelledby="controls-title">
    <h2 id="controls-title">Diagnostic controls</h2>
    <p>Each case changes one condition to check where a failure is reported.</p>
    <div class="cases">${controls.map((row, index) => card(row, index + sequence.length)).join("")}</div>
  </section>
</main>
</body>
</html>`;

await mkdir(output, { recursive: true });
await Promise.all([
  writeFile(join(output, "response-diagnostics.html"), html),
  writeFile(join(output, "response-diagnostics.json"), JSON.stringify(report, null, 2) + "\n"),
]);
