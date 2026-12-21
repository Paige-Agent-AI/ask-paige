import assert from "node:assert/strict";
import { memoryFixture } from "./fixture-reviewed-memory.mjs";
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
let receive;
const server = createServer((request, response) => void receive(request, response).catch((error) => {
  response.writeHead(500);
  response.end(error.message);
}));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
process.env.ASK_OWNER_ORIGIN = origin;
const { createCommercialAuth } = await import("../website/owner-auth/commercial.mjs");
const dist = process.env.ASK_TEST_DIST || "dist";
const evidence = process.env.ASK_TEST_EVIDENCE;
if (evidence) await mkdir(evidence, { recursive: true });

const applicant = "owner@example.test";
const alternate = "other@example.test";
const issuer = "https://fixtures.example.test";
const client = "test-client";
const subjects = { [applicant]: "fixture-owner-a", [alternate]: "fixture-owner-b" };
const token = (identity) => "fixture." + Buffer.from(JSON.stringify({
  iss: issuer, client_id: client, token_use: "access", sub: subjects[identity],
})).toString("base64url") + ".test";
const time = "2026-12-19T18:00:00.000Z";
const ids = "123456789ab".split("").map(n => n.repeat(8) + "-aaaa-4bbb-8ccc-" + n.repeat(12));
const [threadA, threadB, intent, userRow, assistantRow, foreignThread, acceptedUser, acceptedReply, nextIntent, nextUser, nextReply] = ids;
const scopeHeader = "X-Paige-Conversation-Scope";
const scope = "a".repeat(64);

function audioFixture() {
  // PCM tone fixture. Chromium decodes the container from the actual bytes.
  const n = 24000 * 3;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(24000, 24);
  wav.writeUInt32LE(48000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin(i * Math.PI * 880 / 24000) * 800), 44 + i * 2);
  return wav;
}

const wave = audioFixture();
const browser = await chromium.launch({
  channel: process.env.ASK_TEST_CHROME || "chrome", headless: true,
  args: ["--disable-background-networking", "--disable-component-update"],
});

async function exercise(width, baseline = false) {
  const context = await browser.newContext({ viewport: { width, height: 820 }, hasTouch: width <= 870, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const calls = [];
  const secondReads = [];
  const seenCommands = [];
  const claims = new Set();
  const turns = [];
  let voiceStatus = 200;
  const longRows = Array.from({ length: 13 }, (_, index) => ({
    id: "abcdefab-aaaa-4bbb-8ccc-" + String(index + 1).padStart(12, "0"), seq: index + 1, role: "user",
    content: "Planning note " + (index + 1) + ". Keep the objective narrow and make the success measure easy to verify.",
  }));
  const oldRows = [
    ...longRows,
    { id: userRow, role: "user", content: "Which plan should we start with?", seq: 14 },
    { id: assistantRow, role: "assistant", content: "**Start with a small, measurable pilot.**", seq: 15 },
  ];
  const liveRows = () => [
    ...oldRows,
    ...turns.filter(turn => turn.finalized).flatMap((turn, i) => [
      { id: turn.user, role: "user", content: turn.text, seq: 16 + i * 2 },
      { id: turn.reply, role: "assistant", content: "A fixture reply from the saved turn.", seq: 17 + i * 2,
        interactive_intent_id: turn.intent, interactive_terminal_state: "FINAL" },
    ]),
  ];
  const memoryPorts = new Map(Object.values(subjects).map(subject => [subject, memoryFixture()]));
  let deferAction = null;
  let loseAckAfterApply = null;
  let dropMemoryResponse = null;
  let commitLater;
  const delayedAttempts = [];
  const memoryRequests = [];
  const applicantMemory = memoryPorts.get(subjects[applicant]);
  let granted = true, revokeAfterApply = false, appliedChanges = 0;
  applicantMemory.isCurrent = () => granted;
  const originalApply = input => {
    appliedChanges++;
    const result = fixtureApply(input);
    if (revokeAfterApply) { granted = false; revokeAfterApply = false; }
    return result;
  };
  const fixtureApply = applicantMemory.apply;
  applicantMemory.apply = input => {
    if (input.action === loseAckAfterApply) {
      loseAckAfterApply = null;
      originalApply(input);
      throw new Error("Fixture acknowledgement lost after commit");
    }
    if (input.action !== deferAction) return originalApply(input);
    deferAction = null;
    delayedAttempts.push(input);
    commitLater = () => originalApply(input);
    throw new Error("Fixture acknowledgement lost before delayed commit");
  };
  let memoryAvailable = false;
  const auth = createCommercialAuth({
    openMemory({ issuer: actualIssuer, subject }) {
      if (!memoryAvailable) throw new Error("Fixture service unavailable");
      return actualIssuer === issuer ? memoryPorts.get(subject) : null;
    },
    client, issuer, provision: async () => {}, deprovision: async () => {},
    provider: {
      signIn: async (email, password) => email in subjects && password === "Local fixture only" ?
        { AuthenticationResult: { AccessToken: token(email), RefreshToken: "fixture-refresh" } } : {},
      user: async (value) => {
        const email = Object.keys(subjects).find((person) => token(person) === value);
        if (!email) throw Object.assign(new Error("fixture denied"), { name: "NotAuthorizedException" });
        return { email, sub: subjects[email], email_verified: "true" };
      },
      revoke: async () => {},
    },
    voice: { subject: subjects[applicant], reserve({ requestId }) {
      if (claims.has(requestId)) return "duplicate";
      claims.add(requestId);
      return `accepted:${Date.now() + 60_000}`;
    }, async synthesize({ text }) {
      calls.push(text);
      if (voiceStatus !== 200) throw Object.assign(new Error("fixture voice unavailable"), { status: voiceStatus });
      return new Response(wave);
    } },
  });

  await page.addInitScript(() => {
    const NativeAudio = window.Audio;
    window.fixtureAudio = [];
    window.Audio = class extends NativeAudio {
      constructor() { super(); window.fixtureAudio.push(this); }
      play() {
        if (window.fixtureBlockPlay) {
          window.fixtureBlockPlay = false;
          return Promise.reject(new DOMException("Playback requires a gesture", "NotAllowedError"));
        }
        return super.play();
      }
    };
    window.fixtureMicStarts = 0;
    window.SpeechRecognition = class {
      start() { window.fixtureMicStarts++; window.fixtureMic = this; }
      abort() {}
    };
  });

  await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  receive = async (request, response) => {
    const url = new URL(request.url, origin);
    const parts = [];
    for await (const part of request) parts.push(part);
    const payload = Buffer.concat(parts).toString();
    const path = url.pathname;
    const fulfill = ({ status = 200, body, json, headers = {}, contentType }) => {
      const type = contentType ?? (json === undefined ? undefined : "application/json");
      response.writeHead(status, { ...headers, ...(type ? { "content-type": type } : {}) });
      response.end(body ?? (json === undefined ? "" : JSON.stringify(json)));
    };
    if (path.startsWith("/api/ask-owner/auth/") || path === "/app" || /^\/app\/(?:[a-z0-9]+\/)?$/.test(path)) {
      const headers = request.headers;
      const memoryInput = path.endsWith("/auth/memory") && payload ? JSON.parse(payload) : null;
      if (memoryInput) memoryRequests.push(memoryInput);
      if (path.endsWith("/auth/voice")) assert.equal(headers["x-ask-voice-payload-sha256"], createHash("sha256").update(payload).digest("hex"));
      const cookies = (headers.cookie || "").split(";").map(value => value.trim()).filter(Boolean);
      const result = await auth({
        rawPath: path, rawQueryString: url.search.slice(1), headers, cookies,
        requestContext: { http: { method: request.method } }, body: payload,
      });
      if (memoryInput && memoryInput.action === dropMemoryResponse && result.statusCode === 200) {
        dropMemoryResponse = null;
        return fulfill({ status: 504, body: "Fixture proxy dropped a completed response" });
      }
      if (result.cookies) {
        response.setHeader("Set-Cookie", result.cookies);
      }
      const body = result.isBase64Encoded ? Buffer.from(result.body, "base64") : result.body;
      return fulfill({ status: result.statusCode, headers: result.headers, body });
    }
    if (path === "/api/ask/v1/commands") {
      const { command, args } = JSON.parse(payload);
      seenCommands.push(command);
      const second = (request.headers.cookie ?? "").includes(token(alternate));
      const json = (body, status = 200) => fulfill({ status, json: body, headers: { [scopeHeader]: second ? "b".repeat(64) : scope } });
      if (command === "chat_list") return json(second ? [
        { id: foreignThread, title: "Second fixture account", updated_at: time, is_archived: false, message_count: 0 },
      ] : [
        { id: threadA, title: "Pilot planning", updated_at: time, is_archived: false, message_count: liveRows().length },
        { id: threadB, title: "Project notes", updated_at: time, is_archived: false, message_count: 2 },
      ]);
      if (command === "chat_select") {
        const id = args.id ?? args.chatId;
        if (second) {
          secondReads.push(id);
          return id === foreignThread ? json([]) : json({ error: "fixture_denied" }, 404);
        }
        return id === threadA ? json(liveRows()) : json(oldRows.slice(-2).map((row, index) => ({ ...row, seq: index + 1 })));
      }
      if (command === "ask_status") return json({
        gateways: [{ gateway: "paige_cloud", label: "Model fixture", reachable: true, authenticated: true }],
        catalog: [{ id: "openrouter/free", gateway: "paige_cloud" }],
      });
      if (command === "ask_receipts") return json([]);
      if (command === "ask_send" && turns.length < 2) {
        const turn = turns.length ? { intent: nextIntent, user: nextUser, reply: nextReply } :
          { intent, user: acceptedUser, reply: acceptedReply };
        turns.push({ ...turn, text: args.message, finalized: false });
        return json({ chat_id: threadA, turn_id: turn.intent }, 202);
      }
      if (command === "ask_cancel") return json({ cancelled: true });
      return json({ error: "fixture_unsupported" }, 400);
    }
    if (path === "/api/ask/v1/events" && turns.length) {
      const turn = turns.at(-1);
      await new Promise((done) => setTimeout(done, 500));
      turn.finalized = true;
      const row = { role: "assistant", turn_id: turn.reply, thread_id: threadA, interactive_intent_id: turn.intent };
      return fulfill({ contentType: "text/event-stream", body: "id: " + turn.reply +
        "\nevent: FINAL\ndata: " + JSON.stringify(row) + "\n\n" });
    }
    const buildDir = baseline ? process.env.ASK_TEST_BASELINE_DIST : dist;
    const accountDir = baseline ? "website/pages" : "website/dist";
    const staticPaths = {
      "/account.html": [join(accountDir, "account.html"), "text/html"],
      "/account.js": [join(accountDir, "account.js"), "text/javascript"],
      "/account.css": [join(accountDir, "account.css"), "text/css"],
      "/app/assets/index.css": [join(buildDir, "assets/index.css"), "text/css"],
      "/app/assets/index.mjs": [join(buildDir, "assets/index.mjs"), "text/javascript"],
      "/app/paige-command-mark.svg": [join(buildDir, "paige-command-mark.svg"), "image/svg+xml"],
      "/app/favicon.png": [join(buildDir, "favicon.png"), "image/png"],
    };
    const file = staticPaths[path];
    if (file) return fulfill({ body: await readFile(file[0]), contentType: file[1] });
    return fulfill({ status: 404 });
  };

  const button = (name) => page.getByRole("button", { name, exact: true });
  const heading = (name) => page.getByRole("heading", { name, exact: true });
  async function screenshot(name) {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
      "no horizontal page overflow on " + name);
    if (evidence) await page.screenshot({ path: join(evidence, width + "-" + name + ".png"), animations: "disabled" });
  }

  await page.goto(origin + "/app/");
  assert.equal(new URL(page.url()).pathname, "/account.html");
  if (!baseline) await screenshot("sign-in");
  await button("Create account").first().click();
  await heading("Create your account").waitFor();
  await page.locator("#tab-in").click();
  await page.getByLabel("Email").fill(applicant);
  await page.getByLabel("Password").fill("Local fixture only");
  await page.locator("#submit").click();
  await heading("Pilot planning").waitFor();
  if (baseline) {
    await screenshot("before");
    assert.equal(await button("Go back").count(), 0);
    await context.close();
    return;
  }
  const personal = new URL(page.url()).pathname;
  assert.match(personal, /^\/app\/[a-z0-9]{18}\/$/);
  assert.equal(await button("Go back").isDisabled(), true);
  assert.equal(await button("Go forward").isDisabled(), true);
  if (width <= 720) await button("Show conversations").click();
  await button("Settings").click();
  if (width <= 870) {
    await page.getByRole("combobox", { name: "Section" }).selectOption("general");
    await heading("General").waitFor();
    await button("Go back").click();
    await heading("Appearance").waitFor();
    await page.getByRole("combobox", { name: "Section" }).selectOption("voice");
  } else {
    await button("Voice").click();
  }
  await heading("Voice").waitFor();
  await screenshot("voice-settings");
  if (width === 320) {
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    await page.keyboard.press("Tab");
    await button("Go back").focus();
    assert.equal(await button("Go back").evaluate((element) => getComputedStyle(element).outlineStyle), "solid");
    await screenshot("voice-settings-forced-colors");
    await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
  }
  if (width > 720) {
    await button("Switch theme").click();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    await screenshot("voice-settings-dark");
    await button("Switch theme").click();
  }
  await button("Automatically speak new replies").click();
  const speed = page.getByRole("slider", { name: "Playback speed" });
  await speed.fill("1.2");
  await button("Play Alijah sample").click();
  await button("Pause sample").waitFor();
  assert.equal(await page.evaluate(() => window.fixtureAudio.at(-1).playbackRate), 1.2);
  await button("Pause sample").click();
  await button("Resume sample").click();
  await button("Pause sample").waitFor();
  await button("Stop sample").click();
  assert.deepEqual(calls, ["Hello, I’m PAIGE. This is how I’ll sound when we talk."]);
  voiceStatus = 503;
  await button("Play Alijah sample").click();
  await button("Pause sample").waitFor();
  await button("Stop sample").click();
  assert.equal(calls.length, 1, "sample replay starts from already played audio even when the provider is down");
  voiceStatus = 200;
  await page.goBack({ waitUntil: "commit" });
  await heading("Appearance").waitFor();
  await button("Go forward").press("Enter");
  await heading("Voice").waitFor();
  await page.goBack({ waitUntil: "commit" });
  await page.goBack({ waitUntil: "commit" });
  await heading("Pilot planning").waitFor();
  assert.equal(new URL(page.url()).pathname, personal);
  const composer = page.getByRole("textbox", { name: "Message Ask PAIGE" });
  await composer.fill("Draft text survives navigation.");
  const selectSettingsSection = async (id, label) => {
    if (width <= 870) await page.getByRole("combobox", { name: "Section" }).selectOption(id);
    else await button(label).click();
  };
  if (width <= 720) await button("Show conversations").click();
  await button("Settings").click();
  await selectSettingsSection("personal", "Personalization");
  await page.getByLabel("Reply style").selectOption({ label: "Step by step" });
  await screenshot("reply-style");
  await button("Add to chat draft").press("Enter");
  await heading("Pilot planning").waitFor();
  assert.equal(await composer.inputValue(), "Draft text survives navigation.\n\nExplain your answers step by step, with an example when it helps.");
  assert.equal(turns.length, 0, "choosing a style does not send the draft");
  await composer.fill("Draft text survives navigation.");
  if (width <= 720) await button("Show conversations").click();
  await button("Settings").click();
  await selectSettingsSection("trust", "Privacy & Security");
  await button("Review memory").click();
  await heading("Memory").waitFor();
  await page.getByText("Cross-chat memory is unavailable in this workspace.").waitFor();
  await screenshot("memory-availability");
  memoryAvailable = true;
  await button("Check availability").click();
  await button("Add a memory").click();
  if (width === 390) {
    await page.getByLabel("What should PAIGE remember?").fill("An unsaved draft for a visibility check.");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.getByText("Your unsaved edit was cleared when the workspace rechecked access.").waitFor();
    assert.equal(await page.getByLabel("What should PAIGE remember?").count(), 0);
    await button("Add a memory").click();
  }
  await page.getByLabel("Remember as").selectOption("decision");
  await screenshot("memory-decision-form");
  await page.getByPlaceholder("What did you decide, and why?").fill("Start pilot updates with the decision.");
  await page.getByLabel("Use within").selectOption("pilot");
  await button("Save memory").click();
  const saved = page.locator(".memory-item");
  await saved.getByText("Start pilot updates with the decision.").waitFor();
  await saved.locator("summary").press("Enter");
  await saved.getByText("You explicitly saved this memory.").waitFor();
  await saved.getByText("Decision · Pilot project · Ask PAIGE").waitFor();
  assert.ok(await saved.locator("time").getAttribute("datetime"));
  if (width <= 870) {
    for (const element of await saved.locator("summary, button").all()) {
      const rect = await element.boundingBox();
      assert.ok(rect && rect.height >= 44 && rect.width >= 44, "Memory touch target is at least 44 by 44");
    }
  }
  await screenshot("memory-source");
  if (width === 1280) {
    await button("Switch theme").click();
    await screenshot("memory-source-dark");
    await button("Switch theme").click();
  }
  if (width === 1280) {
    // New, isolated browser storage. Sign in again to distinguish a server
    // read from browser persistence; a separate customer must see no result.
    for (const identity of [applicant, alternate]) {
      const separate = await browser.newContext();
      try {
        await separate.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const other = await separate.newPage();
        other.setDefaultTimeout(5500);
        await other.goto(origin + "/app/");
        await other.getByLabel("Email").fill(identity);
        await other.getByLabel("Password").fill("Local fixture only");
        await other.locator("#submit").click();
        await other.waitForURL(url => /^\/app\/[a-z0-9]+\/$/.test(url.pathname));
        const dest = other.url().split("#")[0] + "#workspace/settings/memory";
        await other.goto(dest);
        await other.getByRole("button", { name: "Add a memory" }).waitFor();
        await other.reload();
        await other.getByRole("button", { name: "Add a memory" }).waitFor();
        if (identity === applicant) await other.locator(".memory-item").getByText("Start pilot updates with the decision.").waitFor();
        else assert.equal(await other.locator(".memory-item").count(), 0);
      } finally { await separate.close(); }
    }
  }
  await saved.getByRole("button", { name: "Correct" }).click();
  await page.getByLabel("What should PAIGE remember?").fill("Start pilot updates with one question.");
  const beforeCorrection = memoryRequests.length;
  const writesBeforeCorrection = appliedChanges;
  loseAckAfterApply = "correct";
  await button("Save memory").click();
  await saved.getByText("Start pilot updates with one question.").waitFor();
  function verifiedOriginalCheck(before, action) {
    const [mutation, check, extra] = memoryRequests.slice(before);
    assert.equal(mutation.action, action);
    assert.deepEqual(check, { version: 1, action: "reconcile", operation: action, scope: mutation.scope,
      intent: mutation.intent, id: mutation.id, updatedAt: mutation.updatedAt, observeOnly: true });
    assert.equal(extra, undefined);
  }
  verifiedOriginalCheck(beforeCorrection, "correct");
  assert.equal(appliedChanges, writesBeforeCorrection + 1);
  assert.equal(await saved.getByText("Start pilot updates with the decision.").count(), 0);
  await saved.getByRole("button", { name: "Forget" }).click();
  await button("Cancel").click();
  await saved.getByText("Start pilot updates with one question.").waitFor();
  await saved.getByRole("button", { name: "Forget" }).click();
  const beforeForget = memoryRequests.length;
  const writesBeforeForget = appliedChanges;
  dropMemoryResponse = "forget";
  await button("Confirm forget").click();
  await page.getByText("Removed from saved memories.").waitFor();
  verifiedOriginalCheck(beforeForget, "forget");
  assert.equal(appliedChanges, writesBeforeForget + 1);
  assert.equal(await saved.count(), 0);
  if (width === 390) {
    const pendingTab = await context.newPage();
    pendingTab.setDefaultTimeout(5500);
    const url = origin + personal + "#workspace/settings/memory";
    const press = name => pendingTab.getByRole("button", { name, exact: true }).click();
    try {
      await pendingTab.goto(url);
      await press("Add a memory");
      await pendingTab.getByLabel("What should PAIGE remember?").fill("A change rejected before saving.");
      const countBeforeDenial = appliedChanges;
      granted = false;
      await press("Save memory");
      await pendingTab.getByText("This change did not take effect. Check availability to edit again.").waitFor();
      assert.equal(appliedChanges, countBeforeDenial);
      if (evidence) await pendingTab.screenshot({ path: join(evidence, "390-memory-rejected.png") });
      granted = true;
      await press("Check availability");
      await press("Add a memory");
      await pendingTab.getByLabel("What should PAIGE remember?").fill("A change applied before access expired.");
      revokeAfterApply = true;
      await press("Save memory");
      await press("Check last change");
      await pendingTab.getByText("Saved memories are unavailable for this session.").waitFor();
      assert.equal(await pendingTab.locator(".memory-item").count(), 0);
      assert.equal(appliedChanges, countBeforeDenial + 1);
      granted = true;
      await pendingTab.reload();
      await pendingTab.getByText("Your last change was confirmed.").waitFor();
      assert.equal(await pendingTab.locator(".memory-item").count(), 1);
      assert.equal(appliedChanges, countBeforeDenial + 1);
      await press("Forget");
      await press("Confirm forget");
      await pendingTab.getByText("Removed from saved memories.").waitFor();
      await press("Add a memory");
      await pendingTab.getByLabel("What should PAIGE remember?").fill("Begin pilot notes with a decision.");
      await pendingTab.getByLabel("Use within").selectOption("pilot");
      deferAction = "save";
      await press("Save memory");
      await press("Check last change");
      await pendingTab.getByText("Your last change is still unconfirmed.", { exact: false }).waitFor();
      assert.equal(await pendingTab.getByRole("button", { name: "Add a memory" }).count(), 0);
      const reference = await pendingTab.evaluate(() => {
        const key = Object.keys(localStorage).find(k => k.startsWith("ask.memory.pending.v1."));
        return JSON.parse(localStorage.getItem(key));
      });
      assert.equal(reference.scope, "pilot");
      assert.equal(reference.content, undefined);
      await press("Back to chat");
      await pendingTab.goto(url);
      await pendingTab.reload();
      await press("Check last change");
      assert.equal(await pendingTab.getByRole("button", { name: "Add a memory" }).count(), 0);
      await pendingTab.screenshot(evidence ? { path: join(evidence, "390-memory-pending.png") } : {});
      assert.equal(delayedAttempts.length, 1);
      commitLater();
      await press("Check last change");
      await pendingTab.getByText("Your last change was confirmed.").waitFor();
      assert.equal(await pendingTab.locator(".memory-item").count(), 1);
      await press("Correct");
      await pendingTab.getByLabel("What should PAIGE remember?").fill("Begin with a revised decision.");
      deferAction = "correct";
      await press("Save memory");
      await pendingTab.reload();
      await pendingTab.getByText("Your last change is still unconfirmed.", { exact: false }).waitFor();
      assert.equal(await pendingTab.getByRole("button", { name: "Correct" }).count(), 0);
      commitLater();
      await press("Check last change");
      await pendingTab.getByText("Begin with a revised decision.", { exact: true }).waitFor();
      assert.equal(await pendingTab.locator(".memory-item").count(), 1);
      assert.deepEqual(delayedAttempts.map(c => c.action), ["save","correct"]);
      await press("Forget"); await press("Confirm forget");
      await pendingTab.getByText("Removed from saved memories.").waitFor();
    } finally { await pendingTab.close(); }
  }
  assert.equal(turns.length, 0, "memory actions do not generate conversation turns");
  assert.ok(new URL(page.url()).hash.endsWith("/settings/memory"));
  await page.goBack({waitUntil: "commit"});
  await heading("Privacy and data").waitFor();
  await page.goForward({waitUntil: "commit"});
  await button("Back to chat").click();
  await heading("Pilot planning").waitFor();
  assert.equal(await composer.inputValue(), "Draft text survives navigation.");
  const preferenceInChat = "Remember this for my reports. Lead with the decision.";
  await composer.fill(preferenceInChat);
  assert.equal(await button("Manage saved memories").count(), 0);
  assert.equal(await button("Save preference").count(), 0);
  await screenshot("chat-memory-request");
  if (width <= 720) await button("Show conversations").click();
  await button("Settings").click();
  await selectSettingsSection("memory", "Memory");
  await button("Add a memory").waitFor();
  assert.equal(await page.locator(".memory-item").count(), 0);
  await button("Back to chat").click();
  assert.equal(await composer.inputValue(), preferenceInChat);
  assert.equal(turns.length, 0);
  await composer.fill("Draft text survives navigation.");
  const transcript = page.locator("#ask-transcript");
  await transcript.hover();
  await transcript.evaluate((element) => {
    window.fixtureScrollSettled = false;
    element.addEventListener("scrollend", () => { window.fixtureScrollSettled = true; }, { once: true });
  });
  await page.mouse.wheel(0, -700);
  await page.waitForFunction(() => {
    const area = document.querySelector("#ask-transcript");
    return window.fixtureScrollSettled && area.scrollHeight - area.clientHeight - area.scrollTop > 300;
  });
  const trace = () => page.evaluate(() => ({
    pane: document.querySelector("#ask-transcript")?.dataset.workspaceScroll,
    position: document.querySelector("#ask-transcript")?.scrollTop,
    state: history.state?.askWorkspaceNavigation?.position,
    saved: Object.keys(sessionStorage).filter(key => key.startsWith("ask.workspace.history.v1."))
      .map(key => JSON.parse(sessionStorage.getItem(key)).scroll),
  }));
  if (width <= 720) await button("Show conversations").click();
  const departed = await trace();
  assert.ok(departed.position > 0, "fixture transcript is scrollable");
  await page.getByRole("button", { name: /Project notes/ }).click();
  await heading("Project notes").waitFor();
  const beforeBack = await trace();
  // Capture at navigation time, when focusing the sidebar may finish a running browser scroll.
  const expectedScroll = beforeBack.saved.find((saved) => saved[departed.state]?.[departed.pane])?.[departed.state]?.[departed.pane];
  assert.ok(expectedScroll > 0 && Math.abs(expectedScroll - departed.position) < 180,
    "the departing history entry records the manually scrolled position");
  await button("Go back").click();
  await heading("Pilot planning").waitFor();
  try {
    await page.waitForFunction((offset) => Math.abs(document.querySelector("#ask-transcript").scrollTop - offset) < 2, expectedScroll);
  } catch (error) {
    const actual = await transcript.evaluate((element) => ({ top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight }));
    throw new Error("Conversation scroll expected " + expectedScroll + ", observed " + JSON.stringify({ actual, beforeBack, afterBack: await trace() }), { cause: error });
  }
  assert.equal(await composer.inputValue(), "Draft text survives navigation.");
  if (width <= 720) await button("Show conversations").click();
  await button("New conversation").click();
  await heading("New conversation").waitFor();
  await button("Go back").click();
  await heading("Pilot planning").waitFor();
  assert.equal(await composer.inputValue(), "Draft text survives navigation.");
  await button("Read aloud").click();
  await button("Pause reading").waitFor();
  await screenshot("read-aloud");
  await button("Stop reading").click();
  assert.equal(calls.at(-1), "Start with a small, measurable pilot.");
  const beforeReplay = calls.length;
  await button("Read aloud").click();
  await button("Pause reading").waitFor();
  await button("Stop reading").click();
  assert.equal(calls.length, beforeReplay, "the same reply replays without another synthesis");
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  voiceStatus = 503;
  await button("Read aloud").click();
  await page.getByText("Alijah PAIGE isn’t available for playback right now.", { exact: false }).waitFor();
  assert.equal(calls.length, beforeReplay + 1, "session restoration clears the played audio");
  voiceStatus = 200;

  if (width <= 720) await button("Show conversations").click();
  await button("Projects").click();
  await page.getByText("Cloud project connections are unavailable in this workspace.").waitFor();
  if (width <= 720) await button("Show sidebar").click();
  await button("Connections").click();
  await heading("Connections").first().waitFor();
  if (width <= 720) await button("Show sidebar").click();
  await button("Library").click();
  await heading("Library").first().waitFor();
  await button("Open Workbench Versions").click();
  await page.getByRole("tabpanel", { name: "Versions" }).waitFor();
  await page.getByLabel("Draft version files").setInputFiles([
    { name: "brief.txt", mimeType: "text/plain", buffer: Buffer.from("Summary A") },
    { name: "brief-v2.txt", mimeType: "text/plain", buffer: Buffer.from("Summary B") },
  ]);
  await page.getByText("Summary B", { exact: true }).waitFor();
  await page.getByLabel("Preview version").selectOption({ label: "Version 1 · brief.txt" });
  await page.getByText("Summary A", { exact: true }).waitFor();
  await button("Go back").click();
  await page.getByText("Summary B", { exact: true }).waitFor();
  await screenshot("document-history");
  await button("Go forward").click();
  await page.getByText("Summary A", { exact: true }).waitFor();
  await button("Workbench").click();
  await composer.waitFor();
  assert.equal(await composer.inputValue(), "Draft text survives navigation.");

  await button("Open voice conversation").click();
  const dialog = page.getByRole("dialog", { name: "Voice conversation" });
  await dialog.waitFor();
  assert.equal(await page.evaluate(() => window.fixtureMicStarts), 0);
  await screenshot("voice-conversation");
  await dialog.getByRole("button", { name: "Enable microphone" }).click();
  await dialog.getByText("Listening…", { exact: true }).waitFor();
  if (width > 720) {
    await page.evaluate(() => window.fixtureMic.onresult({ results: [{ isFinal: true, 0: { transcript: "Continue our planning conversation." } }] }));
    await dialog.getByText("PAIGE is thinking…", { exact: true }).waitFor();
    await dialog.getByText("PAIGE is speaking…", { exact: true }).waitFor();
    await page.evaluate(() => { const audio = window.fixtureAudio.at(-1); audio.currentTime = audio.duration - 0.15; });
    await dialog.getByText("Listening…", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.fixtureMicStarts), 2);
    await page.evaluate(() => window.fixtureMic.onresult({ results: [{ isFinal: true, 0: { transcript: "What’s our next step?" } }] }));
    await dialog.getByText("PAIGE is speaking…", { exact: true }).waitFor();
    assert.deepEqual(calls.slice(-2), Array(2).fill("A fixture reply from the saved turn."));
    assert.ok(claims.has(intent) && claims.has(nextIntent));
    assert.equal(calls.at(-1), "A fixture reply from the saved turn.");
    await dialog.getByRole("button", { name: "Interrupt" }).click();
    await dialog.getByText("Microphone off", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.fixtureAudio.at(-1).paused), true);
    await dialog.getByRole("button", { name: "Speak", exact: true }).click();
  }
  await page.evaluate(() => { window.fixtureLateResult = window.fixtureMic.onresult; });
  await dialog.getByRole("button", { name: "Mute", exact: true }).click();
  await dialog.getByText("Microphone muted", { exact: true }).waitFor();
  await page.evaluate(() => window.fixtureLateResult({ results: [{ isFinal: true, 0: { transcript: "Do not send this after mute." } }] }));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await heading("Pilot planning").waitFor();
  assert.equal(await composer.inputValue(), "Draft text survives navigation.");
  assert.equal(new URL(page.url()).pathname, personal);
  if (width <= 720) {
    assert.equal(turns.length, 0);
    await page.evaluate(() => { window.fixtureBlockPlay = true; });
    const priorMemoryWrites = appliedChanges;
    await composer.fill(preferenceInChat);
    await button("Send message").click();
    try { await page.getByText("A fixture reply from the saved turn.", { exact: true }).waitFor(); }
    catch (error) {
      throw new Error(JSON.stringify({ turns, seenCommands, messages: await transcript.innerText(),
        alert: await page.getByRole("alert").allTextContents(), url: page.url(), draft: await composer.inputValue() }), { cause: error });
    }
    assert.equal(turns[0]?.text, preferenceInChat);
    assert.equal(appliedChanges, priorMemoryWrites);
    assert.equal(await button("Save preference").count(), 0);
    await page.getByText("Select Play to hear this reply.").waitFor();
    const ready = calls.length;
    await button("Resume reading").click();
    await button("Pause reading").waitFor();
    assert.equal(calls.length, ready);
    assert.equal(calls.at(-1), "A fixture reply from the saved turn.");
    const total = calls.length;
    await page.reload();
    await page.getByText("A fixture reply from the saved turn.", { exact: true }).waitFor();
    assert.equal(calls.length, total);
    await button("Show conversations").click();
    await page.getByRole("button", { name: /^Account/ }).click();
    await heading("Account").waitFor();
    await button("Sign out").click();
    await heading("Welcome back").waitFor();
    await page.getByLabel("Email").fill(alternate);
    await page.getByLabel("Password").fill("Local fixture only");
    await page.locator("#submit").click();
    await heading("Second fixture account").waitFor();
    assert.notEqual(new URL(page.url()).pathname, personal);
    await page.goto(origin + personal + "#workspace/chat/" + threadA);
    await heading("Second fixture account").waitFor();
    assert.equal(await page.getByText("A fixture reply from the saved turn.", { exact: true }).count(), 0);
    assert.ok(secondReads.every((id) => id === foreignThread));
    assert.equal(calls.length, total);
  }
  assert.deepEqual(errors, []);
  await context.close();
}

try {
  if (process.env.ASK_TEST_BASELINE_DIST) await exercise(1280, true);
  for (const width of [1280, 820, 390, 320]) await exercise(width);
  console.log("Chromium sign-in, workspace history, documents and Alijah playback with fixture audio at 1280, 820, 390 and 320 pixels passed.");
} finally {
  await browser.close();
  server.close();
}
