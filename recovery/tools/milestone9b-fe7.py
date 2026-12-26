import io

p = r"src\screens\ModelsConnections.tsx"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

def J(s):
    return s.replace("\n", nl)

# ---- import vocabulary ----
if "gatewayStateLabels" not in raw:
    i = raw.find("import")
    eol = raw.find(nl, i)
    raw = raw[:eol] + nl + "import { gatewayStateLabels, gatewayStateTones } from \"../types/ask\";" + raw[eol:]

# ---- sovereign lookup ----
old = "  const openrouter = ask.status?.gateways.find((gateway) => gateway.gateway === \"openrouter-direct\");"
if old in raw and "const sovereign =" not in raw:
    raw = raw.replace(old, old + J('''
  const sovereign = ask.status?.gateways.find((gateway) => gateway.gateway === "sovereign");
  const [sovUrl, setSovUrl] = useState("");
  const [sovKey, setSovKey] = useState("");'''), 1)

# ---- PAIGE Sovereign card (honest six-state; connect verifies before store) ----
router_end = raw.find('</ConnectionRow>', raw.find('action={disclosure("router"'))
if router_end > 0 and "PAIGE Sovereign" not in raw:
    k = raw.find(nl, router_end) + 1
    card = J('''              <ConnectionRow name="PAIGE Sovereign" mark={omniMark} description="Owner-operated inference node"
                status={rowStatus(sovereign)}
                tone={rowTone(sovereign)}
                action={disclosure("sovereign", sovereign && !sovereign.authenticated ? (sovereign.reachable ? "Connect" : "Retry") : "Manage", "PAIGE Sovereign")}>
                {open === "sovereign" && (
                  <>
                    <p className="connection-help">{sovereign?.detail || "Configure the node endpoint when you are ready."}</p>
                    <label className="connection-field"><span>Endpoint URL</span>
                      <input type="url" placeholder="https://node.example/v1 or http://127.0.0.1:8000/v1"
                        value={sovUrl} onChange={(event) => setSovUrl(event.target.value)} />
                    </label>
                    <label className="connection-field"><span>API key (optional)</span>
                      <input type="password" autoComplete="off" value={sovKey}
                        onChange={(event) => setSovKey(event.target.value)} />
                    </label>
                    <Button size="sm" disabled={!sovUrl.trim()} onClick={async () => {
                      if (await ask.connectSovereign(sovUrl.trim(), sovKey.trim() || null)) setSovKey("");
                    }}>Connect</Button>{" "}
                    {sovereign?.configured && <Button size="sm" onClick={ask.disconnectSovereign}>Disconnect</Button>}
                  </>
                )}
              </ConnectionRow>
''')
    raw = raw[:k] + card + raw[k:]
    print("sovereign card inserted")

# ---- unified row status helper ----
if "const rowStatus" not in raw:
    anchor = "  const gatewayName = (id: string) =>"
    i = raw.find(anchor)
    assert i > 0
    raw = raw[:i] + J('''  // Single source for both the word and its tone: the derived six-state.
  const rowStatus = (g?: GatewayHealthLike) => g ? (ask.error && !ask.status ? "Status unavailable"
    : gatewayStateLabels[g.state ?? (g.reachable ? (g.authenticated ? "connected" : "needs_sign_in") : g.configured ? "configured_offline" : "not_configured")])
    : ask.status ? "Status unavailable" : "Checking…";
  const rowTone = (g?: GatewayHealthLike) => {
    if (!g) return "";
    const state = g.state ?? (g.reachable ? (g.authenticated ? "connected" : "needs_sign_in") : g.configured ? "configured_offline" : "not_configured");
    return `connection-${gatewayStateTones[state]}`;
  };
  type GatewayHealthLike = { state?: import("../types/ask").GatewayState; reachable: boolean; authenticated: boolean; configured?: boolean; detail: string };

''') + raw[i:]

# ---- OmniRoute row ----
old_omni = J('''                status={!omniroute ? ask.error ? "Status unavailable" : "Checking…" : !omniroute.reachable ? "Offline" : omniroute.authenticated ? "Ready" : "Key needed"}
                tone={omniroute?.reachable && omniroute.authenticated ? "connection-ready" : omniroute && !omniroute.reachable ? "connection-offline" : omniroute ? "connection-attention" : ""}''')
if old_omni in raw:
    raw = raw.replace(old_omni, J('''                status={rowStatus(omniroute)}
                tone={rowTone(omniroute)}'''), 1)
    print("omni row via vocabulary")
else:
    print("WARN omni anchor")

# ---- OpenRouter row (anchor ends at the action prop line) ----
i = raw.find("status={!openrouter ?")
if i > 0:
    j = raw.find('action={disclosure("router"', i)
    assert j > 0
    k = raw.find(nl, j) + 1          # end of the action line (includes '}>')
    action_line = raw[j:k].rstrip("\r")
    replacement = J('''status={rowStatus(openrouter)}
                tone={rowTone(openrouter)}
                ''') + action_line + nl
    raw = raw[:i] + replacement + raw[k:]
    print("openrouter row via vocabulary")
else:
    print("WARN openrouter anchor")

io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("ModelsConnections updated")
