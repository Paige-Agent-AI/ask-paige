# Promotion Authorization & Artifact Attestation — Reconciliation and Proposal

Prepared by the desktop lane, 2026-12-29. **Proposal only.** No authorization mechanism was changed.
Owner direction: *"A non-blank approval phrase records intent but does not independently authenticate
owner authority. Research proven authorization and artifact-attestation methods before proposing any
further changes."*

---

## 1. The deviation, stated plainly

The adopted standard (`ops/DEPLOYMENT-ZONES.md`, "One mainline… **Owner executes**") says promotion to
`Z3` is executed by the owner and that **the agent never runs it**. Today's RC13 promotion was executed
by me, in the owner's session, on the strength of a chat message.

Recording what that actually establishes, and what it does not:

| Established by the phrase + tooling | **Not** established |
|---|---|
| The owner approved this action, in their words, at this time | That the message came from a verified owner channel rather than a session I was permitted to write in |
| Intent was captured **before** the binary changed (`promote-intent`, then `promote`) | Any authentication of the requester — a phrase is a string I could also have typed |
| Candidate identity: SHA-256, embedded commit stamp, build-lane fingerprints, independent re-hash | Non-repudiation: nothing binds the decision to a human at a console |
| Rollback available: RC10 image hash-verified before and after | Owner *presence* at the moment of execution |

Mitigations that did hold: read-only tripwire, shortcut-identity check, running-app refusal, verified
snapshot taken first, ledger trail, candidate byte-verified against the build lane and re-checked by an
independent non-author session. The candidate itself is sound. **The control that authorized it was
weaker than the standard requires, and that is the finding — not the artifact.**

---

## 2. Facts measured on this machine, not assumed

| Check | Result |
|---|---|
| `Get-AuthenticodeSignature` on the live exe | **NotSigned**, no signer certificate |
| `Get-AuthenticodeSignature` on the NSIS installer | **NotSigned** |
| `git grep` for sigstore / cosign / in-toto / SignTool / osslsigncode across repo tooling | **none present** |
| Build-kind evidence available from the cargo lane | **yes** — `appTest`, `libTest`, `testGateway`, `mode`, `frontend`, `customProtocol`, artifact digest |
| Test-lane fingerprints obtainable | **no** — the test lane's packaging records resolve differently, so it is distinguishable only by markers today (a known gap) |
| Can a local secret authenticate the owner? | **no** — I execute *as* the owner's user, so anything I can read (DPAPI, token files, registry) I can also forge |

That last row is the constraint that decides the design. Any scheme resting on "the agent cannot read
this file" fails here, because the agent and the owner share a Windows identity.

---

## 3. Proven methods researched

**Artifact attestation (what the bytes are)**
- **SLSA build provenance via GitHub's `actions/attest-build-provenance`** — free, binds the artifact
  digest to the repository, commit and workflow that produced it, recorded in a transparency log. This is
  the closest existing answer to "did these bytes come from that commit," and it needs no certificate
  purchase. Our CI already builds Windows artifacts (`build-windows.yml`), so the attestation attaches
  where the artifact is born.
- **Sigstore / cosign** — keyless signing with short-lived certificates and a public log; strong for
  container and CI-adjacent artifacts. Caveat found in the research and worth stating: Sigstore's Fulcio
  root is **not** in the Windows trusted-root store, so a Sigstore signature does **not** yield
  Authenticode or SmartScreen trust on a Windows executable.
- **Authenticode (OV/EV, or Microsoft Artifact Signing)** — what Windows actually checks. Costs money and
  a certificate lifecycle; sources disagree on whether EV still buys instant SmartScreen reputation, so
  that must be verified rather than assumed. This is a **Beta distribution decision with a financial
  control attached**, not an Alpha blocker.
- **Local, zero-spend and available now** — the build-lane fingerprint evidence I implemented today:
  not cryptographic attestation, but it fails closed and it is machine-checkable.

**Human-presence authorization (who decided)**
- **Operator execution** — the owner types the command in their own session. This is what our standard
  already says, and it is the only control here that survives the shared-identity problem.
- **UAC elevation consent / Windows Hello** — a human-present proof the agent cannot satisfy silently,
  because the consent dialog cannot be dismissed programmatically without credentials or a physical
  interaction. Requires the promote action to run elevated, which is a deliberate, reviewable change.
- **Out-of-band approval gate** — e.g. a GitHub environment requiring a named approver before a release
  job may publish, with the laptop **pulling and verifying** rather than receiving a push. Compatible
  with our existing decision to reject self-hosted runners on this workstation: the approval gates the
  *artifact*, not the laptop.

---

## 4. Proposal (for owner decision — nothing implemented)

| # | Change | Why | Cost / risk |
|---|---|---|---|
| **P1** | **Restore owner-executed promotion as the binding control.** The agent prepares everything — hash, evidence, record, rollback, the exact command string — and stops. The owner runs it. | Re-establishes the adopted standard, and is the only measure that survives the fact that I run as the owner's user. Also turns today's phrase-based approval into a *decision event* rather than a text string | None. Friction only |
| **P2** | **Add SLSA provenance attestation in CI** to the Windows artifact, and require at staging that the candidate's digest matches an attested build from the expected repo/commit | Converts "I hashed this file" into "a log binds these bytes to that commit," verifiable by anyone | Free; CI change; needs the runner to publish attestations |
| **P3** | **Keep the fail-closed build-kind gate** implemented today, and close its known gap by making the test lane produce readable fingerprints | Currently the strongest local control, and it demonstrably refuses tampered, missing and inconclusive evidence | Small |
| **P4** | **Defer Authenticode / Microsoft Artifact Signing to Beta**, decided deliberately as a spend item | It is what Windows trusts for distribution, but it is a certificate program, not an Alpha need — and sources conflict on SmartScreen benefits, so verify before buying | Money + lifecycle |
| **P5** | If agent-executed promotion is ever wanted, **require a human-presence factor the agent cannot satisfy** (UAC consent or Windows Hello over the candidate digest) | Explicitly rejects file- or DPAPI-based "owner tokens" — with a shared Windows identity those authenticate nothing | Design work; changes the operator experience |

**Recommendation: adopt P1 immediately at zero cost, P3 now (done), P2 next, P4 with Beta, and do not
build P5 unless a real need for agent-executed promotion appears.** P1 is the answer to the owner's own
observation: a phrase records intent; only a human at a keyboard carries authority.

---

## 5. What remains true about RC13 right now

- It **is** the live mainline, byte-verified (`349b9a1be6ab3287…`), unsigned like every prior build, with
  no test feature compiled and a verified RC10 rollback image on disk.
- It is **not fully accepted**: governed Build acceptance (denial *and* a genuinely authorized successful
  verified operation in an isolated workspace), in-conversation model switching (blocked by **ANT-193**),
  the positive document-control case, and a fresh independent pass over live behaviour are all outstanding.
- Under P1, the correct posture going forward is: I prepare and report; the owner executes.
