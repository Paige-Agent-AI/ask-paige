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
const catalogue = JSON.parse(readFileSync(new URL("../src/skills.json", import.meta.url), "utf8"));

// github_skills.rs binds an installed skill to owner/repo plus its
// case-sensitive manifest path. No lookup or proof of installation here.
function consistentOrigin({skill_id,source,name}) {
  if (!/^github-[a-f0-9]{24}$/.test(skill_id) || !text(source) || name.length>64 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return false;
  const parts=/^https:\/\/github\.com\/([A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100})\/blob\/[a-fA-F0-9]{40}\/([^?#]+)$/.exec(source);
  if (!parts || parts[1].endsWith(".") || /%2f|%5c/i.test(parts[2])) return false;
  const manifest=decodeURIComponent(parts[2]);
  const segments=manifest.split("/");
  const allowed=part=>/^[\x20-\x7e]{1,120}$/.test(part) && !/[\\:<>|"?*~]|[. ]$/.test(part) &&
    ![".git",".paige-install.json"].includes(part.toLowerCase()) &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|com\d|lpt\d)$/i.test(part.split(".")[0].trimEnd());
  return manifest.length<=220 && segments.at(-1)==="SKILL.md" && segments.every(allowed) &&
    skill_id==="github-"+hash(parts[1].toLowerCase()+"/"+manifest).slice(0,24);
}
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
  // Mirror the lexical broker exclusions. The offline tool cannot establish
  // canonicalization, reparse-point checks or a live grant.
  const reserved = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
  const allowedPart = part => !reserved.test(part) && !(part.includes("~") && /\d/.test(part));
  requireMatch(text(turn) && text(model) && ["omniroute", "openrouter-direct"].includes(gateway) &&
    validMember(lead) && validMember(child) && lead.slug !== child.slug &&
    text(project) && /^(?:[A-Za-z]:)?\//.test(slashes(project)) &&
    safe(slashes(project).replace(/^(?:[A-Za-z]:)?\//, "")) && text(path) && safe(slashes(path)) &&
    Buffer.byteLength(path) <= 240 && !/[. ](?:\/|$)/.test(slashes(path)) && slashes(path).split("/").every(allowedPart) &&
    validHash(sha256) && Number.isSafeInteger(bytes) && bytes > 0 && bytes <= 512 * 1024, "operator key or route");
}

// A deliberately narrow subset of team.rs requests_delegate and requested_supporting_read.
// Do not infer that an incidental mention, a saved picker selection or a later
// quoted path requested this child read.
function checkRequest(message, key) {
  // team.rs mentioned_slugs ignores trailing ASCII punctuation except - and _.
  const handles = message.split(/\p{White_Space}+/u).filter(word => word.startsWith("@"))
    .map(word => word.slice(1).replace(/[\x21-\x2c\x2e-\x2f\x3a-\x40\x5b-\x5e\x60\x7b-\x7e]+$/, ""))
    .filter(slug => /^[A-Za-z0-9_-]+$/.test(slug));
  requireMatch(handles.length && handles.every(slug => slug.toLowerCase() === key.lead.slug),
    "ambiguous specialist request");
  const instruction = message.trim().split(/\s+/u, 1)[0];
  const action = message.trim().slice(instruction.length).trimStart();
  const delegate = /^(?:please )?delegate [^.;\n]* to (?:a (?:supporting|temporary) specialist|another specialist|another agent|a supporting agent)\b/i;
  const direct = /^(?:please )?(?:call (?:the native )?delegate_specialist|use delegate_specialist|bring in (?:a specialist|a supporting specialist|another specialist|another agent))\b/i;
  const clauses = action.match(/(?:[^".;\n]|"[^"]*")+/g) ?? [];
  const reads = clauses.map(s => s.trimStart()).filter(s =>
    /^(?:have them call |ask them to call |their task is to call )\x60?read_file\x60?(?:\s|$)/i.test(s));
  const requested = /^(?:have them call |ask them to call |their task is to call )(?:\x60read_file\x60|read_file)\s+with path\s*"([^"]+)"/i.exec(reads[0]);
  requireMatch(instruction.toLowerCase() === actor(key.lead) && (delegate.test(action) || direct.test(action)) &&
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
  // savedProjectEvidence has already verified every chain, its identity,
  // byte and line positions, content hash and EOF. Require exactly one.
  requireMatch(pages.length && pages.every(({read}, i) => read.complete === (i === pages.length - 1)),
    "expected one complete child read");
  const first = pages[0].read;
  requireMatch(slashes(first.path) === slashes(key.path) && first.sha256 === key.sha256 &&
    first.total_bytes === key.bytes, "requested file identity");
  // Native page limits and the exact continuation notice are checked centrally.
  requireMatch(link?.actor === actor(key.child) && link.sha256 === key.sha256 && link.total_bytes === key.bytes &&
    link.call_id_sha256 === hash(pages.at(-1).id), "missing or conflicting child read link");
}

function inspect(key, document, turn, gateway, model, report) {
  checkKey(key, turn, gateway, model);
  const {lead, child, project} = key;
  const chat = document.chats.find(c => c.messages?.some(m => m.turn_id === turn));
  requireMatch(chat && Array.isArray(chat.project_roots) && chat.project_roots[0] === project, "saved project");
  const saved = savedProjectEvidence(document, chat, [turn], true);
  requireMatch(saved.matched, saved.problems[0]);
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
    if (tool === "model_round") requireMatch(data.http_status === 200, "model response status");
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

  const selection = take("model_turn", "select_model", "selected", "agent");
  requireMatch(selection.manual_pin_honored === true &&
    selection.rationale === "Manual override honored: " + model + " on " + gateway + ".", "explicit model selection");
  // These are observations, never new permission or proof of content.
  const skills = new Set();
  let memory = false, design = false;
  while (["skill", "project_memory"].includes(events[index]?.tool)) {
    const tool = events[index].tool;
    const context = take("context", tool, "applied", "agent");
    if (tool === "skill") {
      const builtin = catalogue.find(s=>s.id === context.skill_id);
      requireMatch(!memory && text(context.skill_id) && !skills.has(context.skill_id) && text(context.name) &&
        (context.selection === "manual" ? !skills.size :
          context.selection === "automatic" && !design && builtin?.design === true) &&
        (builtin ? context.source === (builtin.source ?? null) && context.name === builtin.name &&
          context.standard === (builtin.design ? "ANT-147" : null) :
          consistentOrigin(context) && context.standard === null), "skill context");
      design ||= builtin?.design === true;
      skills.add(context.skill_id);
    } else {
      const sources = context.source_chats;
      requireMatch(!memory && Array.isArray(sources) && sources.length >= 1 && sources.length <= 3 &&
        sources.every(s=>text(s?.chat_id) && s.chat_id !== chat.id && text(s.turn_id) &&
          s.turn_id !== turn && typeof s.title === "string") &&
        new Set(sources.map(s=>s.chat_id)).size === sources.length &&
        new Set(sources.map(s=>s.turn_id)).size === sources.length, "project memory context");
      memory = true;
    }
  }
  handoff(lead, "PAIGE", "assigned");
  // ask.rs records delegation via the assigned child, without a tool_start.
  const dispatch = take("model_turn", "model_round", "tools_returned", actor(lead));
  requireMatch(dispatch.reported_model === model && dispatch.returned_tool_calls === 1 &&
    dispatch.finish_reason === "tool_calls",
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
