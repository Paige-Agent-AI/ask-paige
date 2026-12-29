import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const target = path.join(root, "src", "screens", "AskPaige.tsx");
const source = await readFile(target, "utf8");

const lines = source.split(/\r?\n/);
let pass = 0, fail = 0;
const check = (name, cond, detail = "") => {
  if (cond) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? `   [${String(detail).slice(0, 200)}]` : ""}`); }
};

// The gate must actually be wired at the render site, not merely defined somewhere in the tree.
const renderLine = lines.findIndex((l) => l.includes("<DocumentCopy"));
check("AskPaige renders a DocumentCopy control", renderLine >= 0);

const window = lines.slice(Math.max(0, renderLine - 12), renderLine + 2).join("\n");
const gate = /hasReport\s*\|\|\s*savedReport|hasCommittedDocument|showsDocumentCopy/.test(window);
check("the answer-level export control is gated on document evidence", gate,
  window.split("\n").find((l) => l.includes("savedReplies") || l.includes("hasReport"))?.trim()?.slice(0, 120) ?? "no gate expression near render");

// It must NOT be gated on reply-persistence alone - that was the original defect: every reply is saved.
const alone = /^\s*\{?[\s\S]{0,200}?savedReplies\.has\([^)]*\)\s*&&\s*$/m;
check("reply-persistence alone does not enable the control", !alone.test(window), window.slice(0, 120));

// The old unconditional phrasing must be gone from this component.
check("no ungated DocumentCopy render remains in the message list",
  (source.match(/<DocumentCopy/g) || []).length === 1,
  `${(source.match(/<DocumentCopy/g) || []).length} render sites`);

console.log(`\n${pass}/${pass + fail} document-affordance wiring checks passed`);
process.exitCode = fail ? 1 : 0;
