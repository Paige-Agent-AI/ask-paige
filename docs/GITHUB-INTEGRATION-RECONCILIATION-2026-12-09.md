# GitHub integration reconciliation & Connections receiving contract

Source-grounded reconciliation of the Coordinator's seven findings against this tree
(branch `feat/intelligence-baseline`). All seven are confirmed accurate as of this commit.

## Findings confirmed

| # | Finding | Location (this tree) | Status |
|---|---|---|---|
| 1 | GitHub tools limited to `list_issues`, `issue_read`, `issue_write`, `add_issue_comment` | `connected_tools.rs:72-89` | Confirmed |
| 2 | That list is passed to the bundled GitHub MCP server | `github_mcp.rs:36-70` (`--tools <4>`); `--oauth-scopes repo` | Confirmed |
| 3 | GitHub excluded from `remote_oauth()` | `connected_tools.rs:121-128` (`Self::GitHub => None`) | Confirmed |
| 4 | Startup reconnect limited to `remote_oauth()` services | `mcp.rs:2311-2326` (`reconnect_saved_oauth` filters on `remote_oauth`) | Confirmed — GitHub (stdio) is never auto-reconnected |
| 5 | Only ready connections exposed; ambiguous multi-ready silently dropped | `mcp.rs:2034-2067` (`provider_routes` returns `None` on a second ready connection) | Confirmed |
| 6 | One selected repository per managed GitHub connection | `connected_tools.rs:205-237` (`bind_github_repository`) + `McpTransport::Stdio.github_repository` | Confirmed |
| 7 | Ask loop lacks capability discovery / connection diagnostics | `ask.rs` system prompt | Addressed below (Ask-owned) |

## Ownership split

- **Finding 7 is Ask-owned** and is implemented in this increment: `mcp::connection_context`
  injects an accurate per-service status line (Linear / Supabase / GitHub / Notion — state,
  scope, and a recovery hint) into the Ask system prompt. The model now answers "is GitHub
  configured and operational?" from evidence. Demonstrated deterministically: the test app's
  context reads `GitHub: not connected (Paige-Agent-AI/ask-paige) — connect it in Models &
  Connections`, and live the same line makes the stdio-connection gap (finding 4) visible to
  the model instead of it speculating that "GitHub tools might become available later".
  Evidence: `eval-intelligence.mjs` case 9a; `mcp::tests::connection_context_reports_state_and_scope_without_credentials`.
- **Findings 1-6 are Connections / MCP owned** (tool surface, OAuth/reconnect policy,
  repository scoping, ambiguous-connection surfacing). They are prepared as a receiving
  contract below, not implemented here, to avoid a competing connection engine.

## Receiving contract for Connections / MCP

1. **Expand the GitHub tool allowlist** in `connected_tools.rs` to the read-first engineering
   set the GitHub MCP server already supports: `get_file_contents`, `list_commits`,
   `list_branches`, `list_pull_requests`, `get_pull_request`, `list_pull_request_comments`,
   `list_pull_request_reviews`, `search_code`, `search_repositories`, plus write tools
   (`create_branch`, `create_or_update_file`, `push_files`, `create_pull_request`,
   `update_pull_request`) — each write tool marked `writes: true` so the existing native
   approval gate applies. Keep the repo-scoping bind (`bind_github_repository`) intact for
   every tool, so no expanded tool escapes the selected repository.
2. **Restore GitHub session continuity.** `reconnect_saved_oauth` reconnects only
   `remote_oauth()` services. GitHub is a stdio connection, so either add a stdio-specific
   auto-reconnect path keyed on the saved GitHub registration, or reconsider whether GitHub
   should flow through `remote_oauth()`. Without this, GitHub is `not connected` after every
   restart until the owner re-opens Connections.
3. **Multi-repository support.** The single `github_repository` field limits one connection to
   one repo. To support PAIGE-org engineering across repositories, either allow multiple
   scoped GitHub connections or add an owner-authorized repository picker; preserve
   least-privilege and per-repo isolation.
4. **Surface ambiguous ready connections.** `provider_routes` silently drops a service when a
   second connection is also `ready`. It should record the ambiguity (for the model to
   surface as a diagnostic) rather than vanish the service.
5. **Scope review.** `--oauth-scopes repo` grants full-repo access while the allowlist exposes
   only four issue tools. Once the tool set expands, revisit the token scope so the granted
   authority matches the exposed tools.

## Boundaries preserved

No tool was enabled, no scope broadened, no credential changed, and no repository restriction
weakened in this increment. The only change is that the model now *reports* connection state
accurately; the connections themselves and their tools remain under Connections/MCP custody.
