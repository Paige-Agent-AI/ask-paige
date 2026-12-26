import io
p = r"src\screens\Workflows.tsx"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

def find(text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

# guard idempotence
if "artifactPreview" in raw:
    print("already applied"); raise SystemExit

helpers = '''interface SheetSummary { name: string; rows: number; columns: number; }
interface WorkbookData { title: string; sheets: SheetSummary[]; }
interface PdfData { lines: number; pages: number; headings: number; }

function readWorkbook(value: unknown): WorkbookData | null {
  if (!value || typeof value !== "object") return null;
  const { title, sheets } = value as Partial<WorkbookData>;
  if (typeof title !== "string" || !Array.isArray(sheets)
    || !sheets.every((s) => typeof s?.name === "string"
      && typeof s.rows === "number" && typeof s.columns === "number")) return null;
  return { title, sheets };
}

function readPdf(value: unknown): PdfData | null {
  if (!value || typeof value !== "object") return null;
  const { lines: ln, pages, headings } = value as Partial<PdfData>;
  if (typeof ln !== "number" || typeof pages !== "number" || typeof headings !== "number") return null;
  return { lines: ln, pages, headings };
}

// One normalized committed-artifact reader across Word/Excel/PDF. Outputs (and
// its accept/discard/reveal contract) already handles every recorded binary;
// this is the inline conversation preview affordance.
export function artifactPreview(events: ExecutionEvent[]) {
  const event = [...events].reverse().find((item) => item.kind === "tool"
    && ["create_word_report", "create_excel_workbook", "create_pdf_document"].includes(item.tool)
    && ["committed_verified", "target_verified"].includes(item.outcome));
  if (!event) return null;
  const write = receiptDetails(event);
  if (write.readback_verified !== true || typeof write.path !== "string"
    || typeof write.after_sha256 !== "string") return null;
  const base = { path: write.path, sha: write.after_sha256 };
  if (event.tool === "create_excel_workbook") {
    const workbook = readWorkbook(write.workbook);
    return workbook ? { kind: "excel" as const, ...base, workbook } : null;
  }
  if (event.tool === "create_pdf_document") {
    const pdf = readPdf(write.pdf);
    return pdf ? { kind: "pdf" as const, ...base, pdf } : null;
  }
  const report = readWordReport(write.report);
  return report ? { kind: "word" as const, ...base, report } : null;
}
'''.split("\n")

i = find("function wordPreview(events: ExecutionEvent[]) {")
lines[i:i] = helpers

j = find("if (run.template === \"research_v1\") return (run.word_report ? wordPreview(events)")
lines[j] = lines[j].replace("run.word_report ? wordPreview(events)", "run.word_report ? artifactPreview(events)")

k = find("const word = run.word_report ? wordPreview(events) : null;")
lines[k + 1:k + 1] = ["  const artifact = run.word_report ? artifactPreview(events) : null;"]

m = find("{preview && <>")
panel = '''      {artifact && artifact.kind !== "word" && <>
        <div className="ask-word-actions">
          {canAccept && <Button size="sm" variant="secondary" disabled={deciding || running || chat.archived}
            onClick={onAccept}>Accept this version</Button>}
        </div>
        {artifact.kind === "excel" && <div className="ask-workbook-preview">
          <h4>{artifact.workbook.title}</h4>
          <ul>{artifact.workbook.sheets.map((sheet) => <li key={sheet.name}>
            <span>{sheet.name}</span>{" "}
            <small>{sheet.rows} rows × {sheet.columns} columns</small>
          </li>)}</ul>
        </div>}
        {artifact.kind === "pdf" && <div className="ask-pdf-preview">
          <p><strong>{artifact.pdf.pages} {artifact.pdf.pages === 1 ? "page" : "pages"}</strong></p>
          <small>{artifact.pdf.headings} sections · {artifact.pdf.lines} lines</small>
        </div>}
        <details>
          <summary>File verification</summary>
          <small>{artifact.path}</small>
          <small>SHA-256 {artifact.sha}</small>
        </details>
        <small>Use Outputs to reveal, discard or accept the saved file.</small>
      </>}'''.split("\n")
lines[m:m] = panel
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("Workflows.tsx applied")

# ---------- WorkbenchReview.tsx ----------
p2 = r"src\screens\WorkbenchReview.tsx"
raw = io.open(p2, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]
k = next(i for i, l in enumerate(lines) if 'const word = event.tool === "create_word_report";' in l)
lines[k + 1:k + 1] = '''  const excel = event.tool === "create_excel_workbook";
  const pdf = event.tool === "create_pdf_document";
  const reviewLabel = word ? "Review Word report" : excel ? "Review spreadsheet"
    : pdf ? "Review PDF document" : preview ? "Review changes"
      : event.tool === "visual_inspection" ? "Review screenshot" : "Review action";'''.split("\n")
for i, l in enumerate(lines):
    if '{word ? "Review Word report" : preview ? "Review changes"' in l:
        lines[i] = "          {reviewLabel}"
        break
io.open(p2, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("WorkbenchReview.tsx applied")

# ---------- AskPaige.tsx ----------
p3 = r"src\screens\AskPaige.tsx"
raw = io.open(p3, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]
k = next(i for i, l in enumerate(lines) if 'const hasReport = turnEvidence.some((event) => event.tool === "create_word_report"' in l)
assert "event.kind" in lines[k + 1], lines[k + 1]
lines[k] = "              const hasReport = turnEvidence.some((event) => [\"create_word_report\", \"create_excel_workbook\", \"create_pdf_document\"].includes(event.tool)"
io.open(p3, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("AskPaige.tsx applied")

# ---------- CSS ----------
css = '''
.ask-workbook-preview,
.ask-pdf-preview {
  margin-top: 8px;
  padding: 10px 12px;
  border: 1px solid var(--pd-border, rgba(0, 0, 0, 0.08));
  border-radius: 8px;
  font-size: 13px;
}

.ask-workbook-preview h4 {
  margin: 0 0 6px;
  font-size: 13px;
}

.ask-workbook-preview ul {
  margin: 0;
  padding-inline-start: 18px;
}

.ask-workbook-preview li + li {
  margin-top: 3px;
}

.ask-workbook-preview small,
.ask-pdf-preview small {
  color: var(--pd-text-dim, #6b7280);
}

.ask-pdf-preview p {
  margin: 0;
}
'''
io.open(r"src\screens\AskPaige.css", "a", encoding="utf-8", newline="").write(css.replace("\n", nl))
print("CSS appended")
