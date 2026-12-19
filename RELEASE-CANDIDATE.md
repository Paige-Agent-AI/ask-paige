# Integrated hosted release candidate — Ask PAIGE × PAIGE Cloud

Status: **PREPARED, NOT DEPLOYED.** Production release requires Coordinator independent
assurance of the integrated candidate and Antonio's final approval. No production effect,
new reservation or spend is authorized by this document.

## 1. Exact revisions

| Component | Revision | Notes |
|---|---|---|
| Ask implementation | `7ed6c9c` (branch `ask-owner-workspace-conversation`, `Paige-Agent-AI/ask-paige`) | Accepted baseline `badc382` + owner-interruption increment; records `ee33fe7` + this candidate |
| Ask accepted baseline | `badc382` | Coordinator PASS `c05b78a1` (79/79 focused, 100/100 concurrent reconnect stress) |
| Cloud shared services | `7b222f474f84e7ae9562a9875b8ca4802a8d4b0e` (branch `engineering/opencode-plan-a-2026-12-18`, `Paige-Agent-AI/paige-cloud`) | 065 COMPLETE (13-function recovery contract + ordering invariants verified against real SQL); PENDING forward 066 `request_cancel_v1` (atomic cancel-vs-completion rule); template alias/OAC corrections per Cloud review `6c798e87` |
| Live production site (unchanged) | `261bf667eb23e1583685a89978097cbcdaff8d0d916f5c4a1a0b24a393b4b9fc` | CloudFront `ELFDMUN6AZQT6`, bucket `paige-cloud-ask-production-https-website-gcmbghykvn9p` |
| Live owner-auth artifact (unchanged) | `5537e8da78d846604c3945cfc1070963bc1f67a43520bfc0bf646b9cc2c84c19.zip` | VersionId `NVPfpI5JYIYKcRi2KFn31xa.WN23R5hn` |

## 2. Verified artifacts

Frontend (`npm run build:hosted` at `7ed6c9c`, sha256 prefixes):
`assets/index.mjs F9AB0BA1701CAAD8`, `assets/index.css 4CD2E145317C6C7A`, `index.html 312A96E2A5A0E61C`,
`favicon.png D55998601E1C1035`, `paige-command-mark.svg 20E326BB860FAF87`, `tauri.svg E5D2738BBAA5543C`,
`vite.svg 4A748AFD443918BB`, `assets/linear.svg 9326C9BB47752FE5`, `assets/omniroute.png 65C42E5644B32479`.

Backend: `website/inference/aws.mjs` `composeAwsInference` (accept / worker / events roles) over the
shared 14-function adapter; events role = Lambda function URL RESPONSE_STREAM behind CloudFront;
credential read only from Secrets Manager `paige-cloud/ask-hosted-inference-openrouter-cI123V`
(hash-verified, never displayed); model fixed `openrouter/free` (PAIGE Auto), zero paid fallback.

## 3. Shared-service compatibility evidence

- Ask reference adapter: `verifyConversationAdapter` returns `null`; inference suite **58/58**
  (incl. concurrent-reconnect atomic terminal, closed-stream late-delta fence, read-path recovery,
  held-reply recovery, interrupt, **fast-response cancel race both orderings at the default 200 ms
  poll incl. reopen**, restart journaling, real-HTTP 401/SSE/cursor).
- Cloud adapter at `7b222f4` joined to the REAL SQL via `scripts/cloud-adapter-compat-report.mjs`:
  local PostgreSQL 16 scratch cluster, migrations 022/061–065 forward (066 applied when present),
  named-parameter executor identical in shape to the Data API executor; staging mode uses Cloud's
  `createDataApiExecutor` under Cloud authority. Report at `7b222f4`: **065 invariants pass**
  (`atomicTerminal.secondRefused=true`, `closedStream=true`, `terminalLast=true`,
  `readPathRecovery.finalOnRead=true`, generationState/beginAttempt/renewLease present); verifier
  `contract: missing requestCancel`; cancellation probe `present=false` — the deterministic repro
  for Cloud's forward 066.
- **Atomic cancel-vs-completion rule (Ask reference, for Cloud 066):** one synchronous decision
  point at save — `recordTurn` refuses if `cancelRequested`; `requestCancel` refuses once
  saved/terminal (too late). A won cancellation fences later deltas and non-INTERRUPTED terminals;
  exactly one INTERRUPTED; user message preserved. Completion winning reports cancellation too late
  (browser notice). Both orderings regression-tested at the default poll, including reopen.
- Hosted browser-adapter suites **44/44**; `tsc --noEmit` clean; static security **45/45**.
- Contract coordination: ANT-169 `4ee9c83c` (13 functions), `8095a805` (ordering invariants +
  reopen projection), `22586dc8` (seven-surface agreement), `0de2d800` (requestCancel addendum),
  atomic-rule addendum posted with this candidate.
- Staging qualification instrument: `scripts/staging-qualification.mjs` CORRECTED per review
  `21af9727` (anonymous denial separate; DELTA-cursor reconnect before completion; FINAL + matching
  nonempty saved reply required; progressive-before-completion; sign-out denial → re-sign-in → same
  transcript → CloudWatch worker-Invocations compare; both cancel orderings + immediate follow-up;
  staging-origin allowlist, production refused). Owner AWS reauthentication COMPLETE; profile
  verified operational. **Staging storage contract VERIFIED: verifier null on the real staging
  Aurora** (`--staging`, Cloud `8eb093b`), all cancellation probes true. Deployed staging edge
  (compute/identity/distribution) remains Cloud's reviewed assignment; exact runbook in ANT-169
  `01a49418` (parameterization spec, fingerprint secret, staging-pool identity + Accounts registry
  seeding, package/stack/distribution order, env contract, rollback). Ask supplies
  `website/inference/lambda.mjs` (accept+worker over the Cloud adapter) and
  `scripts/build-staging-packages.mjs` (ZIPs + sha256/base64 checksums + upload commands).
## 4. Customer-journey evidence (controlled local integration; simulated free provider)

Actual built React workspace + real accept handler/worker/events role + durable store; fixture
owner session; deliberately delayed simulated provider. NOT staging, NOT live production.

1. Sign-in through hosted experience — pass (fixture session; anonymous `/app/` → sign-in redirect).
2. Saved conversations load — pass (sidebar + chat_select projection).
3. Enter and Send submit — pass (composer gating on status + verified scope).
4. Genuine progressive responses — pass (mid-generation "Hello" + caret while provider paused;
   accept 19–34 ms < first delta ~200 ms < provider finish ~660 ms).
5. Context-aware continuation — pass ("Following up: 2 + 2 = 4." with prior context).
6. Interrupt and recover safely — pass (`7ed6c9c` + atomic cancel rule: Cancel → durable cancel →
   worker abort → INTERRUPTED notice, no partial saved, no false banner; **fast-provider race at the
   default 200 ms poll: cancellation wins before completion commit, no later deltas/FINAL**;
   completion winning reports too late; follow-up generates; pre-claim cancel prevents the provider
   call entirely; both orderings regression-tested incl. reopen).
7. Refresh/reopen — pass (full transcript restored).
8. Sign-out and return — pass (same history after re-auth).
9. Zero additional inference on reopen — pass (provider counter unchanged; also across hard-kill
   restart with durable journal rehydration).
10. Identity isolation / denial — pass (cross-identity read/list/history/claim refused in adapter
    regressions; anonymous streaming HTTP 401 via real node:http and via browser fetch;
    anonymous workspace redirect).

Failure-scenario evidence: slow provider + redelivery (one call/one FINAL), terminal-write failure
auto-recovery on reconnect, live-lease redelivery suppression, late-delta fencing with late reply
preserved in history and consistent reopen, genuine SIGKILL-equivalent restart recovery.

## 5. Configuration requirements

Ask runtime env: `INFERENCE_SECRET_ARN`, `INFERENCE_BASE_URL`, `WORKER_FUNCTION_NAME`,
`INFERENCE_PRIVACY_QUALIFIED=true` (explicit gate before transmission). Cloud: events function URL
with RESPONSE_STREAM, staging alias pinned to a published version, matching invoke permission
target, AWS_IAM + CloudFront OAC with both invoke permissions scoped to the distribution, hostname
output without trailing slash; CloudFront behaviors split `/api/ask/v1/events` (stream) vs
`/api/ask/v1/commands` (buffered API); owner authorizer + `verifySession` for the function URL;
`find_verified_identity` mapping for Ask pool `us-east-2_7GELbwTCI`, client
`nckqtkqnsqs6p8dq4p344990p`, owner sub `81eb55c0-5091-70c1-1444-fe9554718075`.

## 6. Deployment sequence

1. Cloud forward migration 066 on staging (065 already applied at `7b222f4`; checksums of
   022/061–065 preserved); Ask verifier `null` in local AND staging modes (report both SHAs).
2. Cloud template corrections + staging deployment of accept/worker/events roles.
3. Staging streaming path exercise under Cloud authority per runbook ANT-169 `01a49418`:
   authenticated incremental before completion, anonymous 401, delta-cursor reconnect, saved
   history after restart, rollback drill; Ask qualifies with the corrected instrument + real
   signed-in browser (dedicated staging identity) the moment the edge is live.
4. Owner identity mapping evidence (or exact remaining authority).
5. Coordinator independent assurance of the integrated candidate (this document + evidence).
6. Antonio final production approval.
7. Production: Cloud functions/routes/function URL/CloudFront behaviors → signed asset release via
   publisher `app/` path policy + protected Work attestation → owner-auth wiring → smoke +
   deployed-streaming status verification (release gate from review `0d592426`).

## 7. Recovery and rollback (tested where authority permits)

- Ask source: revert `7ed6c9c` / `badc382` on the development branch; no production branch touched.
- Live site rollback: revision `261bf667…` (prior `9242ae2c…`); owner-auth rollback `dc033757…` /
  VersionId `87KfD4gi_.kzHY8nw6cnn6w4qhlaoE0`. Both unchanged by this candidate.
- Cloud: pre-065 staging state + prior template version; migration forward-only, no checksum rewrite.
- Conversation data: no migration for new conversations; generation columns additive; event log
  append-only; journal rehydration proven across hard process kill (regression + browser).
- Interrupted/withheld turns never save partial replies as complete; late confirmed replies remain
  recoverable through history without reopening closed streams.

## 8. Financial assessment

$5/month AWS ceiling booked once (ledger $98.432 / $326.568 / $75 protected). $0 model inference:
OpenRouter Free Auto exclusively, fail-closed when free eligibility unproven. No new reservation,
agent, or infrastructure spend; local scratch PostgreSQL and simulated provider cost $0; staging
exercise stays within the existing ceiling under Cloud authority.

## 9. Remaining production approval requirements

Cloud 066 (`request_cancel_v1`, atomic cancel-vs-completion rule) + verifier null (both modes) —
**DONE at Cloud `8eb093b` / Ask `c86ef8b`+ (local AND staging)**; deployed staging edge per runbook
ANT-169 `01a49418` (Cloud change control: identity parameterization, fingerprint secret, staging-pool
identity + Accounts registry seeding, stacks/distribution); authenticated staging qualification
(corrected instrument + real browser, dedicated staging identity); Cloud staging streaming/status +
identity evidence; Coordinator integrated independent assurance; Antonio final release approval.
Until then the application is NOT declared complete and production remains untouched.