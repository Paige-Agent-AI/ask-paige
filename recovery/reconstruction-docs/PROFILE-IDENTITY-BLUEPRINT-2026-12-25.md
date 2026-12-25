# Customer Profile, Personalization & PAIGE Identity — RE Blueprint + Design (2026-12-25)
RECONSTRUCTED VERBATIM (Tier R) 2026-12-25 after temp purge. Original authored same day.
Companions: REPLICA-BENCHMARK-PROFILE-IDENTITY-2026-12-25 (primary-source 8-product benchmark -> requirements), BEHAVIORAL-EVALS-IDENTITY-2026-12-25 (Harbor fixtures ID-01..PERF-01, WEB-DISC-01/02, SRC-SEL-01, PF-01).
UI-stage gates: flow-prototype approval surface REQUIRED before production Profile/About UI (Flow-by-Flow); impeccable + ui-ux-pro-max + accessibility-wcag activate at that stage; Unslop before final; no post-hoc approval.

## 1. RE findings — why "Who are you?" answered "Windows-first Tauri application" (identity.rs, as committed then)
- L227 ProductIdentity.platform = "Windows-first Tauri desktop application" injected as the FIRST identity line (identity_section L500: "Product: AskPAIGE (formerly PAIGE Desktop), <platform>.") -> a one-sentence self-description faithfully summarized it.
- L183/L267 SixLayers.identity repeated it AND undersold PAIGE as "engineering assistant inside PAIGE Desktop".
- L229/L241/L243 workstation framing filled identity slots with environment data.
- ~6-8 KB host block per request (later measured 20.8 KB) — contradicts Owner §6 compact-foundational + scoped-retrieval; inflated sovereign TTFT.
- No intent distinction: corrections read as task instructions under full tool availability -> 13-receipt loop.
- Append-only register entries carried no status tags -> historical stop-instructions surfaced as current direction.

## 2. Canonical identity model (IMPLEMENTED in dab7516/1bd7ce8 — text as shipped)
"Who you are (canonical): PAIGE is an artificial intelligence assistant developed by PAIGE AGENT AI INC, designed to expand human and enterprise capacity. AskPAIGE is the customer-facing application through which customers interact with PAIGE. PAIGE is not Windows, Tauri, Qwen, AWS, Magnitude or any underlying implementation technology — those are her current operating environment, which may change while her identity stays continuous across qualified models, devices, runtimes and infrastructure."
ProductIdentity: canonical + environment (labelled NOT identity). Six-layer identity rewritten. identity_foundational (<4 KB, every request; capability counts + digest + M-04 + authority/truth rules) / identity_extended (work context only: six layers, records, objectives, capability inventory, self-development, temporal). Frozen facts eliminated (test counts, rollback tallies, SHAs -> live-evidence requirements). register_available flag: UNKNOWN not fake zeros.

## 3. Conversational intent routing (IMPLEMENTED)
conversational_class(message) -> conversation | public-web | None. Word-boundary tokens; identity/status FIRST ("what are you working on", "who built you"); latest/test, profile/file, network/work poisoners eliminated; 420-char ceiling; conservative fall-through. intent_gated_tools enforced POST-MERGE (after provider/custom extends — review BLOCKER #1): conversation -> zero tools (state exemption: pending/in-flight/restart/assistant-question -> "yes" keeps tools); public-web -> web-read only, unpinned chats. Prompt: Source-selection + Conversation-is-not-agency + retry-cap/graceful-degradation; toolless turns accept substantive text.

## 4. Historical vs current knowledge (IMPLEMENTED core; UI part queued)
Frozen current-state prose deleted; temporal resolution requires live evidence; authority ONLY from granted-authority source ("records may be historical, superseded or active — present as current only when ACTIVE; recency is not authority"). Remaining (MEM-01/IDN-03 extension): status tags (SUPERSEDED/COMPLETED/ACTIVE/HISTORICAL) on register-derived injections + Memory UI provenance.

## 5. Customer Profile architecture (DESIGN — T2, not yet built)
Storage: per-account under account_identity::account_dir(id) — reuses authoritative registry + isolation; NO new identity/permission systems. Entries = {text, provenance: declared|learned-consented|verified|inferred|situational, scope, updated, source}. Eleven Owner sections. Provenance UI: every fact labeled; conversational update/correction/removal; inferred shows reason, never persists without consent. Progressive: no onboarding wall. Per-request: canonical identity + <=512 B profile digest; full sections by scoped retrieval only; digest size-capped + receipted. Authority: profile descriptive-ONLY; roles/permissions exclusively account registry + broker + scope + X-gates; self-declared grants nothing.

## 6. About PAIGE (DESIGN — all fields exist in runtime state)
canonical/ownership (static reviewed) | active model+route (AskStatus selection/catalog) | environment (broker/grants) | verified capabilities (register ACTIVE rows only) | release (update.rs identity) | context capacity (discovered meta.n_ctx — auto-discovery proven) | local+hosted status (six-state ledger + LocalRuntime) | permissions (broker_status + scope roots). Settings surface + model-picker footer; SAME data answers in-chat identity questions with zero tools.

## 7. Differentiation carried from Replica benchmark
Provenance-classed memory (no competitor has classes), identity continuity across models/devices/runtimes (competitors' answers shift per surface), visible authority boundary, sovereign local/hosted honesty per-source. Deletion semantics must be explicit (rival the off!=deleted trap).

## 8. Acceptance criteria (bind at CJ acceptance)
1) Pack install journey zero-engineer-config. 2) All-hosted-offline still functional. 3) No UI/receipt equates federated coverage with a model window. 4) Tier switch receipted + honest. 5) Uninstall restores exact state. Plus behavioral fixtures matrix (see companion doc) with independent non-author review.
