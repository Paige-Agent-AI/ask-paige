# Ask PAIGE — Execution Architecture Simplification & Conversational Connection Record (2026-12-09)

Durable engineering record (Ask PAIGE / shared Connections-Trust-Harness capability). Source-grounded against `feat/intelligence-baseline` (`b6025f4` at time of record). Not a competing shared engine; preserves original PAIGE Work/Trust/Harness/Rail/Model Fabric/Connections/Knowledge/Memory/Intelligence authority.

## Source-grounded assessment (current)

- **PAIGE-differentiated (keep):** Plan-vs-Build gating + per-tool approval/risk confirmation + execution receipts (`ask.rs` tool dispatch -> `terminal::classify_command`/`run_to_completion`); scoped workspace roots (`terminal.rs` validate_cwd / `scope.rs`); DPAPI-protected MCP config + OAuth refresh/reconnect (`mcp.rs` protect/unprotect); managed provider routes/definitions; GitHub result verification + repo binding for the stdio single-repo path (`mcp.rs` GitHubResult, `connected_tools.rs` bind_github_repository); model routing/orchestration/memory.
- **Limitations / duplication (causes source edits per capability):** (1) Execution is a fixed allowlisted command universe (`terminal.rs` `ALLOWED_COMMANDS` + bespoke git read-only classifier) so ordinary tools (`gh`, general git flows, pwsh/bash patterns, language toolchains) require app-source changes. (2) MCP is “connect any server” but “expose only hand-coded per-service tools” (`connected_tools.rs` static tool sets; `mcp.rs` `ProviderRoute::definitions()` filters live `tools/list` against that static set; `ask.rs` dispatches by hardcoded `linear_/supabase_/github_` prefixes and provider special-cases). Connecting a qualified MCP server does not yield its capability surface. (3) Provider-specific probe/readiness/binding logic baked into core (valuable for safety today, but couples connection to bespoke code). (4) No runtime capability-selection layer beyond static local+managed subset.

## Owner refinements (binding for this path)

1. **No mandatory capability-preference hierarchy.** PAIGE dynamically selects the strongest qualified pathway per objective given authorization, suitability, reliability, performance, cost and risk (MCP / CLI / API / browser / other are candidates, not a fixed ladder).
2. **General-purpose execution security > directory checks/denylists.** Qualify filesystem, process, subprocess, network, credential, resource, cancellation and authority boundaries; enable ordinary developer tooling without unnecessary source changes. (Engineering autonomy on method.)
3. **Dynamic MCP discovery != authority.** External tool annotations are discovery signals only. PAIGE-owned policy evaluation, qualified provider identity, current resource authorization, protected credentials, consequential-operation controls and verified outcomes remain authoritative. No automatic execution authority from discovery.
4. **Intent-driven execution.** Plan/Build remain optional explicit supervision controls; progressively recognize investigation/planning/implementation/consequential intent. Avoid unnecessary manual mode changes when existing authorization already permits the operation. Do not remove protective controls before replacements are qualified.
5. **Conversational connection intelligence (universal).** Missing capability -> evaluate authorized alternatives -> present secure in-conversation authorization (protected credential entry, never in transcript/context/logs) -> disclose permissions/resource scope -> customer authorizes -> verify + persist/renew/recover -> resume original objective. Models & Connections remains optional central manager. GitHub = initial Customer Zero qualification only, not a GitHub-specific permanent architecture.
6. **Continuity/governance.** Cloud-first, Desktop-optional; one authoritative PAIGE architecture; technology sovereignty (control + replaceability, not reinvention); preserve source custody, financial/inference/security/release authority; RIA/Codex review unavailable.

## Reusable technology candidates (evaluate/adapt/embed behind PAIGE interfaces)

- Spec-compliant MCP client (stdio + streamable HTTP + OAuth/device) for transport; keep PAIGE DPAPI vault, connection registry, approval/receipt wrapper. (Reference: official MCP SDKs / OpenCode MCP shape; confirm license/sovereignty per component.)
- Dynamic tool exposure from live `tools/list` (schema + readOnly/destructive hints) behind a generic namespaced MCP call, filtered by a PAIGE policy manifest (risk tier/read-vs-write/data-class; default-deny destructive; approval for write/privileged). Retire per-provider tool enums except optional policy overlays.
- Policy-governed scoped command execution (workspace-jail + process/resource/network/credential/cancellation/authority boundaries + risk rules) so standard `git/gh/rg/node/python/pwsh/bash` work without source edits; Plan/Build + confirmations preserved until replacements qualified.
- Capability router that selects the strongest qualified pathway per objective (authorization/suitability/reliability/performance/cost/risk) with verified fallback — no fixed hierarchy.
- Reuse standard developer tooling/OS toolchain and qualified harness components where license/maintainability/sovereignty allow; keep replaceable adapters.

## Incremental path (preserve functioning capabilities; prove each milestone)

1. **Now (done/in place):** remote GitHub MCP PAT connection, repo-optional + read-only qualified (`d3a39d1`,`073d687`), protected Connections PAT field (`b6025f4`), installed build verified (`946026F2…`). Live Customer Zero (get_me + repo discovery + read source/branches/commits/PRs/actions on authorized PAIGE repo; out-of-scope denied; restart recovery) gated only on Owner-supplied read-only fine-grained PAT via protected UI.
2. **Next:** generic dynamic MCP tool exposure from `tools/list` (policy-gated; PAIGE-owned authority) proven on GitHub remote; remove per-tool source wiring bottleneck while keeping verification/receipt overlay.
3. **Then:** policy-governed scoped executor for standard dev tooling (no source edits per command) + capability router (strongest-qualified, not fixed order) + verified fallback.
4. **Then:** in-conversation connection card/flow (generic, GitHub-first) that resumes the original objective; unify local/remote MCP connection model.

## Qualification evidence (this milestone)

- `cargo test --lib` 174 passed; `tsc --noEmit` clean. Windows installer `946026F2607B018513BC2D2809559B144E323FF41EE5C95EAD43777FD37BEEA8` installed; native adapter verified (`ask_status` real). No secrets in chat/logs; PAT DPAPI-protected; RIA/Codex review unavailable.
