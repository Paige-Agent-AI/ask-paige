# Ask PAIGE — Commercial production candidate (for independent Coordinator assurance)

Status: **verified in staging; production deployment executes only upon Coordinator PASS + Owner approval.**
Owner objective: existing account `paigeagentai@gmail.com` signs in at `https://ask.paigeagent.ai/app/`;
a new customer self-registers at the same site and gets the same product, independently.

Source: `Paige-Agent-AI/ask-paige`, branch `ask-owner-workspace-conversation` (see ANT-168 for exact SHA).

## What is verified (staging, executable evidence)
- Commercial lifecycle (`website/owner-auth/commercial.mjs`, 6/6 tests): sign-up → email verification →
  sign-in → auto-provision → sign-out/return → forgot/reset → delete. No email allowlists; no manual grants.
- Auto-provisioning migration `017-ask-customer-registration.sql` (member role, never owner) + revocation
  `018-ask-customer-revocation.sql`; applied to staging; idempotent.
- Self-registered customer (`demo.customer@…`) received a private workspace, live streamed Free Auto reply,
  markdown + per-message actions; could NOT read the owner's chat (404). Existing owner unchanged.
- Conversation authorizer + streaming events eligibility switched from owner-allowlist to DB membership
  (`ASK_COMMERCIAL=true`), adapter v13 / events v6.
- Redesign (Milestones 1–2), voice architecture + UI (Alijah PAIGE), themes, responsive (desktop/tablet/mobile).
- Regression: inference 58/58, static 45/45, hosted 28/28 + 22/22, commercial 6/6, voice 4/4, `tsc` clean.
- Evidence: `evidence/experience-first/after/` (account signin/create desktop+mobile, new-customer conversation,
  voice overlay, settings voice) + `evidence/staging-journey/`.

## Production deployment sequence (on assurance + approval)
1. Accounts DB (prod): apply 017 + 018 (additive, idempotent); grant `paige_cloud_account_runtime`.
2. Cognito prod pool/client: enable self-service SignUp, email auto-verify, forgot/reset (confidential client).
3. Owner-auth prod Lambda: deploy `commercial-aws.handler`; env `CLOUD_DB_CLUSTER_ARN/SECRET_ARN/NAME`,
   `ASK_SCOPE_ORG=e5e8967a-215f-4716-8daa-3b6346e08c0d`, project/app `ask-paige`, env `production`;
   grant role `rds-data:ExecuteStatement` + `secretsmanager:GetSecretValue` (prod read secret).
4. Conversation API `wplibf7fj2`: mount authorizer (adapter, commercial) + gateway + accept + worker;
   events function URL RESPONSE_STREAM behind CloudFront; edge + hosted-origin headers.
5. CloudFront prod: add `/api/ask/v1/*` + `/api/ask-owner/*` behaviors; serve redesigned `/app/` assets via the
   qualified publisher; replace beta waitlist as primary entry with the commercial account page once registration is live.
6. Verify: existing owner + newly self-registered customer; desktop/tablet/mobile; isolation; recovery.

## Rollback
CloudFront behaviors → waitlist; remove conversation routes; owner-auth → single-owner artifact `5537e8da…`;
frontend → revision `261bf667…`. Migrations additive (functions may be dropped; no data loss). No customer data
migration required for new registrations; existing owner data preserved.

## Financial impact
Within existing $5/month AWS ceiling; $0 paid inference (OpenRouter Free Auto). Lambda/API GW/CloudFront per-request
fractions of a cent. **ElevenLabs: no paid synthesis until Owner approves a voice budget + provisions the key.**
Estimates (docs/VOICE.md): 10/30/60 min ≈ $1.98/$5.94/$11.88 at Creator overage; free tier ≈ 11 min/mo.
Any commercial operating cost beyond the ceiling is escalated with exact pricing before commitment.

## Outstanding Owner / Coordinator decisions
1. Coordinator independent assurance of this candidate (non-author review).
2. Owner: approve voice budget + provision authorized ElevenLabs key into server custody.
3. Owner: final production release approval (production executes after 1 + 3).
4. Publisher `app/` path-policy correction (held) for qualified frontend publishing.