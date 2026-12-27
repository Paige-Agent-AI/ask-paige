import io, os, shutil

os.remove(r"src\assets\providers\opencode.ico")
with io.open(r"src\assets\providers\ASSET-SOURCES.md", "w", encoding="utf-8", newline="") as f:
    f.write("# Provider asset provenance\r\n"
"\r\n"
"- opencode.png - fetched 2026-12-27 from https://opencode.ai/apple-touch-icon.png (1,541 bytes).\r\n"
"  Bundled so the desktop never remote-loads imagery (CSP + privacy). Used solely to identify\r\n"
"  the OpenCode Go connection in Models & Connections; trademarks remain the companies' property.\r\n"
"- omniroute.png / openrouter-*.svg / linear.svg / supabase.svg / github.svg - pre-existing\r\n"
"  project assets (prior provenance in their original commits).\r\n"
"- Runtime connector icons (MCP servers) are NOT bundled assets: they are discovered per\r\n"
"  connection from the server's own favicon at connect time (backend fetch, cached as data,\r\n"
"  never re-fetched by the webview) and fall back to a derived monogram when unavailable.\r\n")
print("provenance written")
