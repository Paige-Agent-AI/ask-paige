import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

const script = fileURLToPath(new URL("../scripts/preflight-disk.mjs", import.meta.url));
const root = path.resolve(path.dirname(script), "..");
const run = (...args) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [script, ...args], { cwd: root, encoding: "utf8" }) };
  } catch (error) {
    return { code: error.status, out: String(error.stdout) + String(error.stderr) };
  }
};

test("the preflight reports real free space and admits a feasible minimum", () => {
  const result = run("0.001");
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /preflight: \d+\.\d{2} GB free on .* \(minimum 0\.001 GB\)\./);
});

test("the preflight refuses an impossible minimum instead of starting a doomed build", () => {
  const result = run("1000000");
  assert.equal(result.code, 1);
  assert.match(result.out, /GB required/);
  assert.match(result.out, /Remove verified disposable build output/);
});

test("the preflight rejects a malformed minimum", () => {
  for (const bad of ["zero", "-1", "0"]) {
    const result = run(bad);
    assert.equal(result.code, 2, `${bad}: ${result.out}`);
    assert.match(result.out, /positive number of gigabytes/);
  }
});
