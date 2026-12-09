# GitHub MCP connection architecture: comparison and recommendation

Customer Zero friction: Ask PAIGE requires manually entering one repository when establishing
the GitHub MCP connection, unlike OAuth-based integrations. Root cause is our own managed
connection architecture, not a GitHub requirement.

## Current architecture (source-grounded)

- `mcp.rs` `mcp_github_oauth` requires a `repository` (owner/name) and builds a **Stdio**
  transport (`github_repository: Some(repo)`) around the bundled `github-mcp-server.exe`.
- `connected_tools.rs` `bind_github_repository` injects `owner`/`repo` into every tool call,
  so the connection is hard-scoped to one repository.
- `github_mcp.rs` starts the server with `--oauth-scopes repo` and a `--tools` allowlist, and
  the token is obtained through a one-time `SignIn` flow that is **not persisted** — so the
  connection is not auto-reconnected on restart (`remote_oauth()` returns `None` for GitHub,
  and `reconnect_saved_oauth` skips it).

Three consequences: manual repo entry, single-repo scope, and no reconnect.

## Option comparison

| Option | Auth | Repo at auth? | Multi-repo? | Reconnect? | Custody / notes |
|---|---|---|---|---|---|
| Local stdio MCP (current) | One-time sign-in (ephemeral token) | **Required** | No (single-repo binding) | No | Native; working, keep |
| **Remote MCP + OAuth** (`https://api.githubcopilot.com/mcp/`) | OAuth 2.1 + PKCE | No | Yes (token scope) | Yes (`remote_oauth` auto-reconnect) | Requires a **GitHub Copilot license** for OAuth; OAuth app registration is a Trust credential |
| **Remote MCP + PAT** (same endpoint, `Authorization: Bearer <PAT>`) | Fine-grained PAT | No | Yes (PAT scope) | Yes (persisted, dpapi-encrypted) | Native-implementable; owner supplies PAT; no Copilot license required |
| GitHub App installation token | App OAuth (per-org) | No | Yes | Yes | Not supported by the remote MCP server today; Trust-level |
| Direct GitHub REST/GraphQL integration | OAuth/PAT | No | Yes | Yes | New provider adapter; highest effort; only if MCP is insufficient |

The official remote endpoint is GitHub's fully hosted, always-current MCP server (MIT),
speaks streamable HTTP, and exposes toolsets (`repos`, `issues`, `pull_requests`, `git`,
`actions`, `code_security`, …) selectable by URL path (`/mcp/x/repos`) or headers
(`X-MCP-Toolsets`, `X-MCP-Readonly`, `X-MCP-Lockdown`). Its read tools are repository-scoped
by per-tool `owner`/`repo` arguments, not by a connection-level binding — so multi-repository
work is the default and repository restriction becomes an optional control.

## Recommendation

Adopt the **remote GitHub MCP** as the primary managed connection, in two staged auth paths:

1. **PAT (native, no new credential registration)** — a `Remote` transport at
   `https://api.githubcopilot.com/mcp/` with `Authorization: Bearer <fine-grained PAT>`,
   stored dpapi-encrypted. Resolves all three limitations and is independently implementable.
2. **OAuth (preferred UX, Trust dependency)** — add GitHub to `remote_oauth()` via a
   registered GitHub OAuth app; gives one-click sign-in and refresh-based auto-reconnect,
   but requires a GitHub Copilot license and a Trust-owned app registration.

Keep the local stdio path available (offline/Enterprise and where a single-repo, explicit-scope
connection is preferred). Preserve the existing functioning stdio integration during the
transition.

## Separation of concerns (auth vs scope vs execution vs approval)

- **Provider authentication** — OAuth or PAT, establishes *who* and the *granted scopes*.
- **Repository authorization / discovery** — list repositories the credential can see; let the
  model select `owner`/`repo` per objective from that discovered set (new read-only tool:
  `search_repositories` / repo listing, already in the allowlist expansion).
- **Task execution authority** — the tool itself enforces the credential's scope; no PAIGE
  connection-level single-repo binding is required.
- **Consequential operation approval** — write/PR/merge tools remain gated by the existing
  native approval flow (`Tool::write` + `requires_approval`).

Repository selection/restriction stays available as an explicit customer control (a "pin this
repository" scope), but is no longer a connection prerequisite.

## Implementation plan (exact, custody-split)

Native Ask PAIGE (ANT-170) — no credential registration:
1. `connected_tools.rs`: add a `Remote` GitHub transport path; drop the mandatory
   `github_repository` for remote connections (keep it for stdio).
2. `mcp.rs`: accept GitHub as a `Remote { url, auth_header }` connection; route remote GitHub
   through the existing `RemoteTransport` (streamable HTTP) with `X-MCP-Toolsets`/`X-MCP-Readonly`
   headers selecting the read toolsets; add GitHub-remote to `reconnect_saved_oauth`.
3. `provider_oauth.rs` + `connected_tools.rs`: add GitHub to `remote_oauth()` behind a Trust-
   supplied OAuth app (this is the only Trust-owned step).

Trust / Credentials (blocking dependency): register a GitHub OAuth app (client id/secret),
choose scopes (least privilege: `repo` read, `read:org`), and confirm the Copilot-license
requirement for the OAuth path. Until then the PAT path is the independently eligible lane.

## Evidence / validation

- Endpoint reachable: `GET https://api.githubcopilot.com/mcp/_ping` → 200.
- Tool surface verified against the remote server's toolsets and the bundled local v2.2.0
  `list-scopes` (used for the 15 read tools already added).
- No live OAuth/PAT credential was obtained during this research; the remote path is not yet
  activated in-tree. Exact-source + runtime qualification of the PAT path is the next
  independently testable step once the owner supplies a fine-grained PAT.
