import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return raw, nl

# ---------- Workflows.tsx ----------
p = r"src\screens\Workflows.tsx"
raw, nl = load(p)
old = '''function wordPreview(events: ExecutionEvent[]) {'''
assert old in raw
anchor_block = '''interface SheetSummary { name: string; rows: number; columns: number; }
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
  const { lines, pages, headings } = value as Partial<PdfData>;
  if (typeof lines !== "number" || typeof pages !== "number" || typeof headings !== "number") return null;
  return { lines, pages, headings };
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

function wordPreview(events: ExecutionEvent[]) {'''
raw = raw.replace(old, anchor_block, 1)

raw = raw.replace("if (run.template === \"research_v1\") return (run.word_report ? wordPreview(events) : researchPreview(events))",
                  "if (run.template === \"research_v1\") return (run.word_report ? artifactPreview(events) : researchPreview(events))", 1)

old2 = "  const word = run.word_report ? wordPreview(events) : null;"
assert old2 in raw
new2 = old2 + "\n  const artifact = run.word_report ? artifactPreview(events) : null;"
raw = raw.replace(old2, new2, 1)

old3 = "      {preview && <>\n        <details>\n          <summary>Open Markdown preview</summary>"
assert old3 in raw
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
      </>}
''' + old3
raw = raw.replace(old3, panel, 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)

# ---------- WorkbenchReview.tsx ----------
p2 = r"src\screens\WorkbenchReview.tsx"
raw, nl = load(p2)
oldw = '  const word = event.tool === "create_word_report";'
assert oldw in raw
neww = oldw + '''
  const excel = event.tool === "create_excel_workbook";
  const pdf = event.tool === "create_pdf_document";
  const reviewLabel = word ? "Review Word report" : excel ? "Review spreadsheet"
    : pdf ? "Review PDF document" : preview ? "Review changes"
      : event.tool === "visual_inspection" ? "Review screenshot" : "Review action";'''
raw = raw.replace(oldw, neww, 1)
raw = raw.replace('{word ? "Review Word report" : preview ? "Review changes" : event.tool === "visual_inspection" ? "Review screenshot" : "Review action"}', "{reviewLabel}", 1)
io.open(p2, "w", encoding="utf-8", newline="").write(raw)

# ---------- AskPaige.tsx ----------
p3 = r"src\screens\AskPaige.tsx"
raw, nl = load(p3)
oldh = '''              const hasReport = turnEvidence.some((event) => event.tool === "create_word_report"
                && event.kind === "tool"'''
if oldh not in raw:
    # tolerate CRLF single-line form
    lines = raw.split("\r\n") if "\r\n" in raw else raw.split("\n")
    eol = "\r\n" if "\r\n" in raw else "\n"
    for k, l in enumerate(lines):
        if "const hasReport = turnEvidence.some((event) => event.tool === \"create_word_report\"" in l:
            lines[k] = "              const hasReport = turnEvidence.some((event) => [\"create_word_report\", \"create_excel_workbook\", \"create_pdf_document\"].includes(event.tool)"
            raw = eol.join(lines)
            break
else:
    raw = raw.replace('''              const hasReport = turnEvidence.some((event) => event.tool === "create_word_report"
                && event.kind === "tool"''', '''              const hasReport = turnEvidence.some((event) => ["create_word_report", "create_excel_workbook",
                "create_pdf_document"].includes(event.tool) && event.kind === "tool"''', 1)
io.open(p3, "w", encoding="utf-8", newline="").write(raw)

# ---------- AskPaige.css ----------
p4 = r"src\screens\AskPaige.css"
css_add = '''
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
with io.open(p4, "a", encoding="utf-8", newline="") as f:
    f.write(css_add)
print("milestone 9a frontend deltas applied")
