import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/ask/attachmentBytes.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exports = {};
new Function("exports", outputText)(exports);
const { formatBytes } = exports;

test("attachment sizes stay readable across the whole admitted range", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1), "1 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(9 * 1024 + 512), "9.5 KB");
  assert.equal(formatBytes(100 * 1024), "100 KB");
  assert.equal(formatBytes(8 * 1024 * 1024), "8.0 MB");
  assert.equal(formatBytes(8 * 1024 * 1024 - 1), "8.0 MB");
});

test("missing or impossible sizes render nothing instead of a false number", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1]) assert.equal(formatBytes(value), "");
});
