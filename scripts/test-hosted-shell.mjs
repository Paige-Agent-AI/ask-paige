import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts) => readFileSync(path.join(root, ...parts), "utf8");

function sourceFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(full));
    else if (/\.(?:ts|tsx)$/.test(entry.name)) files.push(full);
  }
  return files;
}

test("the hosted shell is CSP-compatible and references the built app entry", () => {
  const shell = read("website", "owner-auth", "workspace.html");
  const scripts = [...shell.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.match(scripts[0][1], /\bsrc="\/app\/assets\/index\.mjs"/);
  assert.match(scripts[0][1], /\btype="module"/);
  assert.equal(scripts[0][2].trim(), "");
  assert.doesNotMatch(shell, /<style\b|\sstyle=|\son[a-z]+\s*=|javascript:|https?:\/\//i);
  assert.match(shell, /<meta name="ask-owner-account" content="\{\{accountNumber\}\}">/);
  assert.match(shell, /<link rel="stylesheet" href="\/app\/assets\/index\.css">/);

  const references = new Set([...shell.matchAll(/(?:src|href)="(\/app\/[^"?#]+)"/g)].map((match) => match[1]));
  assert.ok(references.has("/app/assets/index.mjs"));
  assert.ok(references.has("/app/assets/index.css"));
  assert.ok(references.has("/app/favicon.png"));
  assert.ok(references.has("/app/paige-command-mark.svg"));
  assert.ok(existsSync(path.join(root, "dist", "index.html")), "Run npm run build:hosted before this test.");
  const built = read("dist", "index.html");
  for (const reference of references) {
    assert.ok(built.includes(reference), `dist/index.html is missing ${reference}`);
    const file = path.join(root, "dist", reference.slice("/app/".length));
    assert.ok(existsSync(file), `Missing built hosted asset ${reference}`);
    assert.ok(readFileSync(file).length > 0);
  }

  const bundle = readdirSync(path.join(root, "dist", "assets"))
    .filter((name) => /\.(?:js|mjs)$/.test(name))
    .map((name) => read("dist", "assets", name))
    .join("\n");
  for (const needle of [
    "/api/ask-owner/auth", "ask-owner-account", "x-amz-content-sha256", "same-origin", "no-store", "redirect",
    "/api/ask/v1/commands", "/api/ask/v1/events", "Idempotency-Key", "EventSource",
  ]) {
    assert.ok(bundle.includes(needle), `Hosted bundle is missing ${needle}`);
  }
});

test("the owner-auth CSP keeps scripts, styles, and connections same-origin only", () => {
  const service = read("website", "owner-auth", "service.mjs");
  for (const directive of ["default-src 'none'", "script-src 'self'", "connect-src 'self'", "img-src 'self'",
    "style-src 'self'", "font-src 'self'", "frame-ancestors 'none'", "base-uri 'none'"]) {
    assert.ok(service.includes(directive), `Owner-auth CSP is missing ${directive}`);
  }
  assert.doesNotMatch(service.match(/Content-Security-Policy['"]?:[^\n]+/)?.[0] ?? "", /unsafe-inline|unsafe-eval|https?:/);
});

test("hosted React sources avoid inline HTML and style injection blocked by the CSP", () => {
  for (const file of sourceFiles(path.join(root, "src"))) {
    const text = readFileSync(file, "utf8");
    const name = path.relative(root, file);
    assert.doesNotMatch(text, /dangerouslySetInnerHTML/, `${name} uses dangerouslySetInnerHTML`);
    for (const match of text.matchAll(/([\w$.]+)\.innerHTML\s*=/g)) {
      assert.equal(match[1], "template", `${name} assigns innerHTML outside the inert preview template`);
    }
    assert.doesNotMatch(text, /insertAdjacentHTML|outerHTML\s*=/, `${name} injects HTML into the live document`);
    assert.doesNotMatch(text, /\bstyle\s*=\s*(?:"|'|\{)/, `${name} uses an inline style attribute`);
  }
});
