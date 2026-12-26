# Native Intelligence — runtime demo & verification protocol (execute when builds green)
Precondition checks:
0. Magnitude serving: pool ≥ 2.3 GB free at demo time (Owner apps shrink it; if 409 persists, this IS the honest blocked-state demo, then retry when room)
1. SSE shape sanity: raw stream=true request → confirm `data: {choices:[{delta...}]}` lines parse-compatible with stream_chat's BufReader loop (ureq-based Rust path is standard; verified pattern = openrouter; single live check removes all doubt)
2. Build artifacts present: worktree src-tauri target (cargo test green incl. 4 native policy tests + all 15 pre-existing gateway tests), npm build green (tsc + vite)
Demo sequence (real app, real conversation, real local processing):
3. Launch the RELEASE binary from the worktree (do NOT overwrite Owner's installed app — install comes after review):
   `cargo tauri build` or `npm run build:windows` → run produced exe directly
4. Models & Connections → PAIGE Native row: status Ready / "Runtime offline" honestly reflected
5. ModelPicker → pin "hf:unsloth/Qwen3.5-0.8B-GGUF/Qwen3.5-0.8B-Q8_0.gguf" (magnitude)
6. Send a genuine conversational message in a new chat → streamed answer arrives
7. PROOF of LOCAL processing (three independent evidences):
   a. Receipt ledger shows gateway: magnitude + model_round evidence
   b. Magnitude inference.log (/health pid) shows the request hit the engine at same wall-time
   c. Network proof: during OFFICE-HOSTED outage simulation? — stronger: temporarily blocked-hosted test NOT needed; gateway: magnitude in ledger + Magnitude-side log correlation is sufficient Customer Zero evidence
8. App restart persistence: quit app, relaunch, pin still active, new message works (~recovery R1)
9. Offline availability: verify app remains fully usable, native pin still answers, hosted chip shows honest offline; send message → local reply works with zero internet (if engine already loaded) — TRUE offline test
10. Runtime recovery: kill magnitude serve while pinned → send → expect honest "Local runtime is out of memory/busy/unavailable" error, NO hosted fallback happened (receipt proves no other gateway touched) → restart serve → resend → works
11. Rollback protection: main app install untouched; branch has no merge; dev WIP tree untouched (git status in main tree identical)
12. Independent non-author review: reviewer agent reads the full diff (7 files incl. protocol doc + lifecycle script) adversarially — security (loopback-only, no new perms, no key leakage into logs/receipts), policy correctness (no-Auto, no-fallback tests actually assert the right things), UI honesty (no parity claims), repo pattern conformance. Findings fixed or surfaced before any merge recommendation.
Evidence capture: screenshots + receipts JSON + command transcripts → docs/research/workstation-intelligence/INTEGRATION-VERIFICATION.md
