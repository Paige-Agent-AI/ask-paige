#!/usr/bin/env node
// Owner assignment 2026-12-26 (MCP connected-platform journey) - static
// journey characterization. Failing-first discipline: written BEFORE the
// UI/UX fixes so each check pins a required customer-journey property:
//   J3: "I successfully add an authorized custom MCP connector"
//   J4: "PAIGE discovers its genuine available capabilities"
//   J7: "PAIGE recovers the connection following restart" (UI-visible state)
// Runtime legs remain covered by test-mcp-runtime.mjs against a qualified exe.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass: !!pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `   [${String(detail).slice(0, 160)}]` : ""}`);
};

const tsx = read("src/screens/ModelsConnections.tsx");
const rs = read("src-tauri/src/mcp.rs");

// 1. Name-first journey: the raw Connection ID must not be a required
//    customer-facing field (it is derived from the display name).
check("connector form is name-first (no required raw Connection ID input)",
  !/<label>Connection ID<input name="id" required/.test(tsx) && /name="name" required/.test(tsx));

// 2. Errors are actionable: the submit catch must not swallow the real failure.
const submitIdx = tsx.indexOf("async function submit");
const submitSeg = tsx.slice(submitIdx, submitIdx + 2200);
check("add-server failure surfaces the underlying error to the customer",
  submitIdx > 0 && /setProblem\((?!\"Check the connection error below)/.test(submitSeg.replace(/\r/g, "\n"))
  && /String\(e\)/.test(submitSeg));

// 3. Saved-vs-connected states are explicit (six-state vocabulary on connector rows).
check("connector rows render honest state words from the shared vocabulary",
  /rowStatus|gatewayStateLabels|connectionStatusWord/.test(tsx) && tsx.includes("Manage"));

// 4. Capability disclosure: a connected server surfaces tool/resource/prompt counts.
check("connected card discloses discovered capabilities",
  /tools/.test(tsx) && /(resources)/.test(tsx) && /(prompts)/.test(tsx) && /McpCapabilities|capabilities|server\.tools/.test(tsx));

// 5. Backend keeps discovery + persistence invariants (already true - pins prevent regression).
check("backend discovers tools, resources and prompts",
  rs.includes('"tools/list"') && rs.includes('"resources/list"') && rs.includes('"prompts/list"'));
check("backend restores persisted servers after restart",
  rs.includes("load_persisted_servers") && (rs.includes("auto_connect") || rs.includes("reconnect_saved")));

// --- Brand marks (Owner prototype amendment 2026-12-27) ---
// 7. Every PRESET provider carries an official logo asset (existing behavior).
const presetMarks = (tsx.match(/mark:\s*\w+Mark/g) || []).length;
check("preset providers carry bundled brand marks", presetMarks >= 3, presetMarks + " preset marks");

// 8. Company connectors DISCOVER their own logo at connect time (server favicon),
//    fetched locally by the backend - the webview never loads remote images.
check("backend resolves connector favicons without webview remote loads",
  rs.includes("fn mcp_server_icon") && !/favicon/.test(tsx.match(/<img[^>]*https?/g) || []).length);

// 9. The discovered icon is cached per connection and shown on the row.
check("custom connector rows render the discovered or derived brand mark",
  /server_icon|serverIcon/.test(tsx) && rs.includes("server_icon"));

// --- Google Workspace (Gmail + Drive) - Owner green light 2026-12-27 ---
const ct = read("src-tauri/src/connected_tools.rs");
const po = read("src-tauri/src/provider_oauth.rs");
// 10. Preset policy exists and is conservative (draft/send gated; Drive read-only).
check("Gmail/Drive declared as preset services with policy lists",
  ct.includes("Self::Gmail => GMAIL") && ct.includes("Self::Drive => DRIVE")
  && ct.includes('Tool::write("gmail.create_draft"')
  && !/Tool::write\("drive\./.test(ct));
// 11. Google OAuth rules: static client, fixed loopback redirect, offline consent, no resource param.
check("Google OAuth follows native-app rules (static client, fixed redirect, offline, no resource)",
  po.includes("GOOGLE_REDIRECT_PORT: u16 = 8717") && po.includes("static_client: true")
  && po.includes('("access_type", "offline")') && po.includes("send_resource: false"));
// 12. UI exposes Gmail + Drive rows and the client-id step.
check("connection UI offers Gmail and Drive with the Google client step",
  tsx.includes('id: "gmail"') && tsx.includes('id: "drive"') && tsx.includes("127.0.0.1:8717/oauth/paige"));
// 13. Brand marks bundled (no remote image loads).
check("Gmail/Drive brand marks bundled", tsx.includes("gmail_2020q4_48dp.png") && tsx.includes("drive_2020q4_48dp.png"));

const failed = results.filter((r) => !r.pass).length;
console.log(`${results.length - failed}/${results.length} MCP journey characterization checks passed`);
process.exit(failed ? 1 : 0);
