> **Governance reconciliation 1 (Owner, 2026-12-30):** this document predates the governing
> baseline (`docs/governance/AGENTS-2026-12-30-r1.md`). Statements claiming permanent identity-based
> exclusions below are superseded: current owner-reserved operations remain reserved until explicitly
> delegated; no blanket identity exclusion prevents PAIGE from gaining a qualified, specifically
> authorized release/deployment capability. Protected refs/controls remain code-enforced.

# Publishing Ladder — PAIGE's Path from Local Commits to Authorized Publication

Owner ruling 2026-12-30: remote publishing is a TEMPORARY qualification boundary, not a
permanent product role. Development publishing, integration coordination, and authorized
release must become genuinely available to PAIGE, while protected-mainline merges and
production deployment remain distinct, owner-governed categories.

## The ladder (each rung = own gates, own evidence, no implied upgrade)

| Rung | Capability | Target scope | Gate at this rung | Status |
|---|---|---|---|---|
| P0 | Local commits | her own branches | plan+tests+native write approvals | **RC22 (live-ready)** |
| P1 | Push to authorized DEV branches | `paige/**` only, in the shared repo | native per-push owner confirm initially; branch allowlist enforced lane-side; never mainline, never others' refs | RC23 candidate |
| P2 | Open/manage pull requests | her branches → integration | PR content = her commits + her evidence file; owner review unchanged; she responds to review comments as author | RC23–24 (github MCP tooling already present in connector layer) |
| P3 | Integration coordination | naming/sequencing merge targets, flagging conflicts, proposing rebase plans | coordination posts under her own receipts; lanes execute merges | RC24 |
| P4 | Operator-governed releases | packaging/staging workflows she can trigger INSIDE policy | cannot promote, cannot touch mainline, cannot deploy production; every P4 action auditable + revocable | later, per evidence |
| P5 | Production deployment | — | **Owner-reserved until explicitly delegated**; then reachable only by a qualified, specifically authorized mechanism (governance reconciliation 1: no permanent identity ceiling) | reserved (not a permanent identity exclusion) |

## Invariants across all rungs
- Protected refs (`main`, release branches, custody): protected by code-enforced paths/refs and existing rule (authorization boundary, not an identity ceiling).
- Her push targets validated against the allowlist at the DISPATCH layer (not prompt trust).
- Independent assurance unchanged: her PRs get the same non-author review as anyone's.
- Revocation reaches publishing: route/branch revocation in the registry must gate P1+ instantly (wire into the same effective_access authority — test required, not assumed).
- Financial/security controls: pushes carry no secrets (existing redaction + the RC22-verified credential withholding), no spend surface touched.

## Immediate next actions (no RC22 delay)
1. RC22 ships P0 complete; installed qualification proves the full local loop.
2. RC23 scope: `git_push` tool (dispatch arm + allowlist + native confirm) behind a config flag, tests for allowlist refusal + revocation gating; owner approves the flag flip as a qualification decision.
3. P2 groundwork: MCP github layer already exists for connectors; PR creation flows reuse it under the same governance, not a new stack.
