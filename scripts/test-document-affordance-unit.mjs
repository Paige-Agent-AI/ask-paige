import { test } from "node:test";
import assert from "node:assert/strict";
import { showsDocumentCopy, showsSavedReportLink } from "../src/ask/documentAffordance.ts";
import { researchText } from "../src/ask/outputReview.ts";

test("research review combines UTF-8 pages, never just the tail or a different revision", () => {
  const start = { sha256:"v1", content:"α", offset_bytes:0, delivered_bytes:2,
    total_bytes:6, next_offset_bytes:2, complete:false };
  const last = { sha256:"v1", content:"beta", offset_bytes:2, delivered_bytes:4,
    total_bytes:6, next_offset_bytes:null, complete:true };
  assert.equal(researchText([last, start], "v1"), "αbeta");
  for (const pages of [[start],[last],[start,last],[last,{...start,sha256:"v0"}],
    [last,{...start,total_bytes:7}],[last,{...start,next_offset_bytes:3}]]) {
    assert.equal(researchText(pages, "v1"), null);
  }
  assert.equal(researchText([{sha256:"v1",content:"old"}],"v1"), "old");
});

const base = {
  isAssistant: true, turnId: "turn-1", replySaved: true,
  hasCommittedDocument: false, savedReport: null,
};

test("a plain saved reply shows no document export (the reported defect)", () => {
  assert.equal(showsDocumentCopy(base), false);
});

test("a turn whose tools committed a document does show it", () => {
  assert.equal(showsDocumentCopy({ ...base, hasCommittedDocument: true }), true);
});

test("a real saved artifact shows it even without a committed tool row", () => {
  assert.equal(showsDocumentCopy({ ...base, savedReport: { path: "C:/x/report.docx", sha: "ab12" } }), true);
});

test("an empty savedReport object is not evidence of a document", () => {
  assert.equal(showsDocumentCopy({ ...base, savedReport: {} }), false);
});

test("user turns never render the assistant export control", () => {
  assert.equal(showsDocumentCopy({ ...base, isAssistant: false, hasCommittedDocument: true }), false);
});

test("a turn without an identity cannot carry per-turn controls", () => {
  assert.equal(showsDocumentCopy({ ...base, turnId: null, hasCommittedDocument: true }), false);
  assert.equal(showsDocumentCopy({ ...base, turnId: "", hasCommittedDocument: true }), false);
});

test("an unsaved reply cannot be exported", () => {
  assert.equal(showsDocumentCopy({ ...base, replySaved: false, hasCommittedDocument: true }), false);
});

test("the Review-file link needs both a path and a digest", () => {
  assert.equal(showsSavedReportLink({ savedReport: { path: "a.docx", sha: "s" } }), true);
  assert.equal(showsSavedReportLink({ savedReport: { path: "", sha: "s" } }), false);
  assert.equal(showsSavedReportLink({ savedReport: { path: "a.docx", sha: "" } }), false);
  assert.equal(showsSavedReportLink({}), false);
});

test("missing inputs fail closed rather than rendering", () => {
  assert.equal(showsDocumentCopy({}), false);
});
