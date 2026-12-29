# AskPAIGE Desktop Testing & Qualification Standard v1.0

Adopted by Owner direction 2026-12-29. Governing records amended by reference — this standard **adds**
requirements; it does not relax or replace any existing acceptance criterion, milestone ID, evidence
class or authority boundary.

Applies to: Ask PAIGE desktop (Tauri/WebView2/Rust), its hosted counterpart, and the release candidates
promoted under *Mainline Protection & Owner-Approved Promotion*.

---

## 1. Principle

We do not invent testing technology. Tauri and Microsoft publish supported ways to qualify an app built
on this stack, and we use those. Where a supported method is unavailable, we say so with evidence instead
of substituting a bespoke harness that quietly measures something else.

**Test results are only as current as their reproducibility.** A historical PASS that cannot be reproduced
from a pinned artifact is recorded as history, never counted as present acceptance.

---

## 2. Five qualification layers (all required, none substitutable)

| Layer | Scope | Method | Cannot be replaced by |
|---|---|---|---|
| **L1 Business logic & unit** | pure decision logic, state machines, eligibility, redaction | `cargo test --lib`, `node:test` for JS logic | L2–L5 |
| **L2 Frontend component & IPC integration** | render decisions over real turn-evidence shapes; IPC contract between UI and commands | component tests plus mocked Tauri IPC (documented approach: v2.tauri.app/develop/tests/mocking) | L1 |
| **L3 Native desktop end-to-end** | real window, real clicks, real rendered result | supported desktop automation (see §3) | L1+L2 |
| **L4 Native authorization & security** | native confirmation gate, broker scope, protected paths, DPAPI, CSP, static config | `npm test` / `test:security`, `test:security:runtime`, `test:broker:runtime`, deliberate-bypass assertions | any other layer |
| **L5 Independent customer-journey verification on the release artifact** | the Founder's actual experience, judged by a reviewer who did not author the change | Replica-based journey benchmark against the promoted artifact | everything else |

**L5 is independent by role, not by hope.** The author of a change does not sign its journey acceptance
(the existing non-author review rule, applied to acceptance rather than code).

Pure-function and unit tests are welcome and cheap — and they are **not** customer evidence. A journey
that was never run against a real artifact stays UNVERIFIED no matter how green the suite is.

---

## 3. Supported automation, evaluated before adoption

| Candidate | Source | Declared licence | Status |
|---|---|---|---|
| `tauri-driver` | tauri-apps | MIT OR Apache-2.0 | evaluate — WebDriver shim for Tauri (v2.tauri.app/develop/tests/webdriver) |
| `@wdio/tauri-service` + WebdriverIO | webdriverio | MIT | evaluate — fits an npm-based toolchain |
| Microsoft Edge WebDriver (`msedgedriver`) | Microsoft | Microsoft software licence, not redistributable | evaluate — **must be version-matched** to the installed WebView2 runtime (currently 159.0.4402.78) |
| Windows UI Automation (UIA) | OS built-in | none (OS API) | fallback for native control inspection when a browser channel is unavailable |
| Playwright `_append`/CDP | Microsoft docs (learn.microsoft.com/…/webview2/how-to/webdriver) | Apache-2.0 | conditional — depends on a working WebView2 debug channel |

Adoption gate before any of these enters the repo: pinned version + SHA, licence and redistribution terms
recorded in the **Living technology and integration register** (per the existing Skill-Forge / RE-skill
review rule), script and dependency review, no telemetry, no network calls during tests beyond the
loopback fixture, and a documented command that reproduces the run from a clean checkout.

---

## 4. Artifact separation — release security as a tested property

1. **Three lanes, three targets.** `target/` = release candidate; `target-test/` = test-feature build;
   no lane writes to another's artifact. `verify-packaging.mjs` classifies each image and a suite must be
   run against the lane it declares.
2. **Test capability never ships.** `insecure-test-bypass` skips the native owner-confirmation dialog and
   trusts a self-signed MCP certificate. `ops/promote.ps1` therefore refuses at **both staging and
   promotion** any executable containing compiled-in test markers
   (`TEST-ONLY local harness gateway`, `broker_test_force_readback_failure`). Guard proven in both
   directions: test image refused with no custody directory created, release image unaffected.
3. **Verify, don't infer.** The security property "release cannot be automated or debugged" must be
   asserted positively — an inspection of the shipped artifact (feature markers, presence/absence of the
   devtools code path, static capability/CSP audit) — not deduced from the fact that a debug attach
   happened to fail today.
4. **No automation server in the product.** No embedded listener, no debug endpoint, no elevated test
   command compiled into a release image, no exception for "just this once".
5. **Mainline Protection stays above all of this.** No test, benchmark or agent may write the owner's
   installed app; promotion happens only on a recorded owner go-live.

---

## 5. Known current limitation (recorded, not hidden)

As of 2026-12-29 the WebView2-hosted CDP channel does not attach on this workstation:

- stock **Edge 159** with `--remote-debugging-port=0` writes `DevToolsActivePort` and answers
  `/json/version` HTTP 200 — the machine, runtime family and security posture are fine;
- our **test-feature** app starts normally (window `Ask PAIGE`, 18 `msedgewebview2.exe` processes, full
  `EBWebView` profile), and the browser process command line contains both
  `--remote-debugging-address=127.0.0.1` and `--remote-debugging-port=…`, yet no `DevToolsActivePort`
  file is written and no port binds;
- no Edge/WebView2 policy exists in HKCU or HKLM that could suppress it, and compiling
  `tauri/devtools` into the test image did not change the outcome.

Investigation was time-boxed to 45 minutes and stopped on evidence rather than repeated rebuilds.
Consequence: **L3 and L5 cannot currently run**, so RC11/RC12 are qualified at L1, L2 (partial) and L4
only, and that gap is stated on the release record. Next step is the supported WebView2 WebDriver route
(§3) plus a test-only explicit `AreDevToolsEnabled` inspection so §4.3 is verified directly.

**Suites that reference this channel must fail loudly rather than skip silently.** A skipped suite must
never appear as a pass, and any suite that cannot run is reported as UNVERIFIED with the reason.

---

## 6. Release record requirements

Every candidate staged for owner-approved promotion carries: artifact hash, source branch + commit,
embedded build stamp, per-layer results with exit codes, the suites that could not run and why, the
verified rollback image, and the independent journey verdict (or its absence). Claims about installed
state carry an as-of timestamp and a hash-first anchor per the record-currency rule.
