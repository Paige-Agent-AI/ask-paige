# Build provenance — `opencode/combined58` (Ask PAIGE desktop)

Recorded 2026-12-28 (UTC). Purpose: this branch is the first point at which the currently shipped
candidate exists **inside** the authoritative Ask PAIGE repository with complete provenance,
reviewable changes, reproducible build instructions and verified recovery.

## Lineage

- **Authoritative baseline:** `Main50` — Build 50 source, held in custody at
  `C:\Users\tonig\paige\custody\OPENCODE-TRANSFER-20261227-2355Z\Main50\source`.
- **Established fact:** before this branch, no reference in `Paige-Agent-AI/ask-paige` contained the
  Main50 lineage. Verified by `git cat-file -e <ref>:src-tauri/src/outputs.rs` returning negative for
  `origin/codex/ask-a02-recovered-source-20261221`, `recovery/desktop-20261225`, `up/main` and the
  `opencode/fix-a-b-evidence-indicators` HEAD. Files such as `outputs.rs`, `qa_profile.rs`,
  `WorkbenchOutputs.tsx/.css`, `DocumentCopy.tsx`, `answerTable.ts`, `desktopReading.ts`,
  `outputReview.ts`, `AnswerParagraph.tsx` and `AnswerFile.css` existed only as a custody copy.
- **Working tree:** `C:\Users\tonig\paige\work\combined52\source` (Main50 plus all increments).
- **Parent commit of this branch:** `3165641` (`recovery/desktop-20261225`).

### Copy method and lineage reconciliation — verified, not assumed

Candidate files were copied **additively** (`robocopy /E`, excluding `node_modules`, `dist`,
`src-tauri/target`, `.git`, `gen`) over the checked-out lineage. `/MIR` was rejected after a dry run
showed 300 repository files outside the candidate's scope, which a mirror would have purged.

The resulting branch tree is therefore **parent ∪ candidate, candidate winning on conflict**. That
union was then reconciled file-by-file against the parent commit:

- Files tracked at parent `3165641`: **544**
- Parent files absent from the candidate directory: **300**
- Of those, files inside `src/` or `src-tauri/`: **0**

So the increments removed **no application source**. Every residue entry is non-source repository
content that the Main50 snapshot never carried — `recovery/` (133), `website/` (95), `docs/` (30),
`evidence/` (25), `.agents/skills` (4), plus `README.md`, `AGENTS.md`, `PRODUCT.md`, `.gitignore`,
`.github`, `RELEASE-CANDIDATE.md`, `RECOVERY-MANIFEST.md`, `OWNER-WALKTHROUGH.md`, `ANT-168.md`,
`CONTINUATION.md`, `ant-176-ack.md`, `worktrees/` and `.vscode`. Because the copy was additive, all
of them **remain present in this branch**; none were destroyed.

Conversely, the branch adds the Main50-lineage source that no repository ref previously contained
(`outputs.rs`, `qa_profile.rs`, `WorkbenchOutputs.tsx/.css`, `DocumentCopy.tsx`, `answerTable.ts`,
`desktopReading.ts`, `outputReview.ts`, `AnswerParagraph.tsx`, `AnswerFile.css`).

Integration posture: this branch is reviewable and non-destructive by evidence, not by
assumption. Reconciling intent of individual docs/evidence files against the increments remains an
ordinary review activity, not an unresolved custody risk.

## Environment qualification for the connector write journey (F6)

Verified against the bundled GitHub MCP Server 2.2.0 binary that ships with the app, by static
inspection of `target/release/providers/github-mcp-server.exe` (no credentials used, no spend):

| Requirement | Result |
|---|---|
| `create_pull_request` advertised | **yes** |
| `pull_request_read`, `list_pull_requests` | **yes** |
| `issue_write`, `issue_read`, `list_issues`, `search_issues`, `add_issue_comment`, `create_issue` | **yes** |
| Policy names in `connected_tools.rs` match live tool names | **yes** (`issue_write` and `pull_request_read` are the server's real names, so allowlist entries bind to something) |
| `merge_pull_request` present in server but **not** in the write allowlist | correct — merging stays unauthorised |
| Default allowlist in live config | `github::create_pull_request`, `github::issue_write` |
| Head branch on origin | `opencode/combined58` @ `45f6699d8aec…` |
| Base branch on origin | `recovery/desktop-20261225` @ `3165641f41…` |

Conclusion: F6 is not blocked by capability absence, name mismatch, missing allowlist entry or a
missing remote branch. The pull request is to be created by **PAIGE through her governed GitHub
connection** as an engineering acceptance exercise (Owner direction 2026-12-28); OpenCode supports
by resolving environmental defects only and does not substitute its own execution for hers.

## Increment chain and review artifacts

| Increment | Substance | Custody patch | Patch SHA-256 |
|---|---|---|---|
| combined53 | Sovereign unlock gate correction | `combined53-unlock.patch` *(superseded on disk)* | — |
| combined55 | work-in-progress surface | `combined55-work-in-progress.patch` | `a569d34c…` |
| combined56 | Option A connector write allowlist + UI/UX pass | `combined56-option-a.patch`, `combined56-final.patch` | `aff7b7f6…49a4a`, `6d9f013d…4bff` |
| combined57 | route reachability, mid-conversation switching, batch policy | `combined57.patch` (1,642 lines) | `f6820751fb41d600627d62e992c211b203fcd6fd9890db18ae27e3524f86c1c0` |
| **combined58** | Go reachability honesty, no-project Build copy, read-only connectors on pinned Go | `combined58.patch` (1,744 lines) | `35aaa9cbbd340232636ea372cbd31cdce30d21fc17054b286cbd0d32526604b7` |

Each patch is a complete `git diff --no-index` against Main50, so any later patch subsumes earlier
ones; no increment evidence depends on the superseded `combined53-unlock.patch` filename.

Per-file delta hashes vs Main50 (combined58): `project.rs 5f8fe0459e608b1f` · `ask.rs f15d7035f1fb044d`
· `lib.rs 023b8e3c1c22edb1` · `build.rs 4435e88efa42da5b` · `AskPaige.tsx 2e9612c74ab03e35`
· `AskPaige.css 58e501f5a7d4dbf4`.

## Reproducible build

Toolchain on the build workstation: Node **v24.18.0**, npm **11.16.0**, Rust per
`rust-toolchain.toml` (1.100.0), Vite 8.4.6, React 19.3.1, TypeScript 7.1.2.

```
npm ci
npm run build            # tsc && vite build
npm run build:windows    # prepare verified GitHub MCP Server, then tauri build --bundles nsis
```

Release configuration: `src-tauri/tauri.windows-release.conf.json`, feature
`tauri/custom-protocol`. Preflight requires ≥3 GB free on the volume.

## Verification recorded before install (combined58)

- `cargo test --lib` — **310 passed, 0 failed**
- `npx tsc` — 0 errors; `vite build` — 278 modules, clean
- Release warnings: 8, equal to the Build 50 baseline (no new classes introduced)
- Static security suite — **45/45** against the shipped executable
- Pre-commit scan: no credential-shaped strings (`sk-`, `ghp_`, `github_pat_`, `xox[bap]-`,
  private-key blocks, embedded bearer tokens); no runtime or customer stores (`chats.json`,
  `gateways.json`, `mcp.json`, `projects.json`, `.env`) present in the tree

Artifact hashes:

- Executable `DB8CA689FA700BA14929E300535060101CB5861660AB19E1F777E68F11A0F8D2`
- NSIS installer `D99B1C5264770F26B0B95683C15E506211842B3D37610775F17DEE018D3E547E` (9.62 MiB)

## Verified recovery

Installed by replacing only `ant174\paige-desktop.exe`; shortcut, profile and stores untouched.
No in-flight checkpoints existed at swap time. Hash-verified rollback images in
`%LOCALAPPDATA%\PaigeDesktop\ant174\rollback\`, including:

- `paige-desktop.pre-20261227-233337.exe` = combined57 `90DF49DB23B55573FCA00F1D20CA95CE39E018A228141031A89903372D2BB122`
- `paige-desktop.pre-20261227-222028.exe` = combined56 `AF402068A78BCCCFB4697E830A6B55E48C3611627E0983B90B8E5BD37BEE0E3D`

Restore procedure: stop `paige-desktop`, copy the chosen rollback image over
`ant174\paige-desktop.exe`, confirm its SHA-256 equals the recorded value above, relaunch.

## Not in git, by design

Credentials (DPAPI-protected in `%APPDATA%\paige-desktop`), conversation and gateway stores,
protected acceptance evidence, release archives, and `ACCEPTANCE-REGISTER.md`. The register remains
in custody at `C:\Users\tonig\paige\custody\ACCEPTANCE-REGISTER.md` and is referenced, not copied.

## Verification-method correction (matters for every runtime claim in this file)

Earlier tonight, installs appeared to "exit silently" within a minute: the process was present at
the end of the launching command and absent from a later command, with no panic output, no stderr
and no Windows Application-Log or WER events. That was **not** an application defect. It was the
agent shell: a process started with `Start-Process` from a tool command is a child of that command's
Windows job object, and it is terminated when the command completes.

Tested and confirmed: launching the identical binary detached via
`Invoke-CimMethod Win32_Process Create` produced PID 237412, still alive and `Responding: True`
with window "Ask PAIGE" 40 seconds later, checked from a **different** command. Stdout and stderr
redirects from a job-bound launch were empty with exit code unretrievable.

Consequences, stated plainly:
- Every "app relaunched and running" line above was verified only *inside* the launching command and
  therefore only proves the binary starts; it never proved persistence.
- Owner launches via the desktop shortcut are unaffected by this artifact.
- Any future runtime qualification of PAIGE must be launched detached (WMI/Scheduled Task) or by the
  owner, and re-checked from a separate command. This is now a benchmark validity requirement, not a
  footnote: **F7 (persist) and F8-style recovery claims are invalid if measured from a job-bound
  launch.**

## combined59 - conversational operating-context resolution

Installed 2026-12-28 00:18 (local). Executable
`A77A350BA6DC56D5CC731929486615C5B470E06E73E8F60BCE2AC0D4D32C59C9`; rollback
`paige-desktop.pre-20261228-001839.exe` verified as combined58 `DB8CA689FA700BA14929E300535060101CB5861660AB19E1F777E68F11A0F8D2`.
Review patch `combined59.patch`, 2,018 lines,
`e078530608ca75cb757ff53625feb52a427c79ae63b8c44a35900858dbed20c8`. Per-file delta hashes vs Main50:
`project.rs 5f8fe0459e608b1f` · `ask.rs 9948799d13a66515` · `lib.rs 023b8e3c1c22edb1` ·
`build.rs 4435e88efa42da5b` · `AskPaige.tsx 8e2e755b3b8c271f` · `AskPaige.css 58e501f5a7d4dbf4`.
Branch `opencode/combined59` continues the reconciled lineage from `5894660`; only `ask.rs` and
`AskPaige.tsx` changed relative to combined58, matching the intended change set.

Verification: cargo test --lib **314/314** · tsc 0 · vite clean (278 modules) · release warnings 8
(= Build 50 baseline) · static security **45/45** · Impeccable detector zero findings on the three
touched surfaces. Safe checkpoint: 0 in-flight checkpoints, app not running, PAIGE's
`work\paige-dev-01` (`paige/inventory-exercise`) untouched including its untracked assignment file.

What combined59 adds, and what it deliberately does not:

- `discover_projects` (read-only) and `attach_project` on the agent surface. `attach_project` requires
  a path **and** a one-sentence reason, confirms natively through the existing
  `chat_pin_workspace`/`confirm_project_binding` path for saved chats (or `native_confirm` for an
  unsaved turn), and only then calls `broker_grant_root` - which itself enforces
  `scope::is_authorized_root`, so a folder outside the owner's Computer Access scope cannot be
  granted regardless of request. Verified beforehand: `broker_grant_root` performs **no** confirmation
  of its own, which is why the confirmation was placed ahead of it rather than assumed.
- The `wants_files` classification field was **removed**, on owner instruction, and the classifier is
  advisory: `missing()` never blocks a send. Tests assert both that ordinary conversation reports no
  prerequisites and that file-changing tools (`write_file`, `run_command`, `git_commit`,
  `provision_worktree`) never survive a cleared surface, while the escape-hatch tools do.
- Not claimed: runtime qualification. That she actually discovers, attaches and proceeds was proven
  only at source and test level. The ECaaS catering journey (ten stages) is the qualification, and it
  belongs to PAIGE.


## Still unqualified

Runtime behaviour of a pinned Go turn in Build with the switch enabled; whether OpenCode accepts
`reasoning_effort` for Go; connector **write** end to end (depends on the live GitHub MCP server
advertising `create_pull_request`); in-app WebView2 rendering of the new permission rows at both
widths and in light theme; and the unreproduced test flake carried as an open item on PAIGE's list.

## Checkpoint classes - development versus release

To stop an unqualified checkpoint being mistaken for a shippable build, every checkpoint on this
repository is classified:

| Class | Meaning | Requirements | May be installed / merged / released? |
|---|---|---|---|
| **RELEASE** | qualified increment | built, static security 45/45, rollback hash-verified, **and** live customer outcomes verified by PAIGE with receipts | yes, at Owner discretion |
| **DEVELOPMENT** | source preserved for review, continuation and later qualification | compiles and unit tests pass; **no build, no install, no customer-outcome verification** | **no** |
| **HISTORICAL** | superseded candidate preserved for lineage | hash-verified patch in custody | reference only |

Currently:

- `opencode/combined58` @ `5894660` - RELEASE lineage, was built and installed (superseded by 59).
- `opencode/combined59` @ `286b547` - RELEASE: built, 45/45, installed as `A77A350B...C59C9` and
  still the live application on the Founder Workstation.
- `opencode/combined60-dev` - **DEVELOPMENT ONLY**. Preserves the sovereign-routing, capability-roster
  and honest-unavailability changes plus picker copy fixes. Unit tests 316/316 and `tsc` 0 pass, but it
  has **not** been built, packaged, installed or customer-outcome qualified, and research capability,
  workspace creation, skill selection, transports and OmniRoute retirement are still incomplete. It
  must not be described as production-ready, merged, released or installed before qualification.

