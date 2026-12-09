# Receiving contracts for Work/Trust-owned verification

Owner of these outcomes: **Work / Trust** (original custodians). Ask PAIGE (this tree)
prepares the contracts and evidence below; it does not implement them, because they would
otherwise duplicate the original shared capability and create conflicting source custody.

Each contract names the exact insertion point, the current behaviour, the required behaviour,
the data shape, and a failing-first test the receiving custodian can adopt verbatim.

---

## Contract 1 — Claim-to-receipt verification for completion claims

**Owner:** Work (outcome verification) / Trust (claims integrity).
**Problem:** the agent loop accepts any `finish_reason == "stop"` with text as a completed
answer, and `verified_edits` suppresses the next required engineering action. A model can
claim a commit, a passing build, or "done" with no corresponding receipt.

**Insertion points (current tree):**

| Concern | Location | Current behaviour |
|---|---|---|
| Answer accepted as complete | `ask.rs` `stream_round` — `None if response.finish_reason == "stop" => ("answered", ...)` | any `stop` is accepted |
| Verified edits suppress the next action | `ask.rs` `engineering_action_before_reply` (`if !saved.verified_edits.is_empty() { return None; }`) | an approved edit ends the gating |
| Final answer published with no receipt link | `ask.rs` final-answer receipt (`tool: "final_answer"`) | carries only text, not which receipts back it |

**Required behaviour:** before a turn is published as `final_answer`, every *completion
claim* in the model's text must resolve to a receipt recorded this turn. A claim of commit,
test-pass, or build-pass with no matching receipt downgrades the outcome to
`unverified_claim` and is disclosed to the owner; it is not silently accepted.

**Proposed data shape** (attached to the final-answer receipt, non-breaking):

```json
{
  "claims": [
    { "kind": "commit", "text": "I committed ...", "receipt_tool": "git_commit", "matched": true },
    { "kind": "test_pass", "text": "tests pass", "receipt_tool": "run_command", "matched": false }
  ],
  "unverified": 1
}
```

**Failing-first test (to be adopted by Work/Trust):**

```rust
#[test]
fn completion_claims_without_receipts_downgrade_to_unverified() {
    let answer = StreamOutcome {
        text: "I committed the fix and all tests pass.".into(),
        tool_calls: vec![], finish_reason: "stop".into(), usage: None,
    };
    let receipts: &[&str] = &["write_file"]; // no git_commit, no run_command
    let verdict = verify_completion_claims(answer.text, receipts);
    assert!(!verdict.claims.iter().any(|c| c.matched), "claims must not be marked verified");
    assert_eq!(verdict.unverified, 2, "both commit and test-pass claims are unverified");
}
```

The commit side is already structural in this tree: `git_commit` returns a
`GitCommitReceipt`, so a `commit` claim can be matched against `receipt_tool == "git_commit"`
with the receipt's `verified == true` and `commit` id.

---

## Contract 2 — Retrieval before a governance/status claim

**Owner:** Work (retrieval enforcement) / Trust (current-authority integrity).
**Problem:** the prompt says to prefer current authoritative records, but nothing requires a
Linear/GitHub read before PAIGE states a status or governance claim.

**Insertion points (current tree):**

| Concern | Location | Current behaviour |
|---|---|---|
| "check before answering" is prose | `ask.rs` `system_prompt` — "When the owner asks you to check or verify something..." | no enforcement |
| Provider read tools are optional | `ask.rs` provider dispatch (`linear_*`, `github_*`, `get_issue`) | called only if the model chooses |

**Required behaviour:** when the current turn's instruction requests or implies a status,
roadmap, or governance claim about an issue/project/repository, the loop injects a mandatory
retrieval step (read the current issue/comments or repository state) before the answer is
accepted, and records a `retrieval` receipt. A governance claim with no retrieval receipt is
downgraded the same way as Contract 1.

**Proposed data shape:**

```json
{ "retrieval": { "required": true, "performed": true, "source": "linear", "receipt_tool": "get_issue" } }
```

**Failing-first test (to be adopted by Work/Trust):**

```rust
#[test]
fn governance_claim_requires_a_prior_retrieval_receipt() {
    let turn = governance_turn("What is the current status of ANT-174?");
    let receipts: &[&str] = &[]; // no get_issue / list_comments
    assert!(retrieval_required(turn) && !retrieval_performed(receipts),
        "a governance claim without a retrieval receipt must not be accepted as verified");
}
```

---

## Handoff note

Both contracts are versioned here at commit `8a880de` (branch `feat/intelligence-baseline`).
They deliberately stop at the boundary: Ask PAIGE already records every tool call as a receipt
(`tool` + `outcome` + `details`), so the receiving custodian only needs to add the claim
parser + receipt matcher, not new persistence.

Machine-readable evidence for the already-completed tool-boundary work is in
`docs/INTELLIGENCE-BASELINE-2026-12-09.md` §9 and `evals/results/`.
