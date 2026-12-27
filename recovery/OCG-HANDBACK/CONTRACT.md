# OpenCode Go provider — interface handback for Principal Codex

Prepared by Dev (Desktop lane) 2026-12-26, per Owner assignment protocol:
Dev owns gateway.rs/secrets.rs/frontend; Codex owns ask.rs. This bundle was
authored and **fully verified in an isolated tree** (207/207 `cargo test --lib`,
`cargo check --lib` clean) where ask.rs carries exactly these changes; it is
delivered as patches so ask.rs is never written by Dev in your active lineage.

## Verified provider contract (primary sources, 2026-12-26)
- Docs: opencode.ai/docs/providers §Go + opencode.ai/docs/console/api/models.
- OpenAI-compatible base: `https://opencode.ai/inference/go/openai/v1`
  (chat completions; Bearer auth). Legacy `/zen/go/v1` also live.
- Catalog: `GET https://opencode.ai/inference/go/v1/models` — public list
  returned **42 chat models** with rich records (`capabilities.tools/reasoning`,
  `limit.context`, `modalities`, `cost`, `api.chat-completions.base_url`,
  `recommended_api`). Some models are Anthropic-native (`/messages`, x-api-key):
  **excluded by the patch's filter** — never mis-routed.
- Key verification: `GET https://opencode.ai/console/api/v1/models` —
  401 without/invalid key (live-probed), 200 + `opencode-go` provider key only
  with a valid key AND active Go subscription. Verify-before-store, exactly
  the OpenRouter doctrine.

## What the patches do
1. `ask-rs-ask.rs.patch`
   - `verify_opencode_go_key` (console endpoint, never stores on rejection)
   - `opencode_go_catalog` (authenticated, transport-filtered: chat type +
     `api.chat-completions` present)
   - probe_gateways: key extraction, key_verified, authenticated= key_verified,
     honest detail line, fetch routing for the Go gateway
   - commands: `ask_connect_opencode_go` / `ask_disconnect_opencode_go` /
     `ask_set_opencode_go_auto`
   - AskStatus fields: `opencode_go_in_auto`
2. `lib.rs.patch` / `build.rs.patch` — handler + ACL manifest registration
   (skip any entry already present).
3. Repo already contains (committed with this milestone): `GatewayId::OpencodeGo`
   identity/base_url/production-order/label + `is_sovereign`-style tests, the
   default-off `opencode_go_in_auto` sovereignty flag, DPAPI key custody
   accessors + serialization-shape tests, frontend row/methods/types.

## Sovereignty + capability posture (Owner requirements honored)
- Auto participation OFF by default; explicit opt-in command only. Manual pin
  always available once connected (pin-only default = same discipline as
  Sovereign/Native).
- Existing sovereign / omniroute / openrouter / native paths untouched.
- No new capabilities beyond: allow-ask-connect-opencode-go,
  allow-ask-disconnect-opencode-go, allow-ask-set-opencode-go-auto
  (added to capabilities/default.json + security snapshot with provenance).
- Embeddings/decision/image model types filtered out of the chat catalog.

## Proof delivered (verify tree, isolated)
- 207/207 lib tests incl. 4 new opencode-go/gateway/secrets tests; SEIR gate
  ACTIVE throughout. cargo check clean (normal profile).
- Journey evidence (real account) runs AFTER application on the Founder
  desktop: connect -> health "Ready", models listed in picker under
  "OpenCode Go", pin + stream a reply, toggle Auto opt-in, restart ->
  connection + preference persist (gateways.json DPAPI), disconnect -> clean.

## To apply
    git -c core.autocrlf=false apply --check custody/OCG-HANDBACK/ask-rs-ask.rs.patch   # on your current ask.rs
    git -c core.autocrlf=false apply custody/OCG-HANDBACK/ask-rs-ask.rs.patch
(dev tree reference copy: C:\Users\tonig\paige\work\verify-opencode-go)

If your intent29/modes30 ask.rs drifted from the Dev base, `--check` will say
so cleanly; the changes are anchor-local (probe_gateways block, new fns before
ask_connect_sovereign, three command registrations) — re-anchor takes minutes.

## Application order (PROVEN required - tauri-build validates strictly)
1. ask-rs-ask.rs.patch  (2. lib.rs.patch  3. build.rs.patch)  ->  4. capabilities.fragment.json entries
   ->  5. keep the Dev security-snapshot entries (already recorded in scripts/test-security-config.mjs).
   Applying capabilities WITHOUT the manifest entries hard-fails tauri-build ("Permission not found") -
   observed and re-verified 2026-12-26; this is the ACL doing its job.

## Final proof (isolated verify tree, clean rebuild)
- cargo check --lib: clean. cargo test --lib: 207/207 WITH SEIR gate active. npx tsc --noEmit: 0.
- Dev branch policy: Rust-side repo changes (gateway.rs/secrets.rs) + frontend + handback artifacts are
  committed to recovery/desktop-20261225 only as a PAIRED set (repo ask.rs is untouched by Dev by design);
  the repo tree compiles fully once these patches are applied. Until then the branch records the
  handback bundle + frontend-only deltas; verify-opencode-go tree is the compiling witness.
