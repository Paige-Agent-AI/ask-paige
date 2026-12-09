# Customer Zero defect: test-environment isolation and project authorization display

Confirmed during live evaluation. The owner's installed Ask PAIGE displayed a test
conversation ("Verify the verified Git commit fixture") with `harness/alpha-coder
(test-harness)` attribution, an actual-looking commit, and a `git-repo` project entry with
"Pinned project — Access needed" alongside "git-repo — Full access".

## Root cause (confirmed)

The deterministic test harnesses isolated the WebView2 browser profile but **not** the
application's file-based configuration directory. Ask PAIGE persists its state to
`%APPDATA%\paige-desktop\` (chats.json, projects.json, mcp.json, gateways.json, scope.json)
via `secrets::config_dir()`. The runtime test (`test-ask-runtime.mjs`) and the deterministic
eval (`eval-intelligence.mjs`) launched the test binary with `WEBVIEW2_USER_DATA_FOLDER`
only, so their `persist_chat`, `chat_new`, `chat_pin_workspace`, and `project_grant` calls
wrote test conversations and project grants into the same store the installed app reads.

This is why the installed app showed a test conversation attributed to the test-only
`harness/alpha-coder (test-harness)` route (not the owner's GPT-5.4 selection), and why the
model inspected an unrelated local `math.js` fixture — a test grant and fixtures were present
in the ordinary profile.

## Fix (this increment)

- `test-ask-runtime.mjs` and `eval-intelligence.mjs` now set `PAIGE_TEST_CONFIG_DIR` to a
  dedicated directory under `paige-desktop-lab`, fully isolating chats/projects/mcp/scope/
  gateways in BOTH the deterministic and the opt-in live lane. The live lane supplies its
  inference credential via `PAIGE_OPENROUTER_KEY` (honored only by the `insecure-test-bypass`
  build), never from the owner's stored configuration, so no test activity reads or writes the
  owner's ordinary profile.
- The credential is read once and immediately removed from the process environment, so no
  child process (terminal engine, git, GitHub MCP) can inherit it; the test harness gateway
  also strips it. The production build ignores `PAIGE_OPENROUTER_KEY` entirely.
- The engineering fixture uses a fresh `mkdtemp` directory per run so it never collides with
  a directory the installed app may hold open (the prior fixed `git-repo` path caused an
  `EPERM` on cleanup once the owner's app referenced it).

No customer data was deleted during this investigation. The previously leaked test entries
(the test conversation and the `git-repo` project) remain in the ordinary profile and are
listed here so the owner can review or remove them under their own authority.

## Secondary: "Pinned project — Access needed" vs "git-repo — Full access"

Two distinct authorization notions are displayed together:

- The persisted project grant (projects.json) is remembered and shows "Full access".
- The active broker session grant is session-scoped and is gone after restart, so a pinned
  chat reports "Access needed" until the folder is re-authorized.

The leaked `git-repo` grant made this inconsistency visible. It is a real display
consistency gap (remembered vs currently-authorized scopes), not only a test artifact. It
remains open for the Connections/UX lane: the project list should distinguish a remembered
grant from the currently-authorized session, and a pinned chat should name the exact
re-authorization step.

## Distinction

The `harness/alpha-coder (test-harness)` attribution is historical test data from the
deterministic lane; it is unrelated to the owner's currently selected GPT-5.4 model. The
deterministic lane asserts structural correctness only; genuine model intelligence is
measured separately in the live lane against the real selected model.
