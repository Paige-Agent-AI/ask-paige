import assert from "node:assert/strict";
import { test } from "node:test";
import { hasRenderableModelStatus } from "../src/types/ask.ts";

const gateway = { gateway: "cloud-fixture", label: "Cloud fixture" };
const model = { id: "model-fixture", gateway: gateway.gateway };

test("model status accepts empty lists and renderable rows", () => {
  assert.equal(hasRenderableModelStatus({ gateways: [], catalog: [] }), true);
  assert.equal(hasRenderableModelStatus({ gateways: [gateway], catalog: [model] }), true);
  assert.equal(hasRenderableModelStatus({ gateways: [], catalog: [model] }), true);
});

test("model status refuses missing or invalid list containers", () => {
  for (const value of [null, undefined, [], {}, { gateways: [], catalog: {} }]) {
    assert.equal(hasRenderableModelStatus(value), false);
  }
});

test("model status refuses malformed model rows", () => {
  for (const row of [null, true, {}, { ...model, id: {} }, { ...model, gateway: 1 }]) {
    assert.equal(hasRenderableModelStatus({ gateways: [gateway], catalog: [model, row] }), false);
  }
});

test("model status refuses malformed gateway rows", () => {
  for (const row of [null, 1, {}, { ...gateway, label: {} }, { ...gateway, gateway: [] }]) {
    assert.equal(hasRenderableModelStatus({ gateways: [gateway, row], catalog: [model] }), false);
  }
});
