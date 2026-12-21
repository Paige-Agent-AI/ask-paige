# Ask PAIGE — Owner walkthrough (non-technical)

Prepared 2026-12-19 for Antonio Cook. No developer tools, terminal commands or configuration
are needed at any step.

## 1. Open the application
- **Staging (live, qualification):** `https://dzckkyrt71wtk.cloudfront.net/app/`
  (default CloudFront HTTPS domain, Owner-authorized temporary staging; production
  `https://ask.paigeagent.ai/app/` remains unchanged until independent assurance and
  your final approval).
- Sign-in page: `https://dzckkyrt71wtk.cloudfront.net/account.html`.
- **Today, for a look-and-feel preview:** the local controlled demonstration at
  `http://127.0.0.1:4174/app/` on the engineering machine (simulated replies — NOT genuine
  model responses; clearly labelled as such).
- **Status (Dec 19, evening):** the first genuine conversation on staging is complete and
  verified — word-by-word streaming, mid-response interruption with immediate continuation,
  contextual follow-ups, saved reopen, sign-out/sign-in restore, and second-account privacy
  all exercised with the free PAIGE Auto model at $0 inference cost. One naming glitch was
  found and fixed during qualification (a free model briefly introduced itself by its own
  name); PAIGE now correctly answers "My name is PAIGE" even in older conversations.

## 2. Sign in
1. The sign-in page asks for your email and password. For staging use the approved
   qualification account `staging-ask-owner@paigeagentai.test`; its password is held in
   approved custody (Secrets Manager `paige-cloud/staging-ask-qualification-staging-ask-owner`)
   and is delivered to you through that channel — it is never written into reports or code.
2. Enter them and press **Sign in**. You arrive directly in the workspace — no extra steps.
3. If a session expires, the app returns you to sign-in; signing in again restores everything.
4. **Obtaining the staging password securely (Owner):** open the AWS console → Secrets Manager →
   region **US East (Ohio) us-east-2** → secret
   `paige-cloud/staging-ask-qualification-staging-ask-owner` → “Retrieve secret value”. The email and
   password shown there are the staging sign-in credentials. They stay in your AWS custody; they are
   never written into reports, code or screenshots.

### Your personal account (recommended)
A personal staging identity has been provisioned for you with full membership:
- **Email:** `antonio.cook@paigeagent.ai`
- **Password:** AWS console → Secrets Manager → us-east-2 →
  `paige-cloud/staging-ask-personal-antonio` → “Retrieve secret value”.
Sign in at the staging URL with that email + password. Your conversations are private to your account
(derived account number shown bottom-left). You can change the password later via the account service;
the initial value lives only in your AWS custody.

## 3. What PAIGE can actually do today
- Hold a natural, warm, intelligent conversation in your browser, with replies that stream
  word-by-word as she thinks.
- Remember what you said **within a conversation** and answer contextual follow-ups.
- Stop mid-response when you ask, and continue immediately with a new direction.
- Save every conversation; reopen any of them later, exactly as you left them.
- Keep your conversations private to your account (a second account sees nothing of yours).
- Tell you honestly what she is and what she cannot do (she runs on a third-party free model
  through a gateway today; she is not a PAIGE-trained model yet).

## 4. What is NOT available yet (honestly)
- File uploads and dictation (buttons are labelled unavailable).
- Engineering/tool actions, Workbench execution, or browsing on your behalf.
- Memory **across** separate conversations (each conversation stands alone).
- Paid or premium models — the free PAIGE Auto route only, by design.

## 5. Suggested first conversation
1. "Good morning PAIGE. Are you online and ready to work with me?"
2. "Tell me about yourself and what you can actually help me accomplish today."
3. "My name is Antonio. I'm building PAIGE Agent AI and I want you to become my everyday working partner."
4. "What did I just tell you about myself and what I'm building?"
5. Ask her for a detailed plan; while she writes, press **Cancel** in the working panel;
   then immediately ask for a shorter alternative instead.
6. Refresh the page and reopen the conversation from the left sidebar — everything is there.
7. Sign out (account menu, bottom left) and sign back in — the same conversation returns.

## 6. Interrupting and continuing
- While PAIGE is writing, the working panel shows **Cancel**. Press it: she stops promptly,
  the reply is marked interrupted (nothing half-finished is saved as complete), and you can
  type your next message immediately.
- If a reply had already finished when you press Cancel, the app honestly says the
  cancellation was too late and keeps the completed reply.

## 7. Reopening previous conversations
- The left sidebar lists your saved conversations, newest first. Click one to reopen it.
- Reopening never re-runs the model: no extra cost, no duplicate replies.

## 8. If something goes wrong
- Messages are plain and actionable: capacity exhausted, service unavailable, or held
  pending confirmation — your message is always saved and the notice tells you the next step.
- Unsent draft text survives a page refresh.
- Nothing requires technical intervention; if a notice persists, sign out and back in.

## 9. Evidence
Sanitized screenshots of the genuine staging experience (first reply, working panel,
interruption notice, reopen restore, second-account denial, PAIGE name verification,
restart restore) plus the full journey record and headless qualification JSON are in
`evidence/staging-journey/` and summarized in ANT-168; they contain no credentials or tokens.
