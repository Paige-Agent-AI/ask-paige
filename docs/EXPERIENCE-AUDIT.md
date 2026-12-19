# Ask PAIGE — Experience-First audit (Priority 1)

Date: 2026-12-19. Instrument: genuine authenticated in-app browser (Playwright-equivalent)
+ Lighthouse + sized-iframe local harness. Before screenshots: `evidence/experience-first/before/`;
after: `evidence/experience-first/after/`.

## What Antonio sees today

### Production — https://ask.paigeagent.ai/app/
- Authenticated shell loads (owner Cognito pool `us-east-2_7GELbwTCI`), permanent account number shown.
- Conversation service NOT wired: signed-in owner sees "Saved conversations couldn’t be loaded.",
  "This session can’t access the conversation service.", and disabled message submission.
- Release: website revision `261bf667…` + six direct `app/` assets; owner-auth artifact `5537e8da…`.
- Config gap: no `/api/ask/v1/*` CloudFront behavior, no Conversation API routes/gateway/accept/worker,
  no events function-URL behavior, no production read credential / Accounts authorizer version.
  These remain the held production authorization (Coordinator assurance + Antonio approval).

### Staging — https://dzckkyrt71wtk.cloudfront.net/app/
- Full Ask-owned edge `ask-paige-staging-edge` (distribution `E3VB2VWV3SB7KD`): commands API
  `lhm8ejeemk` (REQUEST authorizer `2ccoxu` → Ask adapter v11), gateway v1, accept/worker inference
  fixed to `openrouter/free`, events RESPONSE_STREAM function URL behind CloudFront.
- Staging Cognito pool `us-east-2_jXAjAdTj5`, confidential browser client `30p0nvocc7c5ojjhm49f2vce63`,
  staging Aurora with migration 066. Genuine streaming conversations, interruption, persistence,
  isolation all verified (see `evidence/staging-journey/JOURNEY-RECORD.md`).
- Now carries the premium experience layer (this assignment). Production bundle unchanged (held).

## Exact release / configuration differences
| Surface | Production | Staging |
|---|---|---|
| Conversation routes `/api/ask/v1/*` | absent | present (commands + events) |
| Inference gateway/accept/worker | absent | present, `openrouter/free` |
| Authorizer | none for conversation | `2ccoxu` → adapter v11 |
| Events streaming | absent | function URL + OAC |
| Cognito pool | prod `7GELbwTCI` | staging `jXAjAdTj5` |
| Experience layer | prior bundle | premium (this assignment) |

## Secure staging sign-in for Antonio
See `OWNER-WALKTHROUGH.md` §2. The qualification password is held in Secrets Manager
(`paige-cloud/staging-ask-qualification-staging-ask-owner`, us-east-2) and retrieved by the Owner
via the AWS console — never written into reports, code or screenshots.

## Deficiency ranking (before → addressed)
1. Redundant chrome (masthead + icon rail + sidebar) → consolidated single sidebar + compact topbar.
2. Empty new-conversation void → personalized welcome, suggestions, recent continuation.
3. Nested-box composer → single rounded adaptive surface with clear Send/Stop.
4. Plain message presentation → reading-width transcript, user bubbles, markdown/code/tables, per-message Copy/feedback/Read Aloud.
5. Weak dark theme + contrast → refined midnight-plum dark; light gold label contrast fixed (Lighthouse a11y 96→ target 100).
6. Responsive gaps → mobile drawer + tablet sidebar verified at 390/768.