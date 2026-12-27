import io

def load(p):
    raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:70])

p = r"src\screens\ModelsConnections.tsx"
lines, nl = load(p)

# lookup
i = find(lines, 'const sovereign = ask.status?.gateways.find((gateway) => gateway.gateway === "sovereign");')
lines[i + 1:i + 1] = [
    '  const opencodeGo = ask.status?.gateways.find((gateway) => gateway.gateway === "opencode-go");',
    '  const [goKey, setGoKey] = useState("");',
]

# row after the OpenRouter ConnectionRow close: find the sovereign card start and insert BEFORE it
j = find(lines, '<ConnectionRow name="PAIGE Sovereign"')
row = '''              <ConnectionRow name="OpenCode Go" mark={routerLightMark} darkMark={routerDarkMark}
                description="External coding-model subscription"
                status={rowStatus(opencodeGo)}
                tone={rowTone(opencodeGo)}
                action={disclosure("go", opencodeGo && !opencodeGo.authenticated ? "Connect" : "Manage", "OpenCode Go")}>
                {open === "go" && (
                  <>
                    <p className="connection-help">{opencodeGo?.detail
                      ?? "Go models are verified against your OpenCode console key before anything is stored."}</p>
                    <label className="connection-field"><span>OpenCode API key</span>
                      <input type="password" autoComplete="off" spellCheck={false} value={goKey}
                        onChange={(event) => setGoKey(event.target.value)} />
                    </label>
                    <Button size="sm" disabled={!goKey.trim()} onClick={async () => {
                      if (await ask.connectOpencodeGo(goKey.trim())) setGoKey("");
                    }}>Connect</Button>{" "}
                    {opencodeGo?.configured && <Button size="sm" onClick={ask.disconnectOpencodeGo}>Disconnect</Button>}
                    {opencodeGo?.authenticated && (
                      <label className="connection-field"><span>Include in PAIGE Auto (external cloud)</span>
                        <input type="checkbox" checked={!!ask.status?.opencode_go_in_auto}
                          onChange={(event) => void ask.setOpencodeGoAuto(event.target.checked)} />
                      </label>
                    )}
                    <small>Off by default: routing to an external provider is your explicit choice.
                      Pinned models work without Auto.</small>
                  </>
                )}
              </ConnectionRow>
'''.split("\n")
lines[j:j] = row
save(p, lines, nl)
print("OpenCode Go row inserted")
