import io

p = r"src\screens\ModelsConnections.tsx"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

def J(s):
    return s.replace("\n", nl)

i = raw.find("function McpSetup({ mcp, onSaved }")
assert i > 0
# find the function's end: first column-0 "}" after i
j = raw.find(nl + "}", i) + len(nl + "}")
old_block = raw[i:j]

new_block = '''function McpSetup({ mcp, onSaved }: {
  mcp: UseMcpResult;
  onSaved: (id: string) => void;
}) {
  const [transport, setTransport] = useState<"remote" | "stdio">("remote");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [savedAs, setSavedAs] = useState("");

  // Customer journey (Owner assignment 2026-12-26): the connection is named,
  // not administered. The internal id is DERIVED from the display name and
  // de-duplicated - the raw identifier is never a required customer field.
  function deriveId(name: string) {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)
      || "connector";
    return Date.now().toString(36) + "-" + base;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (field: string) => String(fields.get(field) ?? "").trim();
    const name = value("name");
    const id = deriveId(name);
    const token = value("token");
    const headerName = value("header");
    const tokenInput = form.elements.namedItem("token");
    if (tokenInput instanceof HTMLInputElement) tokenInput.value = "";
    setProblem("");
    setSavedAs("");
    setBusy(true);
    try {
      if (transport === "stdio") {
        await mcp.addStdio(id, name, value("command"), value("args").split(/\\s+/).filter(Boolean), {}, true);
      } else {
        const authorization = headerName && token ? headerName + " " + token
          : token ? "Bearer " + token : undefined;
        await mcp.addRemote(id, name, value("url"), authorization, undefined, true);
      }
      setSavedAs(name);
      onSaved(id);
    } catch (e) {
      // Honest, actionable failure: show WHY, and say explicitly whether the
      // connector was saved so "saved" and "connected" are never conflated.
      setProblem(String(e).replace(/^Error:\\s*/, "") || "The connector could not be reached.");
      setSavedAs("Saved but not connected - open it from the list to fix the details and retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="provider-form" onSubmit={submit}>
          <label>Transport
            <select value={transport} onChange={(event) => setTransport(event.target.value as "remote" | "stdio")}>
              <option value="remote">Remote server (HTTPS)</option>
              <option value="stdio">Local process</option>
            </select>
          </label>
          <label>Connector name<input name="name" required placeholder="Company Ticket System" /></label>
          {transport === "remote" ? (
            <label>Server URL<input name="url" type="url" placeholder="https://example.com/mcp" required /></label>
          ) : (
            <div className="provider-fields">
              <label>Command<input name="command" required placeholder="node" /></label>
              <label>Arguments<input name="args" placeholder="path\\\\to\\\\server.js" /></label>
            </div>
          )}
      {transport === "remote" && (
        <>
          <label>
            Authentication token (optional)
            <input name="token" type="password" autoComplete="off" spellCheck={false} />
          </label>
          <label>
            Header name (leave blank for Authorization: Bearer)
            <input name="header" type="text" placeholder="apikey" autoComplete="off" />
          </label>
        </>
      )}
      {problem && <p className="connection-error" role="alert">{problem}</p>}
      {savedAs && <p className="connection-help" role="status">{savedAs}</p>}
      <div className="provider-buttons">
        <Button type="submit" size="sm" variant="primary" disabled={busy}>
          {busy ? "Connecting…" : "Connect"}
        </Button>
      </div>
    </form>
  );
}'''.replace("\r\n", "\n").replace("\n", nl)

raw = raw[:i] + new_block + raw[j:]
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("McpSetup journey rewrite applied")
