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

# 1) types/mcp.ts
p = r"src\types\mcp.ts"
lines, nl = load(p)
i = find(lines, 'export type OAuthProvider = "linear"')
lines[i] = 'export type OAuthProvider = "linear" | "supabase" | "github" | "notion" | "paige" | "gmail" | "drive";'
save(p, lines, nl)
print("types ok")

# 2) useMcp.ts: setGoogleClient
p = r"src\hooks\useMcp.ts"
lines, nl = load(p)
i = find(lines, "  cancelSignIn: () => invoke<void>(\"mcp_oauth_cancel\"),")
lines[i:i] = [
    "  setGoogleClient: (clientId: string) => Promise<void>;",
]
# interface UseMcpResult location: find the return object instead - safer: locate impl end
j = find(lines, "cancelSignIn: () => invoke<void>(\"mcp_oauth_cancel\"),", i + 1) if any("cancelSignIn: () =>" in l for l in lines[i + 1:]) else None
# add method to returned object near refresh definition
k = find(lines, "const cancelSignIn = useCallback")
lines[k:k] = [
    "  const setGoogleClient = useCallback(async (clientId: string) => {",
    "    await invoke(\"mcp_google_client\", { clientId });",
    "    await refresh().catch(() => undefined);",
    "  }, [refresh]);",
    "",
]
save(p, lines, nl)
print("useMcp: method body added (interface line may need placement fix - verify via tsc)")

# 3) ModelsConnections: imports + presets + ProviderSignIn google branch
p = r"src\screens\ModelsConnections.tsx"
lines, nl = load(p)
i = find(lines, 'import omniMark from "../assets/providers/omniroute.png";')
lines[i:i] = [
    'import gmailMark from "../assets/providers/gmail_2020q4_48dp.png";',
    'import driveMark from "../assets/providers/drive_2020q4_48dp.png";',
]
j = find(lines, '  { id: "notion", name: "Notion"')
lines[j:j] = [
    '  { id: "gmail", name: "Gmail", mark: gmailMark, description: "Search, read and draft email through your own Gmail." },',
    '  { id: "drive", name: "Google Drive", mark: driveMark, description: "Search and read the files in your own Drive." },',
]
# ProviderSignIn: google help + client id input + pre-save
k = find(lines, "      {provider === \"notion\" && <p className=\"connection-help\">")
google_ui = '''      {(provider === "gmail" || provider === "drive") && <>
        <p className="connection-help">One free Google client powers both Gmail and Drive. In Google Cloud
          Console create a Desktop app OAuth client (Personal mode is one click) and add this authorized
          redirect URI: <code>http://127.0.0.1:8717/oauth/paige</code></p>
        {!id && (
          <label>Google OAuth client id<input name="gclient" placeholder="000000-abcdefghijklmnopqrstuvwxyz.apps.googleusercontent.com" /></label>
        )}
      </>}
'''.split("\n")
lines[k:k] = google_ui
m = find(lines, "    const pat = String(new FormData(form).get(\"pat\") ?? \"\").trim();")
lines[m + 1:m + 1] = [
    "    const gclient = String(new FormData(form).get(\"gclient\") ?? \"\").trim();",
]
n = find(lines, "      const connection = provider === \"github\" && pat")
lines[n:n] = [
    "      if (gclient && (provider === \"gmail\" || provider === \"drive\")) {",
    "        await mcp.setGoogleClient(gclient);",
    "      }",
]
save(p, lines, nl)
print("ModelsConnections: presets + sign-in ui")

# 4) provenance append
p = r"src\assets\providers\ASSET-SOURCES.md"
raw = io.open(p, encoding="utf-8", errors="replace").read()
raw += ("- gmail_2020q4_48dp.png / drive_2020q4_48dp.png - fetched 2026-12-27 from Google's official\r\n"
        "  gstatic branding CDN (product/2x). Bundled for offline identification only.\r\n")
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("provenance updated")
