/**
 * Deterministic shared-adapter compatibility harness (Ask ↔ Cloud).
 *
 * Joins Ask's authoritative `verifyConversationAdapter` (website/inference/
 * store.mjs) to the REAL Cloud conversation adapter (paige-cloud
 * owner-view/aws-accounts/ask-conversation-store.mjs) by executing its SQL
 * functions against a real PostgreSQL engine.
 *
 * Modes:
 *   local   (default) scratch PostgreSQL 16 cluster in the session temp dir
 *           (trust auth, port 5433), Cloud migrations 022/061/062/063/064
 *           applied forward in order; executor shells to psql with safely
 *           quoted named parameters (no new dependencies).
 *   staging (--staging) Cloud's Data API executor against isolated staging
 *           (requires CLOUD_RESOURCE_ARN / CLOUD_SECRET_ARN / CLOUD_DATABASE
 *           and Cloud's verified AWS authority; Ask does not run this mode).
 *
 * Run: node scripts/cloud-adapter-compat-report.mjs [--staging]
 * Env: CLOUD_REPO (default: isolated integration worktree), ASK_PGPORT=5433.
 *
 * Prints a JSON report: Cloud revision, verifier result (null = contract
 * satisfied), and targeted probes of the event-ordering invariants. This is a
 * REPORT, not a product test: at Cloud cd34da1 the verifier is expected to fail
 * closed on the missing recovery functions; the report is the deterministic
 * repro Cloud implements against (ANT-169 coordination).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyConversationAdapter } from "../website/inference/store.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cloudRepo = process.env.CLOUD_REPO ?? "C:\\Users\\tonig\\.codex\\worktrees\\ask-hosted-integration\\canonical-paige-cloud";
const staging = process.argv.includes("--staging");
const port = Number(process.env.ASK_PGPORT ?? 5433);
const dataDir = path.join(process.env.TEMP ?? "/tmp", "opencode", "ask-compat-pg");
const bin = (name) => name; // psql/initdb/pg_ctl/createdb/dropdb on PATH

function run(cmd, args, { input } = {}) {
  const result = spawnSync(cmd, args, { encoding: "utf8", input });
  if (result.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}
const psql = (sql, db = "ask_compat") => run(bin("psql"), ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-d", db, "-At", "-v", "ON_ERROR_STOP=1", "-c", sql]).trim();

function ensureCluster() {
  if (!existsSync(dataDir)) {
    mkdirSync(dataDir, { recursive: true });
    console.error("[compat] initdb");
    run(bin("initdb"), ["-D", dataDir, "-A", "trust", "-U", "postgres", "--no-locale", "-E", "UTF8"]);
  }
  const status = spawnSync(bin("pg_ctl"), ["-D", dataDir, "status"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (status.status !== 0) {
    console.error("[compat] pg_ctl start");
    // Clear any stale lock from a killed run before starting (ignore failure).
    spawnSync(bin("pg_ctl"), ["-D", dataDir, "-m", "immediate", "-w", "stop"], { stdio: "ignore", timeout: 15_000 });
    // stdio MUST be ignored: the detached postgres grandchild inherits pipe
    // handles on Windows and would keep spawnSync waiting for EOF forever.
    const started = spawnSync(bin("pg_ctl"), ["-D", dataDir, "-o", `-p ${port}`, "-l", path.join(path.dirname(dataDir), "ask-compat-pg.log"), "-w", "start"],
      { stdio: "ignore", timeout: 60_000 });
    if (started.status !== 0) throw new Error(`pg_ctl start failed (${started.status})`);
  }
  for (let i = 0; i < 40; i++) {
    const ready = spawnSync(bin("psql"), ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-d", "postgres", "-At", "-c", "select 1"],
      { encoding: "utf8", timeout: 5000 });
    if (ready.status === 0) break;
    if (i === 39) throw new Error("scratch postgres did not become ready");
  }
  console.error("[compat] dropdb/createdb");
  run(bin("dropdb"), ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "--if-exists", "ask_compat"]);
  run(bin("createdb"), ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "ask_compat"]);
  console.error("[compat] role");
  psql("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='paige_cloud_account_runtime') THEN CREATE ROLE paige_cloud_account_runtime NOLOGIN; END IF; END $$;");
  for (const migration of ["022-ask-conversation-store.sql", "061-ask-conversation-wire.sql", "062-ask-conversation-streaming.sql",
    "063-ask-conversation-pending-recovery.sql", "064-ask-conversation-generation.sql", "065-ask-conversation-recovery.sql",
    "066-ask-conversation-cancellation.sql"]) {
    const file = path.join(cloudRepo, "owner-view", "sql", "cloud-accounts", migration);
    if (!existsSync(file)) { console.error(`[compat] migration ${migration} not present at this Cloud revision (forward-only)`); continue; }
    console.error(`[compat] migration ${migration}`);
    run(bin("psql"), ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-d", "ask_compat", "-v", "ON_ERROR_STOP=1", "-f", file]);
  }
  console.error("[compat] cluster ready");
}

const literal = (value) => {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return `'${text.replace(/'/g, "''")}'`;
};
function localExecutor(sql, params = {}) {
  const filled = sql.replace(/(?<!:):([a-zA-Z_][a-zA-Z0-9_]*)/g, (whole, name) => {
    if (!(name in params)) throw new Error(`missing SQL parameter :${name}`);
    return literal(params[name]);
  });
  const out = psql(filled);
  return Promise.resolve(out === "" ? null : out); // SQL NULL arrives as an empty row, as in the Data API
}

const cloudStoreModule = await import(pathToFileURL(path.join(cloudRepo, "owner-view", "aws-accounts", "ask-conversation-store.mjs")).href);
console.error("[compat] cloud store imported");
let execute;
if (staging) {
  const aws = await import(pathToFileURL(path.join(cloudRepo, "owner-view", "aws-accounts", "ask-conversation-store-aws.mjs")).href);
  execute = aws.createDataApiExecutor({ resourceArn: process.env.CLOUD_RESOURCE_ARN, secretArn: process.env.CLOUD_SECRET_ARN, database: process.env.CLOUD_DATABASE });
} else {
  ensureCluster();
  execute = localExecutor;
}
const store = cloudStoreModule.createAskConversationStore({ execute });
console.error("[compat] store composed; running verifier");

const revision = spawnSync("git", ["-C", cloudRepo, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
const verifier = await verifyConversationAdapter(store);
console.error("[compat] verifier done");

// Targeted probes of the ordering/recovery invariants against the real SQL.
const actor = "11111111-2222-4333-8444-555555555555";
const probes = {};
{
  const chat = "92345678-1234-4234-8234-123456789abc";
  const key = crypto.randomUUID();
  const turnId = crypto.randomUUID();
  await store.claimOperation({ idempotencyKey: key, actor, chatId: chat });
  await store.acceptTurn({ turnId, idempotencyKey: key, chatId: chat, actor, user: "probe", state: "generating" });
  await store.claimGeneration({ turnId, actor });
  const data = { role: "assistant", turn_id: turnId, thread_id: chat, interactive_intent_id: turnId };
  const first = await store.appendEvent({ name: "FINAL", data, chatId: chat, turnId });
  const second = await store.appendEvent({ name: "WITHHELD", data, chatId: chat, turnId });
  probes.atomicTerminal = { first: Boolean(first), secondRefused: second === false };
  const lateDelta = await store.appendEvent({ name: "ask-delta", data: { turn_id: turnId, chat_id: chat, seq: 1, text: "late" }, chatId: chat, turnId });
  probes.closedStream = lateDelta === false;
  const events = await store.readEvents({ actor, chatId: chat, turnId, after: 0 });
  probes.terminalLast = Array.isArray(events) && events.length > 0 && ["FINAL", "REFUSED", "WITHHELD", "INTERRUPTED", "LIMIT_REACHED"].includes(events.at(-1).name);
}
{
  const chat = "a2345678-1234-4234-8234-123456789abc";
  const key = crypto.randomUUID();
  const turnId = crypto.randomUUID();
  await store.claimOperation({ idempotencyKey: key, actor, chatId: chat });
  await store.acceptTurn({ turnId, idempotencyKey: key, chatId: chat, actor, user: "probe recovery", state: "generating" });
  await store.claimGeneration({ turnId, actor });
  await store.recordTurn({ turnId, idempotencyKey: key, chatId: chat, actor, user: "probe recovery", assistant: "saved reply", served: "openrouter/free", usage: null, rowId: crypto.randomUUID() });
  const events = await store.readEvents({ actor, chatId: chat, turnId, after: 0 });
  const finals = (events ?? []).filter((e) => e.name === "FINAL").length;
  const again = await store.readEvents({ actor, chatId: chat, turnId, after: 0 });
  probes.readPathRecovery = { finalOnRead: finals === 1, idempotent: (again ?? []).filter((e) => e.name === "FINAL").length === 1 };
}
probes.recoveryFunctions = ["generationState", "beginAttempt", "renewLease"].map((fn) => ({ fn, present: typeof store[fn] === "function" }));
if (typeof store.requestCancel !== "function") {
  probes.cancellation = { present: false };
} else {
  const chat = "c2345678-1234-4234-8234-123456789abc";
  const key = crypto.randomUUID();
  const turnId = crypto.randomUUID();
  await store.claimOperation({ idempotencyKey: key, actor, chatId: chat });
  await store.acceptTurn({ turnId, idempotencyKey: key, chatId: chat, actor, user: "cancel probe", state: "generating" });
  await store.claimGeneration({ turnId, actor });
  const accepted = await store.requestCancel({ turnId, actor });
  const delta = await store.appendEvent({ name: "ask-delta", data: { turn_id: turnId, chat_id: chat, seq: 1, text: "late" }, chatId: chat, turnId });
  const saved = await store.recordTurn({ turnId, idempotencyKey: key, chatId: chat, actor, user: "cancel probe", assistant: "must not save", served: "openrouter/free", usage: null, rowId: crypto.randomUUID() });
  const final = await store.appendEvent({ name: "FINAL", data: { role: "assistant", turn_id: turnId, thread_id: chat, interactive_intent_id: turnId }, chatId: chat, turnId });
  const interrupted = await store.appendEvent({ name: "INTERRUPTED", data: { role: "assistant", turn_id: turnId, thread_id: chat, interactive_intent_id: turnId }, chatId: chat, turnId });
  const chat2 = "d2345678-1234-4234-8234-123456789abc";
  const key2 = crypto.randomUUID();
  const turn2 = crypto.randomUUID();
  await store.claimOperation({ idempotencyKey: key2, actor, chatId: chat2 });
  await store.acceptTurn({ turnId: turn2, idempotencyKey: key2, chatId: chat2, actor, user: "finish first", state: "generating" });
  await store.claimGeneration({ turnId: turn2, actor });
  await store.recordTurn({ turnId: turn2, idempotencyKey: key2, chatId: chat2, actor, user: "finish first", assistant: "completed", served: "openrouter/free", usage: null, rowId: crypto.randomUUID() });
  const tooLate = await store.requestCancel({ turnId: turn2, actor });
  probes.cancellation = { present: true, acceptedWhileGenerating: accepted === true, deltaRefusedAfterCancel: delta === false,
    saveRefusedAfterCancel: saved === false, finalRefusedAfterCancel: final === false, interruptedAccepted: Boolean(interrupted),
    tooLateAfterCompletion: tooLate === false };
}

console.log(JSON.stringify({ mode: staging ? "staging" : "local-postgresql", cloudRevision: revision, verifier, probes }, null, 2));
