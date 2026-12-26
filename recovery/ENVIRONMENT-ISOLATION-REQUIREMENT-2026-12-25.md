# Structural Environment Isolation Requirement (SEIR) — v0.1 draft for Codex coordination

**Origin:** 2026-12-25 live-config incident (Dev lane): an ordinary in-process unit
test, missing the established test-scoping preamble, wrote to the Owner's real
`%APPDATA%\paige-desktop\gateways.json`. Backup/auto-recover shipped same cycle,
but Owner direction 2026-12-25 is explicit: **backup and recovery are necessary,
not sufficient — prevention must be structural.**

**Applies to:** every PAIGE product surface with persistent state — gateway
configs/credentials (Vault/DPAPI), Memory, Knowledge, Work/ledger, Evals corpora,
release custody, and (Cloud) live databases/queues. Owner decision 2026-12-25
corrects the earlier "OpenRouter re-entry" note: **no automatic restoration of
external inference credentials; historical configuration preserved without
silently reactivating external inference** — see §F.

---

## A. Principle

Process-global mutable resources (config directories, key stores, databases)
are **unreachable by default from test and experimental code paths**. Access is
not "remember to scope"; it is structurally impossible without an explicit,
typed, auditable grant. Convention-based safety (the current
`PAIGE_TEST_CONFIG_DIR` pattern) failed once and must be retired as the primary
control.

## B. Desktop (Rust/Tauri) — implementable now

1. **Prod config root is non-discoverable from test builds.**
   `config_dir()` resolves the live root only when `#[cfg(not(test))]`.
   Under `#[cfg(test)]` the resolver returns an error unless an
   `IsolationGrant` is present — so a missing preamble FAILS LOUD
   instead of writing to the real directory.
2. **Typed grant instead of ambient env var.**
   Introduce `secrets::IsolationGrant` — a zero-sized token constructible only
   inside the test-scoping helper (`scoped(tag) -> (Grant, Guard)`). All
   mutating `GatewayConfig`/state methods take `&IsolationGrant`.
   The helper sets the test dir AND returns a guard that restores on drop.
   The old set_var pattern becomes a compile error for writers.
3. **Vault boundary (DPAPI).**
   `dpapi_unprotect` is never called from `#[cfg(test)]` code (gate with a
   debug_assert + test-only panic shim); qualification of key round-trips moves
   to the existing CDP acceptance harness (out-of-process, test profile), reusing
   the Harness receipt machinery so every credential-touching run is evidenced.
4. **Process isolation for release-path checks.**
   Anything that must exercise the real config format runs as a subprocess with
   an isolated APPDATA (the harness already does this) — never in-suite.

## C. Harness/execution governance reuse (no parallel system)

- The existing **Harness** (fixture runner, out-of-process CDP loop, verdicts.json)
  is the ONLY sanctioned environment that touches live-shaped persistent state;
  it operates exclusively under a dedicated `PAIGE_TEST_CONFIG_DIR` + separate
  WebView2 user-data folder, and writes its receipts to the custody folder.
- **Vault** (DPAPI protection layer) keeps custody of key material semantics;
  SEIR changes reachability, not the protection format. No new secret store.
- **X-gates stay host-enforced** (sandbox/egress/approval) and additionally the
  test runner process gets a WRITE-DENY ACE on the live config directory in the
  qualified harness profile (Windows DACL — already-proven pattern from the DPAPI
  + ACL work at milestone 4): even a buggy test cannot write the live root.

## D. Cloud / shared-services parity (Codex to coordinate owners)

- Unit/integration tests run against **ephemeral, namespaced resources**
  (local Postgres/containers per run; never the pilot DB) — the same grant
  discipline expressed via the canonical harness config, not env-var convention.
- Memory/Knowledge/Work writes in experiments go through a **sandbox tenant
  namespace**; production namespaces are ACL-bound to the serving principal.
- Evals fixtures (FND-05) carry the same rule: corpus registration writes to
  the eval store, never to live user data.

## E. Verification & regression

- New structural tests: (1) a deliberately unscoped writer test must FAIL under
  `cargo test` (compile error or loud panic); (2) DACL probe: attempt a write to
  the live config root from a harness child process → EXPECT_ACCESS_DENIED;
  (3) harness receipt proves zero writes to live paths across the full matrix.
- Release acceptance gains one criterion: SEIR green before any candidate tag.

## F. Sovereignty reconciliation (replaces the incident-post's step 2)

- OpenRouter: the key blob was lost with the config. **Do not prompt or automate
  re-entry.** Historical posture is preserved as "configured endpoint, absent
  key" → the app shows honest `Key needed`; it cannot and must not silently
  reactivate external inference. Whether any authorized dependency genuinely
  requires the OpenRouter route returns is a sovereignty-policy question for
  Owner/Codex (Section 9/13 of BICES), decided deliberately, not by default.
- OmniRoute (local, owner-operated) is NOT external inference and re-entry there
  stays a plain continuity task.
- Sovereign (PAIGE node) re-entry is sovereignty-preserving and stays the primary
  restoration path via the quickstart.

## G. Open decisions for Codex

1. Ownership split: Desktop SEIR implementation is Desktop lane (this repo);
   Cloud/shared-service equivalents need owner sign-off per product record.
2. Grant-type ergonomics: per-method `&Grant` vs a scoped thread-local guard —
   recommend per-method for writers, guard for readers.
3. Whether the DACL write-deny is shipped to end users (default ON, repairable)
   or harness-profile only — recommend shipped: defense in depth, cheap to verify.
4. Retirement checklist for the ambient-env-var pattern once SEIR lands.

Draft prepared by the Desktop line, 2026-12-25. Not a competing governance system:
it amends existing acceptance criteria (E) and product records through current custody.
