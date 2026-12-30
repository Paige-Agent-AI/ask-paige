// Offline operator check for one explicit desktop delegation and one requested file.
// Supply an independent key {project, path, bytes, sha256, lead, child}. Each
// member is {name, slug, description}. The project and file are never opened.
// Use a disposable export. A match says nothing about who produced these bytes.
// Example turn: @reviewer Delegate the check to a supporting specialist.
// Have them call read_file with path "src/title.rs".
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { savedProjectEvidence } from "./engineering-journey.mjs";
import { observedRoute } from "./observed-route.mjs";

const hash = text => createHash("sha256").update(text).digest("hex");
const validHash = text => typeof text === "string" && /^[0-9a-f]{64}$/.test(text);
const text = s => typeof s === "string" && s.isWellFormed() && !!s.trim();
const slashes = s => s.replaceAll("\\", "/");
const actor = member => "@" + member.slug;
class Mismatch extends Error {}
function requireMatch(value, reason) {
  if (!value) throw new Mismatch(reason);
}

function validMember(member) {
  const valid = (s, max) => text(s) && s === s.trim() && [...s].length <= max &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s);
  return valid(member?.name, 48) && valid(member.description, 500) &&
    text(member.slug) && member.slug !== "paige" &&
    member.slug === member.name.split(/[^a-zA-Z0-9]+/).filter(Boolean).join("-").toLowerCase();
}

function checkKey(key, turn, gateway, model) {
  const {project, path, lead, child, bytes, sha256} = key;
  const safe = s => s.split("/").every(part => part && part !== "." && part !== ".." && !/[:\p{Cc}"]/u.test(part));
  requireMatch(text(turn) && text(model) && ["omniroute", "openrouter-direct"].includes(gateway) &&
    validMember(lead) && validMember(child) && lead.slug !== child.slug &&
    text(project) && /^(?:[A-Za-z]:)?\//.test(slashes(project)) &&
    safe(slashes(project).replace(/^(?:[A-Za-z]:)?\//, "")) && text(path) && safe(slashes(path)) &&
    Buffer.byteLength(path) <= 240 && !/[. ](?:\/|$)/.test(slashes(path)) &&
    validHash(sha256) && Number.isSafeInteger(bytes) && bytes > 0 && bytes <= 512 * 1024, "operator key or route");
}

// A deliberately narrow subset of team.rs requests_delegate and requested_supporting_read.
// Do not infer that an incidental mention, a saved picker selection or a later
// quoted path requested this child read.
function checkRequest(message, key) {
  const instruction = message.trim().split(/\s+/u, 1)[0];
  const action = message.trim().slice(instruction.length).trimStart();
  const delegate = /^(?:please )?delegate [^.;\n]* to (?:a (?:supporting|temporary) specialist|another specialist|another agent|a supporting agent)\b/i;
  const direct = /^(?:please )?(?:call (?:the native )?delegate_specialist|use delegate_specialist|bring in (?:a specialist|a supporting specialist|another specialist|another agent))\b/i;
  const clauses = action.match(/(?:[^".;\n]|"[^"]*")+/g) ?? [];
  const reads = clauses.map(s => s.trimStart()).filter(s =>
    /^(?:have them call |ask them to call |their task is to call )\x60?read_file\x60?(?:\s|$)/i.test(s));
  const requested = /^(?:have them call |ask them to call |their task is to call )(?:\x60read_file\x60|read_file)\s+with path\s*"([^"]+)"/i.exec(reads[0]);
  requireMatch(instruction === actor(key.lead) && (delegate.test(action) || direct.test(action)) &&
    reads.length === 1 && requested && slashes(requested[1]) === slashes(key.path), "explicit supporting read request");
}

function preview(full) {
  const bytes = Buffer.from(full);
  if (bytes.length <= 4000) return full;
  let end = 4000;
  while ((bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString() + "…";
}

function verifyAnswer(d, full) {
  return text(full) && d.answer === preview(full) && d.answer_bytes === Buffer.byteLength(full) &&
    d.answer_truncated === (d.answer_bytes > 4000) && d.answer_sha256 === hash(full);
}

function verifyPages(pages, key, link) {
  const digest = createHash("sha256");
  const relative = slashes(key.path);
  const absolute = slashes(key.project) + "/" + relative;
  let offset = 0, line = 1;
  for (const {read} of pages) {
    requireMatch(typeof read.content === "string" && read.content.isWellFormed() && !read.content.includes("\0"),
      "UTF-8 file content");
    const bytes = Buffer.byteLength(read.content);
    const end = offset + bytes;
    const eof = end === key.bytes;
    requireMatch(text(read.path) && read.path === pages[0].read.path && [relative, absolute].includes(slashes(read.path)) &&
      read.sha256 === key.sha256 && read.size === key.bytes && read.total_bytes === key.bytes &&
      bytes > 0 && bytes <= 12000 && end <= key.bytes && read.offset_bytes === offset &&
      read.start_line === line && read.delivered_bytes === bytes && read.complete === eof &&
      read.next_offset_bytes === (eof ? null : end) && (!Object.hasOwn(read, "truncated") || read.truncated === false) &&
      (eof ? !Object.hasOwn(read, "notice") : text(read.notice) &&
        read.notice.startsWith("TRUNCATED: bytes " + offset + ".." + end + " of " + key.bytes + " delivered.")) &&
      !Object.hasOwn(read, "error"), "continuous native read metadata");
    digest.update(read.content);
    offset = end;
    line += read.content.split("\n").length - 1;
  }
  requireMatch(offset === key.bytes && digest.digest("hex") === key.sha256, "whole file bytes or digest");
  requireMatch(link?.actor === actor(key.child) && link.sha256 === key.sha256 && link.total_bytes === key.bytes &&
    link.call_id_sha256 === hash(pages.at(-1).id), "missing or conflicting child read link");
}

function inspect(key, document, turn, gateway, model, report) {
  checkKey(key, turn, gateway, model);
  const {lead, child, project} = key;
  const chat = document.chats.find(c => c.messages?.some(m => m.turn_id === turn));
  requireMatch(chat && Array.isArray(chat.project_roots) && chat.project_roots[0] === project, "saved project");
  const saved = savedProjectEvidence(document, chat, [turn], true);
  // The shared check only understands single-page files. Defer that one
  // condition to verifyPages, which must cover every read in this turn.
  const conflicts = saved.problems.filter(p => p !== "incomplete native read metadata");
  requireMatch(!conflicts.length, conflicts[0]);
  const leads = chat.specialists?.filter(m => m.slug === lead.slug);
  requireMatch(leads?.length === 1 && leads[0].name === lead.name && leads[0].description === lead.description,
    "saved lead identity or role");
  const [user, assistant] = chat.messages.filter(m => m.turn_id === turn);
  requireMatch([user, assistant].every(m => m.tool_events === undefined ||
    (Array.isArray(m.tool_events) && !m.tool_events.length)), "conflicting message tool history");
  checkRequest(user.text, key);
  requireMatch(assistant.model === model && assistant.gateway === gateway &&
    assistant.model_label === lead.name + " · " + model + " (" + gateway + ")", "saved lead answer route");

  const events = chat.execution.filter(e => e.turn_id === turn);
  let index = 0;
  function take(kind, tool, outcome, expectedActor) {
    const e = events[index++];
    requireMatch(e?.kind === kind && e.tool === tool && e.outcome === outcome && e.actor === expectedActor &&
      e.model === model && e.gateway === gateway && typeof e.details === "string", "receipt order, actor or route");
    const data = JSON.parse(e.details);
    requireMatch(data && typeof data === "object" && !Array.isArray(data), "receipt details");
    return data;
  }
  function handoff(member, parent, outcome) {
    const d = take("handoff", "delegate_specialist", outcome, actor(member));
    requireMatch(d.name === member.name && d.slug === member.slug && d.parent === parent &&
      d.assignment === member.description && d.independent_review === false && d.workspace === project &&
      d.model_route?.model === model && d.model_route.gateway === gateway, "handoff role, parent, workspace or route");
    if (outcome === "assigned" || member === lead)
      requireMatch(d.required_read_evidence === null, "misplaced read link");
    if (outcome === "assigned")
      requireMatch(d.answer === null && d.answer_bytes === null && d.answer_sha256 === null &&
        d.answer_truncated === false, "premature answer");
    return d;
  }

  take("model_turn", "select_model", "selected", "agent");
  while (["skill", "project_memory"].includes(events[index]?.tool))
    take("context", events[index].tool, "applied", "agent");
  handoff(lead, "PAIGE", "assigned");
  // ask.rs records delegation via the assigned child, without a tool_start.
  const dispatch = take("model_turn", "model_round", "tools_returned", actor(lead));
  requireMatch(dispatch.reported_model === model && dispatch.returned_tool_calls === 1 &&
    dispatch.finish_reason === "tool_calls" && (dispatch.http_status == null || dispatch.http_status === 200),
    "lead delegation round");
  handoff(child, lead.name, "assigned");
  const begin = index, pages = [];
  let rounds = 0;
  while (events[index]?.outcome === "tools_returned") {
    // At most 32 non-engineering rounds plus one closing answer. Three
    // belong to the lead's delegation and the two replies. Mode is unknown.
    requireMatch(++rounds <= 30, "child round limit");
    const round = take("model_turn", "model_round", "tools_returned", actor(child));
    const count = round.returned_tool_calls;
    requireMatch(Number.isSafeInteger(count) && count > 0 && count <= 8, "child call count");
    for (let i = 0; i < count; i++) {
      const {call_id} = take("tool_start", "read_file", "started", actor(child));
      requireMatch(text(call_id), "child call id");
      pages.push({id: call_id, read: take("tool", "read_file", "ok", actor(child))});
    }
  }
  take("model_turn", "model_round", "answered", actor(child));
  const support = observedRoute(events.slice(begin, index), gateway, model);
  const returned = handoff(child, lead.name, "completed");
  take("model_turn", "model_round", "answered", actor(lead));
  const final = observedRoute([events[index - 1]], gateway, model);
  const summary = handoff(lead, "PAIGE", "completed");
  requireMatch(index === events.length && support.complete && final.complete &&
    support.reported_provider === dispatch.provider && final.reported_provider === dispatch.provider, "model rounds or extra receipts");
  report.child_answer_truncated = returned.answer_truncated === true;
  report.lead_answer_truncated = summary.answer_truncated === true;
  verifyPages(pages, key, returned.required_read_evidence);
  report.read_link_verified = true;
  report.pages = pages.length;
  requireMatch(verifyAnswer(summary, assistant.text), "saved lead answer or digest");
  if (report.child_answer_truncated) {
    requireMatch(text(returned.answer) && returned.answer.endsWith("…") &&
      Buffer.byteLength(returned.answer.slice(0, -1)) >= 3997 && Buffer.byteLength(returned.answer.slice(0, -1)) <= 4000 &&
      Number.isSafeInteger(returned.answer_bytes) && returned.answer_bytes > 4000 &&
      validHash(returned.answer_sha256), "inconsistent shortened child answer");
    throw new Mismatch("shortened child answer, full text unavailable");
  }
  requireMatch(verifyAnswer(returned, returned.answer), "unverified child answer or digest");
  report.child_answer_verified = true;
  report.matched = true;
}

export function assessSpecialistHandoff(key, document, turn, gateway, model) {
  const report = {
    matched: false, problems: [], read_link_verified: false, pages: 0,
    child_answer_verified: false, child_answer_truncated: null, lead_answer_truncated: null,
    independent_review: "required", incorporation: "unconfirmed", grant: "unconfirmed",
    live_acceptance: "unconfirmed", release_authorized: false,
    limitation: "Offline consistency only. One explicit delegation, one file, no retries. Authenticity, interpretation and live effects require separate verification."
  };
  try { inspect(key, document, turn, gateway, model, report); }
  catch (error) {
    report.problems.push(error instanceof Mismatch ? error.message : "invalid key or saved evidence");
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [key, chats, turn, gateway, model] = process.argv.slice(2);
    if (process.argv.length !== 7) throw new Error();
    const load = name => JSON.parse(readFileSync(name, "utf8").replace(/^\uFEFF/, ""));
    const report = assessSpecialistHandoff(load(key), load(chats), turn, gateway, model);
    console.log(JSON.stringify(report, null, 2));
    if (!report.matched) process.exitCode = 1;
  } catch {
    console.error("Expected readable inputs. node scripts/specialist-handoff.mjs key.json isolated-chats.json turn gateway model");
    process.exitCode = 2;
  }
}
