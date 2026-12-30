# PAIGE Access Parity — Agent-vs-Agent Matrix + Replica Workflow Benchmark

Lead-lane record, 2026-12-30, per owner directive ("give her complete read, write, create, and
every kind of access you and other agents already have; use Replica to compare what she has vs
needs"). Method: inventory from CODE/CONFIG, not vibes; Replica = workflow-level comparison
against documented peer-agent patterns (sign-in/connect/execute/recover/publish), per the pinned
instruction-only methodology. No proprietary assets copied; requirements derived.

## 1. What each agent ACTUALLY has today (verified)

| Capability | OpenCode (lead) | Codex | WebData | **PAIGE on RC17 (live)** | **PAIGE on RC22 (staged)** |
|---|---|---|---|---|---|
| Repo read/search/git-inspect | full | full | full (own scope) | **YES - bound read surface** (her 70+ receipts) | YES + attach/discover on bound surface |
| File write in worktree | full | own branches | own branches | plan-lane NO; build-card local_tool YES | YES (native approval; unchanged) |
| Shell / test execution | full | scoped | scoped | build-card run_command (allowlisted, plan-bound) | SAME (correct gates) |
| **git_commit** | yes | yes | yes | **NO - absent from every surface** | **YES (local)** |
| Worktree create/select | yes (git worktree) | yes | yes | provision only, unlock-lane | YES full lifecycle |
| **git push (dev branches)** | yes | yes | yes | NO | NO → **RC23 P1** (planned, dispatch-allowlisted) |
| PR create/manage | yes | via me | n/a | NO | → RC23+ P2 (connector layer exists) |
| Linear | MCP full | thread handbacks | n/a | linear_get_issue (read) only | read + WRITE tools iff owner allowlists routes::tool + Build + native confirm |
| GitHub / Supabase / Notion MCP | yes | n/a | n/a | reads via connector catalog; writes gated | same gate, ready to expose |
| Open web | webfetch | their lane | research infra | read_public_url (RC18+), web_search on cards | same; WDI-2 adds provenance |
| Voice / documents / canvas | n/a | n/a | n/a | YES (existing product surface) | YES |
| Acceptance register | writes it | reads cited paths | reads | **digest only** (sections+sha; no paged content read) | digest (paged read = her own sealed Task A backlog!) |
| Credentials | own env | own env | own env | **NONE - by design, all secret stores DPAPI/owner-scoped** | unchanged |
| Promotion/production/finance | NO (owner) | NO | NO | NO | NO - **permanent owner-only** |

## 2. Replica workflow benchmark (gap → evidence → change → risk)

**W1 "Do my work without the customer operating my environment"** (peer pattern: Codex CLI
approval modes; OpenCode full tool access; Claude Code permission modes)
- Gap today: binding/attach invisible on bound surfaces; mutators absent on RC17; push blocked.
- Evidence: her own receipts + this lane's surface audit (2d85946 extraction).
- Change: RC22 (staged) closes environment self-management for local lifecycle; RC23-P1 closes push.
- Risk if skipped: she remains a read-only assistant with a customer as ops team — owner-declared failure mode.

**W2 "Connect to my tools when I say so, without me configuring plumbing"** (peer: connector
consent flows, scoped tokens)
- Gap: Linear/GitHub/Supabase WRITE tools exist in code but her sessions can't see them until
  allowlist entries exist; nobody has told her WHAT to ask for.
- Change: one owner setting approval (below), then tools appear per gate; reads already work.
- Risk: overexposure if allowlist is wildcard - we propose EXPLICIT route::tool entries, deny-by-default.

**W3 "Recover and continue after interruption"** (peer: checkpoint/resume UX)
- Status: RC17/RC22 resume + byte-proof reconcile strong (round-8 verified); draft mounts RC21+.
- Remaining: relay hardening; register content paging (she flagged "empty" - digest ≠ entries).

**W4 "Publish my work where it belongs"** (peer: PR-first workflows)
- Gap: full stop today (no push). RC23-P1/P2 planned with dispatch-layer allowlist
  (`paige/**` only), revocation-gated, native confirm. Mainline/production NEVER (owner distinction).

## 3. The parity plan (what gets her to "everything agents have," in order)

1. **NOW, my lane, no owner action**: RC22 verification finishing → promotion-ready. (You click once.)
2. **NOW, my lane**: implement RC23-P1 (git_push dispatch arm + `paige/**` allowlist validation
   + native confirm + revocation gating + tests) behind a config flag, so it qualifies while RC22 ships.
3. **OWNER, one decision (I propose exact entries)**: approve connector allowlist for PAIGE:
   `linear::create_comment`, `linear::update_issue`, `github::create_pull`, `github::push` (dev refs)
   — or your edited subset — via the Models & Connections settings surface you control;
   she sees write tools in Build with native confirm the moment entries exist.
4. **RC23+**: P2 PR lifecycle via existing connector layer; register paging (her Task A backlog
   item stays sealed — separate fix belongs to me, not her arc).
5. **PERMANENT BOUNDARY (your own repeated directives; PAIGE agrees)**: native approval flow,
   protected refs, production promotion, credentials custody, financial controls — parity with
   AGENTS includes the gates agents work under, not removal of them.

## 4. Honesty notes
- Her "register is empty / 0 verified" report: partially true BY TOOL DESIGN — the digest shows
  section count + latest headings, not entries; and at 12:04 she read it before today's
  doctrine/qualification sections landed. The 85-section register is populated. Proper paged
  register reading is a REAL gap - filed to the lane (not her seal) - so she can cite her own
  acceptance state instead of guessing.
- "Everything I have" literally = my raw shell/credentials/host access. That parity is neither
  requested nor safe: agents' power in this program is bounded by design; the table above is the
  honest translation, and the permanent boundary list is stated explicitly so nobody has to guess.
