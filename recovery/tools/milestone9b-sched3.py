import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return raw, nl

def J(nl, s):
    return s.replace("\n", nl)

# ---------------- useAsk.ts ----------------
p = r"src\hooks\useAsk.ts"
raw, nl = load(p)
if "setSovereignWindow" not in raw:
    iface = "  setReasoningLevel: (level: string) => Promise<void>;" + nl
    assert raw.count(iface) == 1
    raw = raw.replace(iface, iface + "  setSovereignWindow: (enabled: boolean, startHour: number, endHour: number) => Promise<void>;" + nl, 1)
    impl_anchor = "  const setModelSelection = useCallback("
    i = raw.find(impl_anchor)
    assert i > 0
    impl = J(nl, """  const setSovereignWindow = useCallback(async (enabled: boolean, startHour: number, endHour: number) => {
    try {
      await invoke("ask_set_sovereign_window", { enabled, startHour, endHour });
      const s = (await invoke("ask_status")) as AskStatus;
      setStatus(s);
    } catch (e) {
      setError(String(e));
    }
  }, []);

""")
    raw = raw[:i] + impl + raw[i:]
    ret = "    setReasoningLevel,"
    assert raw.count(ret) == 1
    raw = raw.replace(ret, ret + nl + "    setSovereignWindow,", 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("useAsk: setSovereignWindow")

# ---------------- ModelsConnections.tsx: schedule editor in the sovereign card ----------------
p = r"src\screens\ModelsConnections.tsx"
raw, nl = load(p)
old = J(nl, '''                    {sovereign?.configured && <Button size="sm" onClick={ask.disconnectSovereign}>Disconnect</Button>}
                  </>''')
if old in raw and "sovereign-schedule" not in raw:
    new = J(nl, '''                    {sovereign?.configured && <Button size="sm" onClick={ask.disconnectSovereign}>Disconnect</Button>}
                    <div className="sovereign-schedule">
                      <label><span>Daily availability window</span>
                        <input type="checkbox" checked={!!ask.status?.sovereign_window}
                          onChange={(event) => void ask.setSovereignWindow(event.target.checked,
                            ask.status?.sovereign_window?.start_hour ?? 10, ask.status?.sovereign_window?.end_hour ?? 22)} />
                      </label>
                      {ask.status?.sovereign_window && <>
                        <label><span>From</span>
                          <input type="number" min={0} max={23} value={ask.status.sovereign_window.start_hour}
                            onChange={(event) => void ask.setSovereignWindow(true,
                              Number(event.target.value) || 0, ask.status?.sovereign_window?.end_hour ?? 22)} />
                        </label>
                        <label><span>To</span>
                          <input type="number" min={0} max={23} value={ask.status.sovereign_window.end_hour}
                            onChange={(event) => void ask.setSovereignWindow(true,
                              ask.status?.sovereign_window?.start_hour ?? 10, Number(event.target.value) || 0)} />
                        </label>
                        <small>ET. Outside the window the node is stopped by schedule.</small>
                      </>}
                    </div>
                  </>''')
    raw = raw.replace(old, new, 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("card schedule editor")

# ---------------- ModelsConnections.css ----------------
css = J(nl, '''
.sovereign-schedule {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}

.sovereign-schedule label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.sovereign-schedule input[type="number"] {
  width: 52px;
}

.sovereign-schedule small {
  color: var(--pd-text-dim, #6b7280);
  flex-basis: 100%;
}
''')
io.open(r"src\screens\ModelsConnections.css", "a", encoding="utf-8", newline="").write(css)
print("css appended")
