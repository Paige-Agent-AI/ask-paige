import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/ask/draftVersions.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exports = {};
new Function("exports", outputText)(exports);
const { readDraftVersions } = exports;

const draft = (name, text) => new File([text], name);

test("adding a revision retains the previous exact version and distinguishes same-name content", async () => {
  const first = await readDraftVersions([draft("Brief.md", "# Draft one\n\nStarted.")], []);
  const second = await readDraftVersions([draft("Brief.md", "# Draft two\n\nExpanded.")], first);
  assert.equal(first.length, 1);
  assert.equal(second.length, 2);
  assert.equal(second[0], first[0]);
  assert.notEqual(second[0].id, second[1].id);
  assert.match(second[0].body, /Draft one/);
  assert.match(second[1].body, /Draft two/);
});

test("each selected revision retains its exact downloadable bytes and original name", async () => {
  const fixtures = [
    ["Résumé.md", "# Original\r\nCafé and tea.\r\n", "# Revised\nUpdated body.\n"],
    ["Notes.txt", "First line\r\nDeuxième ligne\r\n", "Updated notes.\n"],
    ["Field Notes.html", "<!doctype html>\r\n<h1>Première édition</h1>\r\n", "<!doctype html>\n<h1>New site</h1>\n"],
  ];
  for (const [name, earlierText, laterText] of fixtures) {
    const earlierBytes = Buffer.from(`\uFEFF${earlierText}`, "utf8");
    const laterBytes = Buffer.from(laterText, "utf8");
    const history = await readDraftVersions([new File([earlierBytes], name), new File([laterBytes], name)], []);
    assert.equal(history.length, 2);
    assert.equal(history[0].name, name);
    assert.equal(history[0].body, earlierText);
    assert.ok(history[0].original instanceof Blob, "the original bytes must be retained for download");
    assert.equal(history[0].original.type, "application/octet-stream");
    assert.deepEqual(Buffer.from(await history[0].original.arrayBuffer()), earlierBytes);
    assert.deepEqual(Buffer.from(await history[1].original.arrayBuffer()), laterBytes);
  }
});

test("reopening identical content keeps a single version with the same identity", async () => {
  const first = await readDraftVersions([draft("v1.html", "<h1>Original</h1>")], []);
  const again = await readDraftVersions([draft("same.html", "<h1>Original</h1>")], first);
  assert.deepEqual(again, first);
});

test("document and website histories cannot be mixed", async () => {
  const first = await readDraftVersions([draft("First.txt", "First draft")], []);
  await assert.rejects(readDraftVersions([draft("Site.html", "<h1>Different artifact</h1>")], first), /separate reviews/);
  assert.equal(first[0].body, "First draft");
});

test("unsupported, empty and invalid-encoding inputs are reported without a partial version set", async () => {
  const supported = draft("Valid.md", "# Valid");
  await assert.rejects(readDraftVersions([supported, draft("Word.docx", "binary")], []), /Choose Markdown/);
  await assert.rejects(readDraftVersions([supported, draft("Empty.md", "\n ")], []), /empty/);
  const invalid = new File([Uint8Array.of(0xc3, 0x28)], "Unreadable.txt");
  await assert.rejects(readDraftVersions([supported, invalid], []), /UTF-8/);
});

test("a file outside the browser preview budget is refused before its body is read", async () => {
  const oversized = { name: "Large.html", size: 2 * 1024 * 1024 + 1, arrayBuffer: () => assert.fail("Do not read oversized files") };
  await assert.rejects(readDraftVersions([oversized], []), /2 MB/);
});
