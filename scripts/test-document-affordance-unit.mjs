import { test } from "node:test";
import assert from "node:assert/strict";
import { showsDocumentCopy, showsSavedReportLink } from "../src/ask/documentAffordance.ts";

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
