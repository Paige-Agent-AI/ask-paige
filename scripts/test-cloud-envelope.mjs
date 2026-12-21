#!/usr/bin/env node
// ANT-168/169/176 hosted transport verification for Ask PAIGE web.
//
// The web host adapter (src/adapter/web.ts) speaks the recovered PAIGE
// Cloud receiver contract on the same origin:
//   - POST /api/ask/v1/commands  { command, args } + Idempotency-Key
//   - GET  /api/ask/v1/events    SSE (singleton EventSource demux)
// The receiver admits exactly: ask_status/ask_receipts/chat_list (no args),
// chat_select {id?}, ask_send {chatId,message}, ask_resume {chatId},
// ask_cancel {turnId} — unknown arg fields are rejected before dispatch.
// Auth is the HttpOnly __Host-paige_cloud_session cookie (credentials:
// "include"); no Supabase apikey/Bearer headers and no absolute cloud URL.
// This script verifies (1) the args mapping for fixtures taken from the
// real call shapes in src/hooks/useAsk.ts, and (2) the shipped bundle
// carries the same-origin contract with no legacy Supabase remnants.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass: !!pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `   [${String(detail).slice(0, 180)}]` : ""}`);
};

// --- fixtures from the real frontend call shapes (useAsk.ts) ---
const sendArgs = {
  request: {
    message: "hi", mode: "plan",
    attachments: [{ path: "src/App.tsx" }],
    context_refs: [], chat_id: "chat-1", persist_chat: true,
    model_choice: "auto", workflow: undefined, skill_id: undefined,
    specialist_handle: undefined,
  },
};
const sendFlatArgs = { chatId: null, message: "hello again" };
const resumeArgs = { chatId: "chat-1", workspaceRoot: "C:\\repo", useOpenrouterFree: true, afterRestart: false };
const cancelArgs = { turnId: "turn-1" };
const selectArgs = { id: "chat-1" };

// Mirror of toHostedArgs in src/adapter/web.ts (same algorithm).
function toHostedArgs(cmd, args) {
  const obj = args && typeof args === "object" ? args : {};
  if (cmd === "ask_send") {
    const req = obj.request && typeof obj.request === "object" ? obj.request : obj;
    const out = {};
    if ("message" in req) out.message = req.message;
    if ("chatId" in req) out.chatId = req.chatId;
    else if ("chat_id" in req) out.chatId = req.chat_id;
    return out;
  }
  if (cmd === "ask_resume") {
    const out = {};
    if ("chatId" in obj) out.chatId = obj.chatId;
    else if ("chat_id" in obj) out.chatId = obj.chat_id;
    return out;
  }
  if (cmd === "ask_cancel") {
    const out = {};
    if ("turnId" in obj) out.turnId = obj.turnId;
    else if ("turn_id" in obj) out.turnId = obj.turn_id;
    return out;
  }
  if (cmd === "chat_select") {
    const out = {};
    if ("id" in obj) out.id = obj.id;
    return out;
  }
  return {};
}

const send = toHostedArgs("ask_send", sendArgs);
check("ask_send unwraps nested request envelope", !("request" in send) && send.message === "hi" && send.chatId === "chat-1", JSON.stringify(send));
check("ask_send admits only chatId+message (receiver field set)", Object.keys(send).sort().join(",") === "chatId,message", JSON.stringify(Object.keys(send)));
check("ask_send drops snake_case and unadmitted desktop fields", !("chat_id" in send) && !("attachments" in send) && !("model_choice" in send) && !("persist_chat" in send) && !("context_refs" in send));

const sendFlat = toHostedArgs("ask_send", sendFlatArgs);
check("ask_send flat args keep null chatId (new chat)", sendFlat.chatId === null && sendFlat.message === "hello again", JSON.stringify(sendFlat));

const resume = toHostedArgs("ask_resume", resumeArgs);
check("ask_resume admits only chatId", Object.keys(resume).join(",") === "chatId" && resume.chatId === "chat-1", JSON.stringify(resume));

const cancel = toHostedArgs("ask_cancel", cancelArgs);
check("ask_cancel keeps camelCase turnId", cancel.turnId === "turn-1" && !("turn_id" in cancel), JSON.stringify(cancel));

const selected = toHostedArgs("chat_select", selectArgs);
check("chat_select keeps id", selected.id === "chat-1", JSON.stringify(selected));
check("chat_select without args sends {}", Object.keys(toHostedArgs("chat_select", undefined)).length === 0);

for (const cmd of ["chat_list", "ask_status", "ask_receipts"]) {
  check(`${cmd} sends no args`, Object.keys(toHostedArgs(cmd, undefined)).length === 0);
}

// --- shipped bundle contains the hosted contract, no legacy remnants ---
const distAssets = path.join(root, "dist", "assets");
let bundle = "";
try {
  for (const f of readdirSync(distAssets)) if (f.endsWith(".js") || f.endsWith(".mjs")) bundle += readFileSync(path.join(distAssets, f), "utf8");
} catch { bundle = ""; }
check("built bundle present", bundle.length > 0, `${bundle.length} bytes`);
if (bundle) {
  for (const needle of ["/api/ask/v1/commands", "/api/ask/v1/events", "Idempotency-Key", "EventSource"]) {
    check(`bundle carries ${needle}`, bundle.includes(needle));
  }
  for (const legacy of ["/functions/v1", "VITE_PAIGE_CLOUD_URL", "paige.cloud.token"]) {
    check(`bundle has no legacy remnant ${legacy}`, !bundle.includes(legacy));
  }
}

// Adapter source carries none of the legacy Supabase transport. (Bundle-wide
// greps for "supabase.co"/"chat_id"/"turn_id" are invalid: provider screens
// and receipt payload types legitimately contain those strings elsewhere.)
const webSource = readFileSync(path.join(root, "src", "adapter", "web.ts"), "utf8");
for (const legacy of ["/functions/v1", "supabase.co", "VITE_PAIGE_CLOUD_URL", "VITE_SUPABASE_ANON_KEY", "paige.cloud.token", "normalizeCloudPayload", "cloudBase"]) {
  check(`adapter source has no legacy remnant ${legacy}`, !webSource.includes(legacy));
}
check("adapter source uses same-origin command route", webSource.includes('"/api/ask/v1/commands"'));
check("adapter source uses same-origin events route", webSource.includes('"/api/ask/v1/events"'));

const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} hosted transport checks passed`);
process.exit(failed === 0 ? 0 : 1);
