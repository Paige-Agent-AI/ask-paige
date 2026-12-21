# Ask PAIGE continuation record

## Memory, personality and continuity candidate · 20 December 2026 UTC

Ask Product owns the candidate on `codex/ask-memory-continuity`. Compare draft PR #24 to `codex/ask-alijah-v4` at `492fa611`, the workspace revision accepted for voice. The earlier conversation notes below describe that line’s history. Production memory is unconfigured.

The authenticated Memory settings handler in `website/owner-auth/memory.mjs` requires an original service capability for the verified subject and issuer, current personal or project permissions, and checked write/readback. The browser records an account-scoped operation reference before writing. After an uncertain acknowledgement, inspect that same intent. An empty list leaves the outcome pending. Only a verified effect or a terminal, verified no-effect decision releases the reference. Never resubmit from a list observation. The generation worker consumes only source-current, confirmed selections from the original service with explicit permission for this application, session, project and conversation purpose. Removing a saved memory retires the selected item. The source transcript, related representations and backups each have separate retention requirements.

Run the hosted build and public site build before `scripts/test-voice-playback.mjs`. Run the inference and account test globs in the workspace CI workflow. `node scripts/test-enterprise-memory-compatibility.mjs <path-to-original-paige-memory-review-service.ts>` uses the verified enterprise source bytes with a disposable RPC double. It runs offline and verifies the required source digest. Browser tests use synthetic accounts and never call a model or a voice provider.

### Persistent Memory qualification

The baseline at `c27abed9` independently passed both recovery corrections. On the successor, the customer selects a preference, decision with reasoning, commitment, unfinished work or project note in Settings. Customers can inspect the source, correct or forget their selection. The same confirmed context and communication style apply to generated text and the text read by the official voice.

The product SQL transport reuses the original Accounts identity lookup, registry membership and reviewed Memory routines. The enterprise service and PostgreSQL 16 ran together with two registered test customers. Independent connections verified persistence, recall in a second conversation, correction, retirement, revocation and separation of accounts and projects. The existing Knowledge source survived retirement. These tests use fixture authentication and source selection. No production customer information is needed to reproduce them.

For the joined test, start an isolated local PostgreSQL 16 instance with `psql` on PATH and the original fixture's `knowledge_test` login. From this branch run `python scripts/test-postgres-memory-fixture.py <enterprise-repo> <original-cloud-accounts-sql-directory> <pinned-memory-service.ts> <local-test-pg-data-directory> <port>`. The runner checks the original fixture, migration, Accounts, Registry and TypeScript digests and drops its disposable database on exit. Run `node --test website/owner-auth/test-reviewed-data-api.mjs website/inference/test-reviewed-context.mjs website/inference/test-persona.mjs` for transaction, retrieval and personality checks.

The server may read an explicitly selected external source only with separate connection and model-disclosure permission for the same tenant, actor, application and project. Revoke or change a selection to exclude its content. An external-only choice with no eligible connector yields no context. Hybrid mode can continue with permitted native context. Actual external connectors and portable export/import are separate roadmap work.

**Production integration.** Inspect metadata through an existing authenticated operator session first. Only on an already running, authorized database may the runtime use `website/owner-auth/sql/inspect-reviewed-memory.sql` to report available routines and existing execute privileges. Check the original authenticated actor and tenant mapping, current project/source consent, and deployment membership. A listing of available routines alone cannot validate that identity. The account handler needs the original source catalog, operation recovery and selected-transaction authority. The generation worker needs the same scope and independent permission to share selected context with the conversation provider. Those protected bindings remain unverified. Keep both consumers disabled until a positive customer read and independent denial controls pass. No new role, provider, database restart or permission expansion is implied.

For live acceptance verify a confirmed preference or decision in a second chat, inspect its source, test project separation and another eligible account, then correct and forget it. Check the changed result and zero inference on inspection or reopen. Confirm one spoken reply uses the same generated text. Use the approved live domain once the release is authorized. Recovery disables the two Memory consumers and restores the previously verified workspace and handlers while preserving original records, customer conversations and audit provenance. Temporary chat and provider retention require separate verification.

Updated: 2026-12-19 (UTC). Authoritative execution record: `ANT-168.md` (same folder). Engineering model: Qwen4 Max (continuing GLM 5.3's implementation).

## Current revisions

- Development branch: `ask-owner-workspace-conversation` in `Paige-Agent-AI/ask-paige`.
- Latest commits: `badc382` (atomic terminal across all writers, closed-stream delta fence, history-authoritative late-reply reopen), `2611eec` (attempt-start fence, live-lease suppression, atomic terminals, automatic read-path recovery, durable restart + real-HTTP streaming regressions), `25ee31d` (worker-loss/terminal recovery, dispatch+cookie normalization, ten-function verifier, REAL-BROWSER streaming acceptance), `05bb594` (durable dispatch + exactly-once generation + full storage verifier + authenticated streaming events), `c2dfa67` (AWS accept/worker/events composition), `e43c850` (genuine progressive streaming),
  `3d708e0` (202 receipt bridge + scoped recovery), `aafaae6` (reconciler identity/expiry), `afc6bac` (replay vs resubmit),
  `18817ce` (uncertain-write recovery), `5605fb4` (durable adapter contract), `88ce2df` (PAIGE persona), `33c42d0` (review fixes). Pushed to GitHub.
- Cloud shared-service integration revision: `7b222f474f84e7ae9562a9875b8ca4802a8d4b0e` (branch `engineering/opencode-plan-a-2026-12-18`, `Paige-Agent-AI/paige-cloud`; supersedes cd34da1/47fd0a6 per reviews `c05b78a1`/`421d4bf5`): 13 exported functions + migrations 022/061–065; 065 ordering/recovery invariants VERIFIED against real SQL by the Ask harness; PENDING forward 066 `request_cancel_v1` (atomic cancel-vs-completion) + template alias/OAC corrections per Cloud review `6c798e87`.
- Fast-response cancellation race (review `421d4bf5`) resolved: one synchronous cancel-vs-completion decision point at save (`recordTurn` refuses under `cancelRequested`; `requestCancel` refuses once saved/terminal = too late); won cancellation fences later deltas and non-INTERRUPTED terminals; exactly one INTERRUPTED; user message preserved; browser too-late notice. Both orderings regression-tested at the DEFAULT 200 ms poll incl. reopen; browser fast-provider race + recovery + zero extra inference demonstrated. Inference 58/58, hosted 44/44, tsc clean, static 45/45.
- Staging qualification instrument `scripts/staging-qualification.mjs` CORRECTED per review 21af9727 (delta-cursor reconnect before completion; FINAL + nonempty saved reply; anonymous/authenticated separated; sign-out denial → re-sign-in → same transcript → worker-Invocations compare; both cancel orderings + follow-up; staging allowlist, production refused). Owner AWS reauthentication COMPLETE; profile verified operational. **Staging storage contract VERIFIED: verifier null on real staging Aurora** at Cloud `8eb093b` (local + staging modes; cancellation probes incl. too-late true). Deployed staging edge = Cloud reviewed assignment; exact runbook ANT-169 `01a49418` (identity parameterization, fingerprint secret, staging-pool identity + Accounts registry seeding, stack/distribution order, env contract, rollback); Ask deployment commitment corrected there. Ask deliverables: `website/inference/lambda.mjs`, `scripts/build-staging-packages.mjs`.
- 066 RECONCILED: Cloud `6b5a4d9d7825369c41ffb194b4cf6bc91d85fde7` authoritative + staging-installed (`gen_cancel`); Ask `8eb093b` retired to input; verifier null vs Cloud impl local+staging; ANT-169 `8d8089a3`. EventSource withCredentials reliance removed (fetch-stream SSE, custody-held header); browser-primary 14-item instrument incl. cross-identity isolation. Deployed staging blocker evidenced: `hpo5v1gbtf` site+accounts only, /app//commands/events/session 404; events function URL deployed but no distribution/behavior; no gateway/accept/worker. Packages rebuilt at `6b5a4d9`.
- Cross-identity isolation browser-proven locally with two authorized fixture identities (B: 0 chats/0 rows/0 event bytes of A; A restored 27 rows on return); fixture sign-in submits credentials JSON; account numbers derived via production sha256 algorithm.
- Cloud successor `c60a17d` (identity parameterization, production defaults preserved) reconciled; packages rebuilding with content/compatibility verification + history preservation; journey manifest `scripts/staging-browser-journey.md` prepared (14 steps + cursor reconnect + restart recovery); Antonio opening interaction prepared; persona honesty clause verified (no change). Dist rebuilt: index.mjs `4FCDBFCC4FA10474` (supersedes `F9AB0BA1701CAAD8`).
- Cloud successor `c1fda5e` (per-field staging scope override) reconciled; final packages: ask-inference `b515a420…`, cloud-conversation `33d55146…` (compatible, adapter SHA `4c3d9f0f…`); verifier null; instrument self-qual 25/25 (local controlled). Denial-semantics correction: cross-identity events 403 (was 200-empty in Ask reference; Cloud runtime already correct); regression added; inference 58/58. Submissions ANT-169 `38fd803e`, ANT-168 `91d01acb`; Ask `953481f` pushed.
- Artifacts transferred to approved bucket with verified stored checksums + VersionIds (ask-inference, cloud-conversation, hosted-workspace zip incl. dist/shell/owner-auth/DEPLOY-CONFIG). Auth-client decision: confidential + USER_PASSWORD_AUTH required; Cloud qualification client public/admin-only → Cloud to fix. Edge pending (DNS/distribution/routes/gateway/accept/worker). Handoff ANT-169 `35a3c649`; journey executes on Cloud go with genuine Free Auto; identities' passwords to be supplied via staging secret (custody-safe).
- First-conversation inspection (local controlled): all checklist behaviors verified; failure copy tightened (actionable, message-saved); owner-auth multi-identity parameterization (`ASK_OWNER_ADDITIONAL_OWNERS`, production default unchanged, 7/7); dist index.mjs `a29286f186aa8f37`; workspace artifact superseded to `67135bb4…` VersionId `d0mT2U3HLcLYEfwRnw_fywMq0PHiuu0F` (superseded do-not-use: 7408aabd…, c51efbde… nested-dist error). OWNER-WALKTHROUGH.md + journey manifest updated with Owner's seven conversations.
- **FULL OWNERSHIP (Owner directive 2026-12-19):** sole AskPAIGE engineer incl. staging deployment; Cloud joint assignment ended. Stack `ask-paige-staging-edge` (default CloudFront domain); gateway ask_cancel completed (Cloud branch `21da1e7`); owner-auth origin parameterized (Ask `9be24ad`); confidential browser client `30p0nvocc7c5ojjhm49f2vce63` + SSM secret custody; post-create tooling added. Grant gap for identities B/walkthrough escalated (registry_grants; no self-service interface). f553b007/023ebff8 unretrievable; AWS state verified directly.
- Coordinator acceptance `c05b78a1`: PASS at `badc382` (79/79 focused, 100/100 concurrent reconnect stress). Baseline preserved. GitHub recoverability verified (Ask remote head `ee33fe7`; Cloud `cd34da1` fetched).
- Deterministic Cloud compatibility harness `scripts/cloud-adapter-compat-report.mjs` (`92add05`): local PostgreSQL 16 + Cloud migrations forward + named-parameter executor; staging Data API mode. Gap report at cd34da1 recorded in ANT-168.md; coordination ANT-169 `22586dc8` (seven-surface agreement, ACK requested).
- Owner interruption implemented (`7ed6c9c`): durable requestCancel + worker abort + INTERRUPTED; pre-claim cancel prevents provider call; truthful non-saved terminal projection. Inference 56/56, hosted 44/44, tsc clean, static 45/45; browser interrupt/recover demonstrated.
- Consolidated release candidate: `RELEASE-CANDIDATE.md` (revisions Ask `7ed6c9c`/`badc382`, Cloud `cd34da1` pending; artifacts; compatibility; journey; config; sequence; rollback; financials; approvals). NOT deployed.
- REAL-BROWSER acceptance (local integration, actual React app + real handler/worker/store + delayed context-aware simulated provider): progressive "Hello" rendered while provider paused; completed reply persisted; context-aware follow-up "2 + 2 = 4"; refresh/reopen + sign-out/sign-in preserve transcript with provider count steady at 2 (zero extra inference). Screenshots captured.
- Test baseline: static security 45/45; hosted streaming/integration/shell/reconciler 16/16 (`tsc --noEmit` clean); inference suite 52/52 (11 reliability regressions).
- Concurrency/recovery corrections (Coordinator review `ea001095` of `25ee31d`): durable attempt start (`beginAttempt`) before the external call + stale-worker fence; worker heartbeat (`renewLease`) so slow providers never look lost; live-lease redelivery suppressed; atomic idempotent terminals (first wins); terminal-write failure → `terminal_pending` + automatic read-path reconciliation on reconnect (no manual worker, no re-inference); post-attempt lease expiry = `uncertain` (never takeover). Verifier requires 13 functions incl. generationState/beginAttempt/renewLease. Real-HTTP regression: anonymous streaming 401, authenticated 200 SSE, Last-Event-ID resume. Durable journaling + genuine hard-kill restart regression and browser proof (transcript/terminals restored, provider count 0). Browser scenarios A–D pass with screenshots; baseline walkthrough preserved. Local integration server now serves the REAL production eventsHandler over HTTP. Cloud contract delta routed to ANT-169 before freeze.
- Submissions: ANT-168 `3201a56a` (successor 2611eec evidence), ANT-169 `4ee9c83c` (13-function contract reconciliation). Release candidate prepared (dist rebuilt at 2611eec; deployment sequence + rollback in ANT-168.md); NOT deployed. Local demo live at http://127.0.0.1:4174/app/ for Owner inspection.
- Event-ordering corrections (review `0d592426`): single synchronous atomic terminal commit shared by worker + reconciliation/reconnection (concurrent readers commit one FINAL); definitive terminal closes the stream to later deltas (refused atomically); worker finishes its attempt and saves the confirmed late reply via recordTurn; history authoritative on reopen — provisional WITHHELD guard resolved to the saved FINAL row (persisted), closed stream never reopened; genuine holds stay unconfirmed. Verifier + regressions extended (inference 54/54, hosted-side 43/43, tsc clean, static 45/45); browser-verified live WITHHELD → late save → consistent reopen. Release gate: verify deployed streaming integration HTTP status before release (Cloud-side).
- Prepared immutable release (NOT deployed): revision `66c147970dda422d53dc9e01af9873e735a83f282e74839777cb64c297dd4a5f`,
  28 members (22 website + 6 workspace assets), archive sha256 `ee26f142f261fe55ba95d5695e1e56519247a636d6d6464e984ca45d84b57143`.
- Live production site release: `261bf667eb23e1583685a89978097cbcdaff8d0d916f5c4a1a0b24a393b4b9fc`
  (CloudFront `ELFDMUN6AZQT6`, bucket `paige-cloud-ask-production-https-website-gcmbghykvn9p`).
- Live owner-auth artifact: `owner-auth-artifacts/5537e8da78d846604c3945cfc1070963bc1f67a43520bfc0bf646b9cc2c84c19.zip`
  (VersionId `NVPfpI5JYIYKcRi2KFn31xa.WN23R5hn`; rollback `dc033757…` / `87KfD4gi_.kzHY8nw6cnn6w4qhlaoE0`).
- Live workspace assets (direct uploads under the live revision, not in its signed inventory):
  `app/assets/index.mjs`, `app/assets/index.css`, `app/assets/linear.svg`, `app/assets/omniroute.png`,
  `app/favicon.png`, `app/paige-command-mark.svg`.
- Rollback inputs preserved: production revision `261bf667…`, prior site revision `9242ae2c…`, prior owner-auth artifact `dc033757…`.
- The live bundle is older than the branch (release held); the HTML handler and assets remain compatible (all six return HTTP 200 with correct content types).

## Environment

- Windows 10, PowerShell shell; Node 24.18.0; cargo/rustc 1.100.0 (stable-x86_64-pc-windows-msvc).
- Worktree: `C:\Users\tonig\.local\share\opencode\worktrees\ask-owner-workspace-conversation\ask-paige`.
- Disk: C: was effectively full (os error 112 on cargo link). Native release build needs several GB.

## Build commands

- Hosted app: `npm run build:hosted` (tsc + vite --mode hosted, base /app/, stable names).
- Website package: `node website/build.mjs website/production.release.json`.
- Native app: `npm run tauri -- build --no-bundle --features tauri/custom-protocol`
  (release exe expected at `src-tauri/target/release/paige-desktop.exe`).
- Native test-mode exe for runtime suites: cargo build with `--features insecure-test-bypass`
  and `CARGO_TARGET_DIR=target-test` (test-only; never for release).
- Hosted suites: `node --experimental-eventsource --test scripts/test-*.mjs` (48 checks + shell/draft tests).
- Static security: `npm test` (42/43; only the missing-exe check fails until a release build exists).

## Completed functionality

- Native desktop application built (`src-tauri/target/release/paige-desktop.exe`, reduced-LTO verification profile) and launched on the owner's desktop. `npm test` 45/45, CSP/IPC runtime 10/10, native attachment journey 8/8, native workspace UI journey 8/8 (Projects, Connections, account menu, Workbench incl. Versions, multiline composer).
- The native Workbench now offers the same Versions review as the Cloud workspace (desktop adopts Cloud).
- Production `/app/` serves the real hosted application behind the owner session; account number is derived
  from the authenticated Cognito identity; sign-out verified (204 / 503 states); Copy action removed.
- Composer: expandable draft, cross-reload persistence keyed by verified scope + conversation, session-end clearing,
  recovery controls never disabled by their own failure, draft kept while the service is unavailable.
- Palette aligned to the public website's Pearl + Mulberry tokens (dark theme retained).
- Workbench Versions journey verified hosted: Markdown and HTML drafts, sandboxed preview, exact-bytes download.
- Real viewport verification at 390/768/1024/1440 with zero overflow.

## Outstanding defects / dependencies

- **Streaming defect RESOLVED** (e43c850/c2dfa67): accept-early 202 + async worker + ordered event log + browser delta rendering; acceptance timing accept=23ms < firstDelta=210ms < providerFinish=689ms.
- Native release executable BUILT and verified (`src-tauri/target/release/paige-desktop.exe`); `npm test` 45/45. Test-mode (`target-test`) build for broker/ask/MCP/continuation runtime suites still pending disk.
- **Session authorizer source delivered by Cloud (2fe272c):** `ask-owner-session.mjs` binds `__Host-ask-owner-session` (Ask pool/client) reusing `production-conversation-subject.mjs`; Cloud cookie + anonymous refused. Production deployment + `find_verified_identity` subject confirmation remain Cloud-side gated effects.
- **Events routing dependency (routed to Cloud, ANT-169 `94c4a0f1`):** events route needs a Lambda function URL with RESPONSE_STREAM behind CloudFront (HTTP API proxy buffers SSE); durable adapter needs additive `appendEvent`/`readEvents` event-log functions.
- Live `app/assets/index.mjs` is the older bundle; HTML handler + assets must switch together in a new immutable signed release (publisher `app/` path policy + protected Work attestation held).
- Production Conversation backend parked: Conversation API/CloudFront deployment, dedicated read credential, ownership-verified promotion of the Dec 11 conversation.
- Model serving deferred by the owner (Qwen 3.5 4B baseline preserved); customer inference is OpenRouter Free Auto exclusively, $0.
- Coordinator is the temporary independent reviewer (RIA deferred); evidence preserved.

## Exact next steps

1. Keep the Cloud (hosted) application as the reference experience; the desktop adopts it. Shared components stay single-source; native-only capabilities are additive.
2. Coordinate the events response-stream function URL + event-log storage functions with Cloud OpenCode via ANT-169; consume Cloud `2fe272c` storage adapter in `composeAwsInference`.
3. Prepare the integrated production deployment candidate (accept/worker/events Lambdas, Conversation API routes, CloudFront behaviors, IAM diff) + rollback; submit to the Coordinator for independent review; retain Owner production approval.
4. Finish the test-mode native build and run broker/ask/MCP/continuation runtime suites when disk allows.
5. Keep the GitHub branch, ANT-168 and this record current after each step.
- Queued UI/UX (Owner 2026-12-19, post-first-conversation): per-message bottom icons Copy / Feedback / Read Aloud; freeze active, schedule next UI/UX assignment.
- Staging edge fixes: events alias repointed to published version with staging env (anonymous events 401 verified); cloud package rebuilt with full module set (b4005281...); gateway scope-org env aligned; owner-auth origin switching Lambda-URL OAC -> API GW proxy (fr3shwi19d) after OAC POST signature failures; scripts deploy-ask-staging-owner-auth-api.mjs / deploy-ask-staging-edge-headers.mjs / staging-auth-probe.mjs / staging-signin-relay.mjs.

## Checkpoint 2026-12-19 ~18:10Z — first genuine staging conversation complete

- Scope: Ask PAIGE staging acceptance (Owner directive; full Ask ownership). Source: worktree
  `ask-owner-workspace-conversation/ask-paige`, branch `ask-owner-workspace-conversation`.
- Authorizer 403 root-caused and fixed: payload-1.0 envelope normalization in Ask-owned adapter
  (v11, sha `db945688…`); gateway pinned v1; full authenticated chain live.
- 14-step genuine browser journey executed on `https://dzckkyrt71wtk.cloudfront.net` with real
  `openrouter/free`; headless qualification 26/27 (single failure = escalated B registry-grant).
- Persona integrity: v1 "Flint" leak → v2 name rule → v3 history-override + worker closing
  identity reminder; verified in fresh AND contaminated conversations. Package sha `519b9239…`.
- Zero-extra-inference: 9→9, 34→34, 38→38 (restart). Cursor reconnect + atomic terminals verified.
- Evidence: `evidence/staging-journey/` (JOURNEY-RECORD.md, qualification JSON, 8 screenshots).
- Suites: inference 58/58; owner-auth+waitlist 17/17; landing 30/30; static 45/45; hosted
  transport 28/28 + focused 22/22; tsc clean. Freeze respected; $0 paid inference; production untouched.
- Done: commit `af3fbd417fba16fa877f717c2e2400548113e274` pushed; consolidated candidate +
  registry-grant re-escalation posted to Coordinator (ANT-168 comment `be9eed4a`).
- Next: await Coordinator assurance + Antonio approval before any production change.

## Checkpoint 2026-12-19 (later) — Experience-First UI/UX Milestone 1 deployed to staging

- Owner activated EFES priority + specialized-skills addendum. Visual freeze lifted for this assignment;
  genuine conversational pathway preserved.
- Skills adopted project-scoped (Impeccable primary; frontend-design; web-design-guidelines @434b7f9;
  react-best-practices MIT). Playwright CLI + complementary libs evaluated, not installed (no need).
  Record docs/SKILLS-ADOPTED.md; audit docs/EXPERIENCE-AUDIT.md.
- Delivered + deployed to staging: consolidated sidebar/topbar, personalized welcome, premium composer,
  reading-width transcript + code/tables + per-message Copy/feedback/Read Aloud, refined light/dark/system,
  responsive mobile/tablet, Library screen. Lighthouse a11y 96 / BP 100; contrast fixed.
- Regression green: inference 58/58, static 45/45, hosted 28+22, tsc clean. Genuine reply re-verified.
- Evidence before/after (desktop light+dark, tablet, mobile) in evidence/experience-first/.
- Next: commit+push; submit Milestone 1 to Coordinator/Antonio with staging URL + screenshots; continue
  Milestone 2 (Workbench/settings/account polish) and resolve B registry-grant via authorized interface.

## Checkpoint 2026-12-19 (latest) — personal identity + official voice + Milestone 2

- Personal staging identity provisioned via supported Accounts workflow (record_verified_identity +
  provisioner membership + registry_grants). Antonio antonio.cook@paigeagent.ai, derived AP-B9DB-NFCC-KG0Q-GMYF.
  Password only in Secrets Manager paige-cloud/staging-ask-personal-antonio. Verified sign-in/list/send/reply.
- B membership granted; two-account isolation demonstrated (0 own chats, 404/403 on A's data). Adapter v12
  multi-identity eligibility from shared ports (no fork).
- Official voice Alijah PAIGE (ElevenLabs yTAx29wOgRVdyu9qE2Kt). Three-capability provider-independent
  architecture; server fail-closed adapter (4/4); Read Aloud play/pause/resume/stop; turn-based voice overlay;
  Settings→Voice. Genuine ElevenLabs pending Owner key-provision + budget approval (docs/VOICE.md, cost table).
- Regression green (58/45/28+22/4, tsc clean). Screenshots: personal welcome, voice overlay, settings voice.
- Next: commit+push; submit to Coordinator/Antonio (personal URL + voice config + costs + outstanding decisions);
  continue Milestone 2 polish; await Owner voice-budget + key decision; production gate unchanged.

## Checkpoint 2026-12-19 (commercial directive) — customer lifecycle + registration, staging-verified

- Cleanup of deleted personal staging login completed (DB rows, allowlists, secret; Cognito confirmed deleted).
  Only engineering accounts preserved. Owner existing account paigeagentai@gmail.com untouched.
- Commercial lifecycle (commercial.mjs/commercial-aws.mjs, 6/6) + auto-provision migrations 017/018 (member role) +
  revocation; IAM granted. No allowlists/manual grants. Conversation+events eligibility → DB membership
  (ASK_COMMERCIAL=true), adapter v13 / events v6.
- Verified: new self-registered customer auto-provisioned private workspace + live Free Auto reply + isolation (404 on
  owner chat); existing owner unchanged. Responsive account page desktop+mobile; mobile workspace via local harness.
- Production candidate docs/PRODUCTION-CANDIDATE.md (sequence, rollback, financials, voice, evidence). Production
  executes ONLY on Coordinator PASS + Owner approval. Regression green.
- Next: commit+push; submit candidate to Coordinator for independent assurance; await assurance + Owner voice-budget/key
  + production approval; then execute production deployment and re-verify with existing + new customer.
- Queued post-acceptance UI/UX: per-message Copy / Feedback / Read Aloud icons.
## Enterprise Memory production continuation

The current installation receipt and protected custody references are in [ANT-168](https://linear.app/paigeagentai/issue/ANT-168#comment-8efb97da-4163-44bd-9486-8359d7fe910e). Preserve the accepted application at `7423a566` and diagnostic successor `d10787b`. Check the latest receipt before retrying a migration.

The dedicated database starts with connections disabled. Revoke PUBLIC database privileges and verify the owner-only ACL before opening it for installation. Apply `website/owner-auth/sql/prepare-dedicated-memory.sql` once in one transaction. The restricted role starts without LOGIN, database access or membership in a shared runtime role. The retained CloudFormation credential is generated within AWS. Keep its value in protected custody.

The separately approved connection change is `isolate-memory-connections.sql`. All statements run in one transaction on the dedicated database. The protected preimage records effective CONNECT, TEMP and CREATE for each existing role. Verify a fresh backend connection using both the existing application and installation identities on every affected database. Immediate recovery uses `restore-memory-connections.sql` with the Memory login disabled. Reconcile subsequent grant changes before any later rollback. Preserve data and credential versions.

The account-side lock in `prepare-reviewed-memory-access.sql` covers registration only. Its native fixture checks lock contention and the first read following withdrawal. The helper alone cannot establish the verified session, selected working project, Knowledge source, consent or cross-database commit ordering. The production application stays on its incumbent release until the complete authenticated operation has independent acceptance. Run the existing disposable PostgreSQL suite using `scripts/test-postgres-memory-fixture.py`. Never install its fixture authentication or seed records on the service.
