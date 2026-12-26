import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:60])

w = r"src\screens\Workflows.tsx"
lines, nl = load(w)

# imports
i = find(lines, "import")
head = "\n".join(lines[:40])
if "artifactOutputs" not in head:
    j = find(lines, "import")
    lines[j:j] = [
        "import { invoke } from \"../adapter/core\";",
        "import { useEffect, useState } from \"react\";",
    ]

# Outputs panel component appended at file end
panel = '''
// --- Outputs (rebuilt Tier-D): committed artifacts of the ACTIVE conversation,
// fully offline: list / reveal (Explorer) / discard (receipt stays, honest
// history). Verification state is LIVE: present + hash re-checked on read.
export interface ArtifactRow {
  tool: string; path: string; sha256: string; turn_id: string; present: boolean; verified: boolean;
}
const artifactNames: Record<string, string> = {
  create_word_report: "Word report", create_excel_workbook: "Spreadsheet", create_pdf_document: "PDF document",
};

export function ArtifactOutputs({ chatId }: { chatId: string | null }) {
  const [rows, setRows] = useState<ArtifactRow[]>([]);
  const [note, setNote] = useState("");
  useEffect(() => {
    let live = true;
    if (!chatId) { setRows([]); return; }
    invoke<ArtifactRow[]>("artifact_list", { chatId })
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [chatId]);
  if (!chatId || rows.length === 0) return null;
  const refresh = () => invoke<ArtifactRow[]>("artifact_list", { chatId }).then(setRows).catch(() => undefined);
  return (
    <section className="ask-artifacts" aria-label="Outputs">
      <h3>Outputs</h3>
      <ul>
        {rows.map((row) => (
          <li key={row.path}>
            <span className="ask-artifact-name">{artifactNames[row.tool] ?? row.tool}</span>{" "}
            <span className="ask-artifact-state" data-state={row.verified ? "verified" : row.present ? "changed" : "missing"}>
              {row.verified ? "verified" : row.present ? "changed since save" : "file missing"}
            </span>
            <small title={row.path}>{row.path.split(/[\\\\/]/).pop()}</small>
            <button type="button" onClick={() => void invoke("artifact_reveal", { path: row.path })
              .catch((e) => setNote(String(e)))}>Reveal</button>
            <button type="button" onClick={() => {
              if (!window.confirm("Remove this saved file? The conversation record stays.")) return;
              void invoke("artifact_discard", { chatId, turnId: row.turn_id, path: row.path })
                .then(refresh).catch((e) => setNote(String(e)));
            }}>Discard</button>
          </li>
        ))}
      </ul>
      {note && <p role="status" className="ask-artifact-note">{note}</p>}
    </section>
  );
}
'''.split("\n")
lines.extend(panel)
save(w, lines, nl)
print("Outputs panel component")

# mount in Workflows card footer text -> real pointer; and in AskPaige near receipts
a = r"src\screens\AskPaige.tsx"
lines, nl = load(a)
k = find(lines, "import { ReasoningPill } from \"./ReasoningPill\";")
lines[k + 1:k + 1] = ["import { ArtifactOutputs } from \"./Workflows\";"]
save(a, lines, nl)
print("AskPaige import")
