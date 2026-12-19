# Integrated hosted release candidate — Ask PAIGE × PAIGE Cloud

Status: **PREPARED, NOT DEPLOYED.** Production release requires Coordinator independent
assurance of the integrated candidate and Antonio's final approval. No production effect,
new reservation or spend is authorized by this document.

## 1. Exact revisions

| Component | Revision | Notes |
|---|---|---|
| Ask implementation | `7ed6c9c` (branch `ask-owner-workspace-conversation`, `Paige-Agent-AI/ask-paige`) | Accepted baseline `badc382` + owner-interruption increment; records `ee33fe7` + this candidate |
| Ask accepted baseline | `badc382` | Coordinator PASS `c05b78a1` (79/79 focused, 100/100 concurrent reconnect stress) |
| Cloud shared services | `c1fda5e` (branch `engineering/opencode-plan-a-2026-12-18`, `Paige-Agent-AI/paige-cloud`; successor to `c60a17d`/authoritative 066 `6b5a4d9`) | identity parameterization + per-field staging scope override (`ASK_OWNER_SCOPE_*`, production fallbacks); 066 unchanged; Ask `8eb093b` historical input only. PENDING: staging conversation routes/gateway/accept/worker, distribution+events OAC behavior, fingerprint secret, Accounts-workflow staging identities |
| Live production site (unchanged) | `261bf667eb23e1583685a89978097cbcdaff8d0d916f5c4a1a0b24a393b4b9fc` | CloudFront `ELFDMUN6AZQT6`, bucket `paige-cloud-ask-production-https-website-gcmbghykvn9p` |
| Live owner-auth artifact (unchanged) | `5537e8da78d846604c3945cfc1070963bc1f67a43520bfc0bf646b9cc2c84c19.zip` | VersionId `NVPfpI5JYIYKcRi2KFn31xa.WN23R5hn` |

## 2. Verified artifacts

Staging deployment packages (rebuilt at Ask `b445290` / Cloud `c1fda5ec3a2ef27cb783e0fad8dc0436e351f5e3`,
sha256; **mutually compatible: identical conversation-adapter SHA `4c3d9f0f946611838aaa830bb0e21ee2da2ffcb17e0086ffe3fae362f00c0d15` in both**;
SDK clients 3.1178.0 in both; contents verified entry-by-entry):
`ask-inference.zip` 2,962,281 B `b515a420b2a31293227f4afa23a0835755ef88117a42e94f28e0028fac485c31`
(base64 `tRWkILKjEpMif0r6I6CDV1XviBF6QulPKOACj6xIXDE=`);
`cloud-conversation.zip` 5,551,476 B `33d55146fd73770660f4c5711e7952c1f5e8a9499a80933a25cd8649f9c05651`
(base64 `M9VRRv1zdwZg9MVxHnlSwfXoqUmagJM6Jc2GSfnAVlE=`);
artifact keys `staging-conversation/<sha>.zip`; upload/deploy authority-gated (Cloud).
**TRANSFERRED 2026-12-19 via approved custody** (Owner-directed): ask-inference VersionId
`.c_Wgj_ckpTe9EkhVJqjDGuVtCVug4o9`; cloud-conversation VersionId `de_D00HRzFotnzLSjSf5qAl7knMKdxFV`;
hosted workspace `staging-conversation/ask-hosted-workspace-7408aabd.zip` (dist + shell +
owner-auth source + DEPLOY-CONFIG.md) sha256 `7408aabdd9f104f59633f3adce42cead2586c8ba5e7edabe260fe14f160d47bc`,
VersionId `rcX4TctwHlZbBUnsgsXh6RsXsA33u0ks`. Stored ChecksumSHA256 verified equal to build
checksums for all three. Cloud ACK of receipt/checksums/readiness requested (ANT-169 `35a3c649`).
**SUPERSEDED workspace artifact (current):** `staging-conversation/ask-hosted-workspace-67135bb4.zip`
sha256 `67135bb4e32f91ee3d870061b1df44371900081c345f8d005eeb556d7a924c17` (233,030 B),
VersionId `d0mT2U3HLcLYEfwRnw_fywMq0PHiuu0F`, stored `ZxNbtOMvke49hwBhsd9ENxkACBw0X40AXutVbXqSTBc=`;
rebuilt dist index.mjs `a29286f186aa8f37` + parameterized owner-auth (multi-identity staging support,
production default unchanged). DO-NOT-USE superseded: `7408aabd…`, `c51efbde…` (nested-dist error).
Prior artifacts preserved under `ask-staging-build/history/` (c60a17d: `8690d767…`, `5e3620dd…`;
6b5a4d9: `b45bfb72…`, `e3b81226…`; 8eb093b: `ac7b4d25…`, `36f76900…`) for rollback reference.
Instrument self-qualification (local controlled origin): **25/25 checks verified** incl. honest
cross-identity 403; classified LOCAL CONTROLLED, not hosted-inference evidence.

Frontend (`npm run build:hosted` at accepted src `c86ef8b`, rebuilt 2026-12-19; sha256 prefixes):
`assets/index.mjs 4FCDBFCC4FA10474` (supersedes earlier `F9AB0BA1701CAAD8` intermediate build;
current dist verified to contain the accepted interruption UI and `openrouter/free`),
`assets/index.css 4CD2E145317C6C7A`, `index.html 312A96E2A5A0E61C`,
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
- Cloud adapter at `6b5a4d9` (AUTHORITATIVE; staging-installed `gen_cancel` implementation) joined to
  the REAL SQL via `scripts/cloud-adapter-compat-report.mjs`: local PostgreSQL 16 (022/061–066
  forward) AND real staging Aurora both return **verifier null** with all ordering + cancellation
  probes true (incl. tooLateAfterCompletion). Ask's competing `8eb093b` (column `cancel_requested`)
  is retired to historical input; Cloud owns the shared migration; no Ask migration applied.
  Reconciliation: ANT-169 `8d8089a3`.
- **Atomic cancel-vs-completion rule (Ask reference, for Cloud 066):** one synchronous decision
  point at save — `recordTurn` refuses if `cancelRequested`; `requestCancel` refuses once
  saved/terminal (too late). A won cancellation fences later deltas and non-INTERRUPTED terminals;
  exactly one INTERRUPTED; user message preserved. Completion winning reports cancellation too late
  (browser notice). Both orderings regression-tested at the default poll, including reopen.
- Hosted browser-adapter suites **44/44**; `tsc --noEmit` clean; static security **45/45**.
- Contract coordination: ANT-169 `4ee9c83c` (13 functions), `8095a805` (ordering invariants +
  reopen projection), `22586dc8` (seven-surface agreement), `0de2d800` (requestCancel addendum),
  atomic-rule addendum posted with this candidate.
- Staging qualification instrument: `scripts/staging-qualification.mjs` CORRECTED twice (reviews
  `21af9727` + EventSource finding): Node EventSource withCredentials reliance REMOVED — SSE consumed
  via fetch-stream with the custody-held session header; PRIMARY acceptance instrument is a genuine
  authenticated browser context (Playwright-equivalent in-app browser driver) covering all 14 items
  (anonymous denial; workspace load; composer/202; progressive before completion; intermediate
  delta-cursor reconnect; FINAL + matching nonempty durable reply; context follow-up; mid-response
  interruption with prompt feedback; immediate follow-up; completion-first too-late; refresh/reopen
  zero extra inference via CloudWatch worker Invocations; sign-out/denial/sign-in/restore;
  cross-identity isolation with a second authorized test identity). Credentials/cookies/tokens never
  exported. Executed against deployed staging origin today: anonymous events/commands = **404**
  (routes absent) — evidenced blocker, not denial.
- Deployed staging state (inspected today): staging API `hpo5v1gbtf` serves site proxy + accounts
  only; `/app/`, commands, events, session = 404. Streaming events function deployed
  (`paige-cloud-staging-ask-streaming`, hostname `dwjbxu7je5rxiwvtfl5j3t5lmy0nmgau.lambda-url.us-east-2.on.aws`,
  OAC `E1ERAA1E1XGK1F`) but no distribution/behavior; no gateway/accept/worker functions. Cloud
  completes per runbook `01a49418` + reconciliation `8d8089a3`; Ask qualifies the moment the edge is live.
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
    anonymous workspace redirect; **authenticated cross-identity event stream denied 403**
    `conversation_access_denied` — reference eventsHandler corrected from 200-empty to honest
    denial; Cloud's deployed events runtime already denied null reads; regression added).

Failure-scenario evidence: slow provider + redelivery (one call/one FINAL), terminal-write failure
auto-recovery on reconnect, live-lease redelivery suppression, late-delta fencing with late reply
preserved in history and consistent reopen, genuine SIGKILL-equivalent restart recovery.

### 4b. Prepared real-browser acceptance journey (executes when Cloud supplies the staging origin)

`scripts/staging-browser-journey.md` — complete 14-step manifest (sign-in; new conversation;
Enter AND Send submission; 202 receipt; progressive words before completion; genuine Free Auto
response where staging custody/privacy permit; contextual follow-up; mid-response interruption;
immediate post-interrupt follow-up; cancellation-first AND completion-first outcomes; refresh/reopen;
sign-out/sign-in/restore; zero extra inference via CloudWatch worker Invocations; isolation with the
second authorized staging identity) PLUS intermediate delta-cursor reconnection, honest interruption
messages, durable history and execution-environment restart recovery. Synthetic non-sensitive content
fixed in the manifest. Evidence classification rules mandatory (simulated/local ≠ genuine hosted).
Credentials entered only into the hosted form; never exported.

### 4c. Antonio's first conversation (prepared, no code change)

Opening interaction: **"Good morning PAIGE. Are you online and ready to work with me?"**
The accepted persona (`paige.persona.v1`) already mandates honest capability answers ("Do not claim
to be a PAIGE-trained model or to have capabilities you were not given"; honest action state; plain
uncertainty). With `openrouter/free` through the gateway, PAIGE answers naturally and honestly about
her actual available capabilities; streaming, interruption, continuation and saved conversations
require no technical intervention. Provider-independent architecture preserved: a future
PAIGE-controlled model consumes the same persona revision and customer experience.

## 5. Configuration requirements

Ask runtime env: `INFERENCE_SECRET_ARN`, `INFERENCE_BASE_URL`, `WORKER_FUNCTION_NAME`,
`INFERENCE_PRIVACY_QUALIFIED=true` (explicit gate before transmission). Cloud: events function URL
with RESPONSE_STREAM, staging alias pinned to a published version, matching invoke permission
target, AWS_IAM + CloudFront OAC with both invoke permissions scoped to the distribution, hostname
output without trailing slash; CloudFront behaviors split `/api/ask/v1/events` (stream) vs
`/api/ask/v1/commands` (buffered API); owner authorizer + `verifySession` for the function URL;
`find_verified_identity` mapping for Ask pool `us-east-2_7GELbwTCI`, client
`nckqtkqnsqs6p8dq4p344990p`, owner sub `81eb55c0-5091-70c1-1444-fe9554718075`.
Cloud `c60a17d` adds staging identity parameters (production defaults byte-identical):
`ASK_OWNER_POOL_ID`, `ASK_OWNER_CLIENT_ID`, `ASK_CONVERSATION_ORIGIN` (stream template params
`AskOwnerPoolId`/`AskOwnerClientId`/`AskConversationOrigin`); `c1fda5e` adds per-field staging scope
overrides `ASK_OWNER_SCOPE_ORGANIZATION/PROJECT/APPLICATION/ENVIRONMENT` (each falls back to the
production constant; production untouched).
Staging identities are created by Cloud through the genuine Accounts registration workflow
(Owner-authorized 2026-12-19); two dedicated qualification identities required for isolation.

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

Cloud 066 reconciled to Cloud-owned `6b5a4d9` (verifier null local+staging; Ask competing branch
retired) — **DONE**; deployed staging edge per runbook ANT-169 `01a49418` + `8d8089a3` (Cloud change
control: conversation routes/gateway/accept/worker, distribution+events OAC behavior, identity
parameterization, fingerprint secret, registry + two staging test identities, `/app/` assets);
authenticated 14-item browser qualification + corrected instrument the moment the edge is live;
Cloud staging streaming/status + identity evidence; Coordinator integrated independent assurance;
Antonio final release approval. Until then the application is NOT declared complete and production
remains untouched.

## 10. Staging execution record (2026-12-19, Ask-owned edge LIVE)

- **Edge live and qualified:** `https://dzckkyrt71wtk.cloudfront.net` (distribution
  `E3VB2VWV3SB7KD`). Authorizer `2ccoxu` (payload 1.0) → Ask-owned adapter
  `ask-paige-staging-auth-adapter:11` (sha256 `db9456889ba8289ea7e04d867db6ce7cf8e29f4da30fefd329acec7875b68bc5`),
  normalizing 1.0 events to the shared 2.0 envelope; gateway integration pinned
  `ask-paige-staging-edge-gateway:1`. Inference package sha256
  `519b923985f39fd6a0a4093dfeac409b76590dbe5246ee399ea5c56962f5f5ab` (persona `paige.persona.v3`
  + worker closing identity reminder).
- **14-step genuine browser journey executed** (identity A `AP-PNPY-VNT8-WRMX-4VM5`): all steps
  pass except step 14's "B owns an empty workspace" expectation, which is an honest 403 pending
  the escalated `registry_grants` membership for B/walkthrough identities; isolation itself is
  proven (B list/select/events all denied). Headless instrument 26/27 (same single gap).
- **Persona integrity defect found and fixed:** free model self-named "Flint" under v1; v2 fixed
  fresh chats; v3 + recency reminder fixed contaminated history ("My name is PAIGE.").
- **Zero-extra-inference proofs:** worker START 9→9 (browser reopen), 34→34 (headless), 38→38
  (across worker redeploy restart); cursor reconnect mid-stream without replay; one atomic
  terminal per turn.
- **Evidence:** `evidence/staging-journey/JOURNEY-RECORD.md`, `qualification-2026-12-19.json`,
  eight sanitized screenshots. Suites: inference 58/58, owner-auth+waitlist 17/17, landing 30/30,
  static 45/45, hosted transport 28/28 + 22/22 focused, `tsc --noEmit` clean.
- **Financial:** $0 paid inference; no new reservations; within $5/month ceiling.
- **Remaining gates (unchanged):** registry-grant membership (Coordinator/Antonio), Coordinator
  independent assurance of this candidate, Antonio final approval. Production untouched.