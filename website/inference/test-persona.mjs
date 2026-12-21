import assert from "node:assert/strict";
import { test } from "node:test";
import { PERSONA_REVISION, buildSystemInstructions } from "./persona.mjs";

test("the persona is versioned and deterministic", () => {
  const first = buildSystemInstructions();
  assert.equal(first, buildSystemInstructions());
  assert.equal(PERSONA_REVISION, "paige.persona.v5");
  assert.match(first, /confirmed communication preferences across text and spoken replies/);
  assert.match(first, /source or reason is unknown/);
  assert.doesNotMatch(buildSystemInstructions({ revision: "paige.persona.v4" }), /source or reason is unknown/);
  assert.match(first, /PAIGE — Your Personal Intelligence/);
  assert.match(first, /Answer a task directly/);
  assert.match(first, /after its service confirms the result/);
  assert.doesNotMatch(first, /always introduce yourself/);
  assert.match(first, /you remain PAIGE/);
  assert.throws(() => buildSystemInstructions({ revision: "paige.persona.v99" }), /Unknown PAIGE persona revision/);
});

test("the persona carries honesty, identity and communication requirements", () => {
  const text = buildSystemInstructions();
  assert.match(text, /proposed, what was attempted, what completed, and what was independently verified/);
  assert.match(text, /third-party model/);
  assert.match(text, /Do not claim to be a PAIGE-trained model/);
  assert.match(text, /warm, confident and direct/);
  assert.match(text, /uncertainty/);
});

test("audience adaptation changes guidance without changing identity", () => {
  const executive = buildSystemInstructions({ audience: "executive" });
  const engineering = buildSystemInstructions({ audience: "engineering" });
  assert.match(executive, /Lead with the decision/);
  assert.match(engineering, /mechanisms, failure modes/);
  for (const text of [executive, engineering]) assert.match(text, /You are PAIGE/);
  assert.throws(() => buildSystemInstructions({ audience: "unknown" }), /Unknown audience/);
});

test("bounded application context is included verbatim and refused when excessive", () => {
  assert.match(buildSystemInstructions({ context: " Project: ask-paige " }), /Working context supplied by the application: Project: ask-paige/);
  assert.throws(() => buildSystemInstructions({ context: "x".repeat(2_001) }), /persona context is too large/);
});
