import assert from "node:assert/strict";
import { test } from "node:test";
import { createElevenLabsTts, resolveModel, verifyVoice, NeedsConfigError, APPROVED_PAIGE_VOICE_ID } from "./elevenlabs.mjs";

test("fails closed without a server key (no fake audio)", async () => {
  const speak = createElevenLabsTts({ env: {}, fetchImpl: async () => { throw new Error("must not call"); } });
  await assert.rejects(() => speak({ text: "hi" }), (e) => e instanceof NeedsConfigError && e.code === "elevenlabs");
});

test("only the approved Alijah PAIGE voice and models are admitted", async () => {
  const speak = createElevenLabsTts({ env: { ELEVENLABS_API_KEY: "k" }, fetchImpl: async () => { throw new Error("stop"); } });
  await assert.rejects(() => speak({ text: "hi", voiceId: "other" }), /approved_voice/);
  assert.equal(resolveModel("eleven_v3"), "eleven_v3");
  assert.equal(resolveModel("eleven_v3_conversational"), "eleven_v3_conversational");
  assert.equal(resolveModel("paid_model"), null);
  assert.equal(APPROVED_PAIGE_VOICE_ID, "yTAx29wOgRVdyu9qE2Kt");
});

test("key travels in the header only, never the URL", async () => {
  let seen = null;
  const speak = createElevenLabsTts({ env: { ELEVENLABS_API_KEY: "secret-key" }, fetchImpl: async (url, opts) => { seen = { url, opts }; return { ok: true, headers: new Map([["content-type", "audio/mpeg"]]), body: null }; } });
  await speak({ text: "hi" });
  assert.ok(!seen.url.includes("secret-key"));
  assert.equal(seen.opts.headers["xi-api-key"], "secret-key");
});

test("verifyVoice reports unconfigured without a key (no network)", async () => {
  const r = await verifyVoice({ env: {}, fetchImpl: async () => { throw new Error("must not call"); } });
  assert.equal(r.configured, false);
});