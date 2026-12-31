> **Governance reconciliation 1 (Owner, 2026-12-30):** historical snapshot. The standing
> "permanent owner-only" / "production = owner-reserved until explicitly delegated (qualified + specifically authorized)" phrasings below are superseded: those
> are current owner-reserved operations, delegable by explicit Owner decision through a qualified,
> specifically authorized path - never a permanent identity exclusion. Active baseline:
> `docs/governance/AGENTS-2026-12-30-r1.md`.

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
| Promotion/production/finance | owner-reserved | reserved | reserved | reserved | owner-reserved until explicitly delegated + qualified (not a permanent identity exclusion) |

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


## Execution log (mandate sweep, Dec 30 ~20:4xZ) - status per gap

| # | OpenCode capability | PAIGE before | After RC22b (building now, fae3023) | Residual |
|---|---|---|---|---|
| 1 | arbitrary shell | none (3 fixed test cmds) | **terminal_run/terminal_status** - platform risk-classified, privileged = owner native approval (token never reaches model), argv-only, worktree-bound | per-command UI approval is exactly his stated approval-authority; no capability gap |
| 2 | file create/edit anywhere granted | text edits only | write_file (targeted) + create_word/xlsx/pdf + drafts persisting (RC21 mounts) | binary file copy/move = via terminal_run now |
| 3 | full git lifecycle | reads on plan; commit on NO lane | commit, branch/worktree create/select on Build; push armed (flag on, paige/** only) | PR/merge = P2 (RC24); production = owner-reserved until explicitly delegated (qualified + specifically authorized) |
| 4 | web read/search | read_public_url live | live | WDI-2 provenance enriching |
| 5 | business integrations | reads only | 18 write-tool allowlist entries PERSISTED LIVE (Linear/Notion/GitHub), visible in Build sessions, per-call native confirm | verified persisted against running app |
| 6 | register/records | digest only ("empty" confusion root cause) | digest accurate; paged content reads = RC23 lane item | her Task A overlap avoided |
| 7 | images/voice/window | generate_chat_image, voice, capture | live product features | - |
| 8 | subagents | none offered | specialist team routing live (RC17) + team_task selection | agent CREATION = mandate roadmap (P3+ tiers) |
| 9 | scheduling/automation | none | gap | RC24+ design item (owner's timer question pending) |
| 10 | system admin/elevation | none (I run unelevated too) | excluded at platform layer (relay script literally refuses elevation) | parity already true - I don't have it either |

**Process incident (second of day, root-caused):** the round-12 reviewer's byte-exact restore collided with uncommitted lane edits in the SHARED worktree and nearly destroyed the terminal patch. Policy fixed immediately: **all future review sessions get dedicated detached worktrees (`git worktree add --detach`) - never the live lane tree**; reviewer prompts updated going forward. The extended tripwire then caught my own mid-patch omission (PREDICATE-ONLY terminal_run) - the automation working where the humans missed.

**RC22 (a5b1726/8BD33E5E) promotion status:** WITHDRAWN per its own release-record correction pending - round-12 proved its build-lane unlock dead (workflow template gate). RC22b supersedes it as the promotion candidate; artifact + lineage will be re-staged on build completion, record rewritten, then the owner gets the one-line promote command.
