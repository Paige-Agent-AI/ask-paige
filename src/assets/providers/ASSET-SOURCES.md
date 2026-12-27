# Provider asset provenance

- opencode.png - fetched 2026-12-27 from https://opencode.ai/apple-touch-icon.png (1,541 bytes).
  Bundled so the desktop never remote-loads imagery (CSP + privacy). Used solely to identify
  the OpenCode Go connection in Models & Connections; trademarks remain the companies' property.
- omniroute.png / openrouter-*.svg / linear.svg / supabase.svg / github.svg - pre-existing
  project assets (prior provenance in their original commits).
- Runtime connector icons (MCP servers) are NOT bundled assets: they are discovered per
  connection from the server's own favicon at connect time (backend fetch, cached as data,
  never re-fetched by the webview) and fall back to a derived monogram when unavailable.
