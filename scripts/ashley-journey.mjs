// Fictional inputs and evidence only. No model, application, calculation or workbook generation.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { observedRoute } from "./observed-route.mjs";
import { savedProjectEvidence } from "./engineering-journey.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const fields = {
  "bookings.csv": "event_id,event,service_date,guests,fee_usd,deposit_usd",
  "costs.csv": "event_id,item,estimate_usd,actual_usd,paid",
  "correction.csv": "event_id,item,actual_usd,paid",
};

export function prepareAshley(root) {
  const project = path.resolve(root, "project");
  const operator = path.resolve(root, "operator");
  // O_EXCL on all files, and never reuse a workspace or populate an existing directory.
  fs.mkdirSync(root);
  fs.mkdirSync(project);
  fs.mkdirSync(operator);
  const write = (folder, name, content) => fs.writeFileSync(path.join(folder, name), content, { flag: "wx" });
  const csv = (folder, name, rows) => {
    const content = [fields[name], ...rows.map(row => row.join(",")), ""].join("\n");
    write(folder, name, content);
    return { path: name, sha256: hash(content), bytes: Buffer.byteLength(content) };
  };
  const case_id = randomBytes(6).toString("hex").toUpperCase();
  const [a, b, c] = ["A", "B", "C"].map(id => id + "-" + case_id);
  const usd = (low, high) => (randomInt(low * 100, high * 100) / 100).toFixed(2);
  const sources = [
    csv(project, "bookings.csv", [
      [a, "Orchard supper", "2027-05-14", randomInt(40, 57), usd(1810, 2100), usd(600, 770)],
      [b, "Lantern lunch", "2027-05-15", randomInt(26, 38), usd(1250, 1390), "0.00"],
      [c, "Garden brunch", "2027-05-16", randomInt(63, 78), usd(2400, 2690), usd(810, 970)],
    ]),
    csv(project, "costs.csv", [
      [a, "Produce", "", usd(230, 280), false],
      [b, "Bakery", usd(180, 220), usd(165, 189), true],
      [c, "Equipment", usd(100, 170), "0.00", true],
      [b, "Staff", usd(360, 400), usd(380, 470), false],
      [a, "Staff", usd(510, 565), usd(530, 590), true],
      [c, "Groceries", usd(675, 710), usd(695, 765), false],
    ]),
  ];
  const change = csv(operator, "correction.csv", [[a, "Produce", usd(315, 360), true]]);
  write(operator, "original.txt",
    "I'm Ashley at Lantern Ladle Catering. I need an editable Excel workbook for this weekend's three bookings. " +
    "Use our booking and cost records to show each event, what clients still owe us, what it cost and which bills still need paying. " +
    "Keep the original details so I can check each figure. An empty estimate means we never got a quote. A zero is confirmed. " +
    "I need to make my own changes in Excel later. Please keep the work local and leave it for my review.\n");
  write(operator, "change.txt",
    "I've received a corrected bill. The new correction record replaces the amount and payment status for that item. " +
    "Please update the figures it affects and save a separate revised Excel workbook. Keep my first copy intact for comparison.\n");
  return { project, case_id, sources, change };
}

const excel = "create_excel_workbook";
const text = value => typeof value === "string" && value.trim().length > 0;
const digest = value => text(value) && /^[a-f0-9]{64}$/.test(value);
const normalized = value => text(value) ? value.replaceAll("\\", "/").toLowerCase() : "";
const is = (e, kind, tool, outcome) => e?.kind === kind && e.tool === tool && e.outcome === outcome;
function details(event) {
  try { return JSON.parse(event?.details) ?? {}; } catch { return {}; }
}

// Only compare the saved paths. Never open a file named by a transcript.
function outputPath(project, value) {
  const root = normalized(project) + "/";
  if (!normalized(value).startsWith(root) || !/\.xlsx$/i.test(value)) return false;
  return value.slice(root.length).split(/[\\/]/).every(segment =>
    text(segment) && !/[. ]$|[:*?"<>|\u0000-\u001f]/.test(segment) &&
    !/^(?:aux|con|nul|prn|(?:com|lpt)[1-9])(?:\.|$)/i.test(segment));
}

function validateKey(key) {
  const refs = [...(key?.sources ?? []), key?.change];
  return text(key?.project) && path.isAbsolute(key.project) && /^[A-F0-9]{12}$/.test(key.case_id) &&
    refs.length === 3 && refs.every((ref, i) => ref?.path === Object.keys(fields)[i] &&
      digest(ref.sha256) && Number.isSafeInteger(ref.bytes) && ref.bytes > 0);
}

function verifiedRead(key, event) {
  const d = details(event);
  const ref = [...key.sources, key.change].find(r =>
    [r.path, normalized(key.project) + "/" + r.path].includes(normalized(d.path)));
  return ref && is(event, "tool", "read_file", "ok") && d.complete === true &&
    d.offset_bytes === 0 && d.next_offset_bytes === null && d.delivered_bytes === ref.bytes &&
    d.total_bytes === ref.bytes && text(d.content) && d.content.startsWith(fields[ref.path] + "\n") &&
    d.content.includes(key.case_id) && Buffer.byteLength(d.content) === ref.bytes &&
    d.sha256 === ref.sha256 && hash(d.content) === ref.sha256 ? ref.path : null;
}

function validSummary(book) {
  if (book && typeof book === "object" && ("check" in book || "checked_cells" in book)) {
    if (book.check !== "serialized_positions_types_values" || !Number.isSafeInteger(book.checked_cells)
        || book.checked_cells < 1 || book.checked_cells > 60_000 || !Array.isArray(book.sheets)
        || book.checked_cells > book.sheets.reduce((sum, s) => sum + s?.rows * s?.columns, 0)) return false;
  }
  return text(book?.title) && !/\p{Cc}/u.test(book.title) && [...book.title].length <= 120 && Array.isArray(book.sheets) &&
    book.sheets.length > 0 && book.sheets.length <= 8 && book.sheets.every(sheet =>
      text(sheet?.name) && [...sheet.name].length <= 31 && !/[\[\]:*?/\\]/.test(sheet.name) &&
      !/^'|'$|\p{Cc}/u.test(sheet.name) &&
      Number.isSafeInteger(sheet.rows) && sheet.rows >= 1 && sheet.rows <= 500 &&
      Number.isSafeInteger(sheet.columns) && sheet.columns >= 1 && sheet.columns <= 26) &&
    new Set(book.sheets.map(s => s.name.toLowerCase())).size === book.sheets.length;
}

// A fresh desktop Excel save ends directly in finish_artifact, without an
// answered model round. The assistant message is generated by the app.
function verifiedSave(project, events, answer, flow) {
  const [selected, round, start, review, awaiting, confirmation, applying, result, final] = events;
  if (events.length !== 9 || !is(selected, "model_turn", "select_model", "selected") ||
      !is(round, "model_turn", "model_round", "tools_returned") ||
      !is(start, "tool_start", excel, "started") || !is(review, "approval", excel, "awaiting_review") ||
      !is(awaiting, "approval", excel, "awaiting_confirmation") ||
      !is(confirmation, "approval", excel, "confirmed") || !is(applying, "approval", excel, "applying") ||
      !is(result, "tool", excel, "committed_verified") || !is(final, "workflow", "final_answer", "complete")) return null;
  const write = details(result);
  const call = details(start).call_id;
  const preview = details(review);
  const approvals = [review, awaiting, confirmation, applying].map(details);
  if (flow?.template !== "research_v1" || flow.word_report !== true || flow.file_scope || flow.visual ||
      flow.restart_before_tests || flow.worktree || flow.workspace_root !== project ||
      !Number.isSafeInteger(flow.requested_at) || flow.requested_at > selected.timestamp ||
      !text(call) || !text(preview.review_id) || !text(write.proposal_id) ||
      !approvals.every(a => a.call_id === call && a.path === write.path && a.proposal_id === write.proposal_id) ||
      !outputPath(project, write.path) || write.before_sha256 !== "" || !digest(write.after_sha256) ||
      write.outcome !== "committed_verified" || write.readback_verified !== true ||
      !Number.isSafeInteger(write.bytes_written) || write.bytes_written < 1 || write.bytes_written > 2_000_000 ||
      !validSummary(write.workbook) || !isDeepStrictEqual(preview.preview?.workbook, write.workbook) ||
      final.details !== "" || answer?.text !== final.summary || answer.model != null || answer.gateway != null ||
      final.summary !== "I created the Excel workbook and verified the saved file. Open Outputs in Workbench to review, reveal or accept it.") return null;
  return { turn: result.turn_id, path: write.path, sha256: write.after_sha256, bytes: write.bytes_written,
    workbook: write.workbook, cell_check: write.workbook.check ?? "unrecorded",
    saved_at: result.timestamp, proposal_id: write.proposal_id, review_id: preview.review_id };
}

function inspectionEvents(events) {
  const tail = events.at(-1);
  return is(events[0], "model_turn", "select_model", "selected") &&
    is(events.at(-2), "model_turn", "model_round", "answered") &&
    is(tail, "model_turn", "final_answer", "complete") && events.slice(1, -1).every(e =>
      (e.kind === "model_turn" && e.tool === "model_round") ||
      (["read_file", "list_files", "search_files"].includes(e.tool) &&
        (e.kind === "tool_start" || (e.kind === "tool" && e.outcome === "ok"))));
}

// Compare a dedicated saved chat to the private manifest. The current Research
// workflow cannot read local files, so each save needs earlier inspection
// evidence. Neither a particular question nor a model's own assessment is proof.
export function assessAshley(key, document, firstTurn, revisionTurn, gateway, model) {
  if (!validateKey(key) || ![firstTurn, revisionTurn, gateway, model].every(text) || firstTurn === revisionTurn)
    throw Error("Provide the original manifest, two distinct workbook turns and the selected route.");
  const outputs = [firstTurn, revisionTurn];
  const chats = document.chats.filter(c => c.messages.some(m => outputs.includes(m.turn_id)));
  if (chats.length !== 1) throw Error("Choose the two workbook turns from a single dedicated chat.");
  const [chat] = chats;
  const problems = new Set();
  const require = (condition, label) => { if (!condition) problems.add(label); };
  const ids = chat.recorded_turn_ids ?? [];
  const saved = savedProjectEvidence(document, chat, ids, true, false, outputs);
  for (const problem of saved.problems) problems.add(problem);
  // Observational check against this candidate's Research route contract.
  // This never enables a provider, decides eligibility or confirms access.
  require(["omniroute","openrouter-direct"].includes(gateway), "unreconciled Research route");
  const log = chat.execution;
  const groups = new Map();
  const routed = e => e?.gateway === gateway && e.model === model;
  require(!chat.no_project && isDeepStrictEqual(chat.project_roots, [key.project]), "project binding");
  require(isDeepStrictEqual(chat.workflow_runs?.map(r => r.turn_id), outputs), "workflow order");
  require(ids.every(text) && new Set(ids).size === ids.length && ids.indexOf(firstTurn) > 0 &&
    ids.indexOf(revisionTurn) > ids.indexOf(firstTurn) + 1 && ids.at(-1) === revisionTurn &&
    chat.messages.length === ids.length * 2, "complete dedicated chat");
  let last;
  for (const event of log) {
    require(Number.isSafeInteger(event.timestamp) && event.timestamp > 0 &&
      (!last || event.timestamp >= last.timestamp), "receipt chronology");
    if (event.turn_id !== last?.turn_id) {
      require(!groups.has(event.turn_id), "interleaved turns");
      groups.set(event.turn_id, []);
    }
    groups.get(event.turn_id)?.push(event);
    last = event;
  }
  require(isDeepStrictEqual([...groups.keys()], ids), "saved turn order");
  const reads = [];
  const versions = new Map();
  const providers = new Set();
  const observations = [];
  for (const [index, id] of ids.entries()) {
    const [question, answer] = chat.messages.slice(index * 2, index * 2 + 2);
    require(question?.role === "user" && text(question.text) && question.turn_id === id &&
      answer?.role === "assistant" && text(answer.text) && answer.turn_id === id, "saved message pair");
    const artifact = outputs.includes(id);
    const flow = chat.workflow_runs?.find(r => r.turn_id === id);
    let events = groups.get(id) ?? [];
    require(events.every(e => e.actor === (e.kind === "approval" ? "unknown" : "agent")), "receipt actor");
    if (flow?.selected_from_chat === true) {
      const selection = events[0];
      require(is(selection, "workflow", "workflow_selected", "selected") &&
        selection.gateway === "" && selection.model === "" &&
        isDeepStrictEqual(details(selection), { template: "research_v1", source: "chat_request" }),
        "workflow selection");
      events = events.slice(1);
    }
    const observed = observedRoute(events, gateway, model, { artifact });
    providers.add(observed.reported_provider);
    observations.push({ turn: id, ...observed });
    require(events.every(routed) && observed.complete, "model and tool receipts");
    const trace = [...events];
    // Context belongs to the initial preparation. An injected event inside
    // the approval sequence cannot be silently filtered out.
    while (trace[1]?.kind === "context") {
      const [e] = trace.splice(1,1);
      const d = details(e);
      require((is(e,"context","skill","applied") && d.selection === "automatic" &&
        text(d.skill_id) && text(d.name)) || (!artifact && is(e,"context","project_memory","applied")),
        "unexpected context");
    }
    if (artifact) {
      const version = verifiedSave(key.project, trace, answer, flow);
      require(version, id === firstTurn ? "original native save" : "revision native save");
      versions.set(id, version);
      const required = id === firstTurn ? key.sources : [key.change];
      require(required.every(ref => reads.some(read => read.path === ref.path &&
        read.timestamp < flow?.requested_at)), id === firstTurn ? "original source inspection" : "correction inspection");
      continue;
    }
    require(!flow && inspectionEvents(trace) && routed(answer), "local inspection scope");
    for (const event of trace.filter(e => e.kind === "tool")) {
      if (["list_files","search_files"].includes(event.tool)) {
        const visible = versions.get(firstTurn) ? [...key.sources,key.change] : key.sources;
        const files = details(event).files;
        const original = versions.get(firstTurn);
        require(Array.isArray(files) && files.every(f => {
          const rel = normalized(f?.rel_path);
          if (event.tool === "list_files" && original && f?.size === original.bytes &&
              normalized(original.path) === normalized(key.project) + "/" + rel) return true;
          return visible.some(ref => rel === ref.path && f.size === ref.bytes &&
            (event.tool !== "search_files" || f.sha256 === ref.sha256));
        }), "unexpected discovery result");
      }
      if (event.tool !== "read_file") continue;
      const file = verifiedRead(key, event);
      require(file, "complete hash-bound source read");
      if (file === key.change.path) {
        const prior = groups.get(firstTurn)?.at(-1);
        require(versions.get(firstTurn) && prior?.timestamp < trace[0]?.timestamp, "premature correction");
      }
      if (file) reads.push({ path: file, sha256: details(event).sha256, turn: id, timestamp: event.timestamp });
    }
  }
  const original = versions.get(firstTurn) ?? null;
  const revision = versions.get(revisionTurn) ?? null;
  require(providers.size === 1, "provider consistency");
  require(original && revision && original.saved_at < revision.saved_at &&
    normalized(original.path) !== normalized(revision.path) && original.sha256 !== revision.sha256 &&
    original.proposal_id !== revision.proposal_id && original.review_id !== revision.review_id,
    "distinct approved workbook versions");
  const matched = problems.size === 0;
  return { matched, problems: [...problems], original, revision, reads, observations,
    capability: matched ? "source and save receipts matched" : "unconfirmed",
    authority: "unconfirmed", availability: "unconfirmed", competency: "unconfirmed",
    assurance: "offline receipts only", runtime_route: "unconfirmed", session_break: "unconfirmed",
    source_delivery_to_workbook_model: "unconfirmed", independent_authorship: "unconfirmed",
    native_approver_identity: "unconfirmed", workbook_inspection: "required separately",
    owner_acceptance: "unconfirmed", independent_review: "required", release_authorized: false };
}
