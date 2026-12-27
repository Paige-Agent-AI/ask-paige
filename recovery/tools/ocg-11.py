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

# ---- types/ask.ts ----
t = r"src\types\ask.ts"
raw = io.open(t, encoding="utf-8", errors="replace", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
old = "  reasoning_level?: string | null;" + nl + "  sovereign_window?: SovereignWindow | null;" + nl + "}"
assert raw.count(old) == 1
raw = raw.replace(old, "  reasoning_level?: string | null;" + nl + "  sovereign_window?: SovereignWindow | null;" + nl
    + "  opencode_go_in_auto?: boolean;" + nl + "}", 1)
io.open(t, "w", encoding="utf-8", newline="").write(raw)
print("types: flag")

# ---- useAsk.ts ----
u = r"src\hooks\useAsk.ts"
lines, nl = load(u)
i = find(lines, "  setReasoningLevel: (level: string) => Promise<void>;")
lines[i + 1:i + 1] = [
    "  connectOpencodeGo: (key: string) => Promise<boolean>;",
    "  disconnectOpencodeGo: () => Promise<void>;",
    "  setOpencodeGoAuto: (enabled: boolean) => Promise<void>;",
]
j = find(lines, "  const setModelSelection = useCallback(")
impl = '''  const connectOpencodeGo = useCallback(async (key: string) => {
    try {
      // Verify-before-store runs backend-side; rejection throws and stores
      // nothing. Resolves true only when the Go subscription was confirmed.
      const s = (await invoke("ask_connect_opencode_go", { key })) as AskStatus;
      setStatus(s);
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  }, []);

  const disconnectOpencodeGo = useCallback(async () => {
    try {
      const s = (await invoke("ask_disconnect_opencode_go")) as AskStatus;
      setStatus(s);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const setOpencodeGoAuto = useCallback(async (enabled: boolean) => {
    try {
      await invoke("ask_set_opencode_go_auto", { enabled });
      const s = (await invoke("ask_status")) as AskStatus;
      setStatus(s);
    } catch (e) {
      setError(String(e));
    }
  }, []);

'''.split("\n")
lines[j:j] = impl
k = find(lines, "    setReasoningLevel,")
lines[k + 1:k + 1] = ["    connectOpencodeGo,", "    disconnectOpencodeGo,", "    setOpencodeGoAuto,"]
save(u, lines, nl)
print("useAsk: methods")

# ---- ModelPicker.tsx ----
m = r"src\screens\ModelPicker.tsx"
raw = io.open(m, encoding="utf-8", errors="replace", newline="").read()
assert '"openrouter-direct": "OpenRouter",' in raw
raw = raw.replace('"openrouter-direct": "OpenRouter",',
    '"openrouter-direct": "OpenRouter",' + ("\r\n" if "\r\n" in raw[:4000] else "\n") + '  "opencode-go": "OpenCode Go",', 1)
io.open(m, "w", encoding="utf-8", newline="").write(raw)
print("ModelPicker: name")
