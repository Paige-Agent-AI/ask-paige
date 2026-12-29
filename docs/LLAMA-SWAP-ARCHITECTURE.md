# llama-swap Architecture Specification — Four Sovereign Models, One 48 GB GPU

Owner approval 2026-12-29: the Alpha Founder Workstation shall provide access to **all four** PAIGE
Intelligence models **without requiring simultaneous GPU residency**. Prepared by the desktop lane, to be
executed **in coordination with the infrastructure owner** (ANT-169). Nothing in this specification
authorizes production cutover.

---

## 1. Authority boundary — what llama-swap is *not*

| Concern | Owner | Notes |
|---|---|---|
| Which model serves a given responsibility (chat / plan / build / tools / vision) | **Model Fabric + roster** (unchanged authority) | `ask_sovereign_roster` / `ask_set_sovereign_roster`, native confirmation, `qualified_sovereign()` filtering |
| Execution authority, entitlement, trust | **PAIGE Accounts + Trust Compass** | never derived from a model name |
| Which process holds VRAM, when, and for how long | **llama-swap** | serving and resource management only |
| Private access to the endpoint | **Founder relay + controller** (unchanged) | SSM/controller integrity gates stay authoritative |

llama-swap is a **reverse proxy and process supervisor**. It gains no routing authority over PAIGE's
intelligence selection, and no new configuration surface may express *permission*. Roster ids become
llama-swap **aliases**, one-to-one, so the existing Model Fabric contract survives the change with no second
source of truth.

---

## 2. Model state machine (owner requirement 5 — `/v1/models` is not proof)

Six distinct states, each with its own evidence and UI wording. A model never advances a state on
assumption.

| State | Evidence required | Meaning to the user |
|---|---|---|
| `configured` | present in `sovereign_models` roster | listed, nothing more |
| `available` | id present in authenticated `/v1/models` | can be requested |
| `loading` | swap in progress; process started, `/health` ≠ 200 yet | "getting ready", queue rather than fail |
| `resident` | `/health` 200 **and** model reported by upstream with VRAM occupied | ready for immediate tokens |
| `qualified` | passes §4 gate for its declared responsibilities | usable for that responsibility, recorded with hash + time |
| `unavailable` | failed/timeout/absent, with a named reason class | explicitly *not* offered; never silently substituted |

Rules: `available` is a *superset* condition, not a capability claim — every `qualified` model must be
`resident` (or provably loadable within the configured wait budget) at the moment it is offered. The app
must display the state it measured, mirroring the `SavedUnchecked` lesson: absent information is not
disconnection, and presence is not capability.

---

## 3. Reversible staging — the working 27B is never at risk (owner requirements 7, 8, 9)

**Staging happens alongside production, never inside it.**

```
today:    relay ── loopback :8000 ──> legacy llama-server (27B)      ← production, untouched
staging:  shadow listener :8010 ──> llama-swap ──> llama-server per model
```

1. Infrastructure owner stands up llama-swap **bound to 127.0.0.1:8010 only**, on the existing instance,
   existing GPU, existing root/replica volumes. No new instance, reservation, region or spend.
2. PAIGE keeps using `:8000` throughout — her 27B capability (chat, tools, reasoning, **vision**) is
   confirmed working and is **not** withheld behind model qualification.
3. Qualification runs against `:8010` for each model; evidence recorded per §4.
4. **Cutover** only on owner approval: relay/`sovereign_base_url` repointed to the swap listener, with the
   previous direct service left running and independently verifiable for one full operating window.
5. **Rollback** = repoint to `:8000`. Single configuration value, no data migration, no model deletion.
6. A failed candidate must never take down the qualified service: staging failures are isolated to
   `:8010` by construction, and the controller's integrity stop remains human-authority territory — no
   automated retry may re-enable `ENABLED` or restart an unrecognised service.

---

## 3b. GPU resource isolation — the correction that matters more than the port

**Owner clarification 2026-12-29: port isolation is not GPU resource isolation.** Binding the swap listener
to `:8010` isolates *network* endpoints only. Production 27B and every candidate model are served by
processes competing for the **same 48 GiB L40S**. Two separate listeners can therefore still collide, and
an OOM caused by staging would take down the working intelligence the staging was meant to protect.

Consequences written as hard preconditions:

1. **Measure before loading.** Before any candidate load, read actual device state
   (`nvidia-smi --query-gpu=index,memory.total,memory.used,memory.free --format=csv,noheader,nounits`)
   and compute the load against **free** memory plus explicit KV headroom for the configured context.
   If it does not fit, **refuse the load** — do not attempt it and observe.
2. **`cmdStop` success is not release.** A stopped process, a container exit, or a 200 from a stop hook
   proves nothing about the device. After every unload, poll until used VRAM returns to the expected
   baseline within a bounded window; if it does not, treat the swap as **failed and leaked**, keep the
   previous model resident, and stop the qualification run rather than stacking another load on top.
   v286's #1543 removes one race; it does not make release verification unnecessary.
3. **One GPU writer at a time.** While a candidate loads, no other process may claim the device —
   including the production 27B if the working set requires it. This is why staging cannot be assumed
   safe merely because it uses another port.
4. **Coordinate with PAIGE's active workload.** Before any step that could evict or starve the 27B, the
   infrastructure owner confirms a **safe checkpoint** with PAIGE's lane: her in-flight Work is
   checkpointed, no turn is executing, and restoration is verified before she resumes. An unplanned
   interruption of her assignment is a worse outcome than a slower roster qualification.
5. **Preferred order, to avoid touching production at all:**
   - qualify models whose weights fit in memory free **while the 27B stays resident** (the 4B and 9B are
     the expected first candidates, ~8 GiB combined);
   - treat the 35B-A3B (~31 GiB) as requiring a **coordinated window** — it cannot be measured alongside
     the resident 27B at any useful context size;
   - use the unattended part of the authorized schedule for those windows where possible, so no human
     work is interrupted.
6. **Restore and re-verify.** Any window that releases the 27B ends with the 27B re-qualified (content,
   tools, reasoning, vision) before PAIGE resumes, with evidence recorded. Never hand back an assumed-
   healthy production service.
7. **Failure isolation is a device property, not a network property.** A candidate that fails must leave
   the previously qualified service resident and serving; the swap process must not be the only thing
   that rolls back.

## 4. Qualification gate — per model, measured not assumed (owner requirements 3, 4)

For each of `Qwen3.5-4B`, `Qwen3.5-9B`, `Qwen3.8-27B`, `Qwen4-35B-A3B`:

1. **Availability** — authenticated `/v1/models` lists its id; unauthenticated request returns 401/403.
2. **Inference** — instruction-following completion with bounded tokens; must produce **content**, not
   only reasoning (the 27B initially looked empty at `max_tokens=40` because reasoning consumed the
   budget — the gate must allow for that).
3. **Tools** — forced native tool call with **exact argument equality** against the schema.
4. **Reasoning** — non-empty `reasoning_content` where the model is expected to emit it.
5. **Multimodal** — a *discriminating* image test with controls, the pattern already proven on the 27B
   (red→`Red`, blue→`Blue`, text-only control refusing to invent an answer). Only entries with an
   `mmproj` may be qualified for vision.
6. **Timing, measured** — cold load (request → first token, and → `/health` 200), warm TTFT, tokens/sec at
   `n_ctx` in use, and per-model **switch latency** including eviction. The 60–120 s figure from the earlier
   note is a hypothesis and **must not be carried forward as a number**; record what the box does.
7. **Resources** — `nvidia-smi` used/total VRAM per resident model, host RAM, and disk read throughput
   during a cold load (the 35B is 32,897,838,496 bytes of shards; gp3 throughput is the real constraint).
8. **Context capacity** — maximum sustainable context at the configured cache quantization before
   eviction or degradation, so `ctx-size` and `parallel` come from measurement rather than optimism.
9. **Continuity** — same conversation, switching across all four (including mid-Work), asserting identity,
   history, receipts and checkpoint integrity survive load/unload (owner requirement 6; MS-series criteria).
10. **Queueing, cancellation, eviction, isolation** — concurrent requests while a swap is pending; a cancel
    during load; forced unload of a busy model; and deliberately failing one model without affecting another.

Start with the **simplest reliable configuration**: one upstream, one model resident, swap on demand,
`ttl` unload. Add concurrency (llama-swap `matrix`) only where §4.6/§4.7 measurements justify it — expected
first candidate: `4B + 9B` co-resident (~8 GiB) with `27B` and `35B` swapped, since tool-heavy engineering
work runs on the 27B and the small models handle routing/summarisation duties.

---

## 5. Supply-chain qualification of the tooling itself (owner requirement 2)

Verified against the GitHub releases API on 2026-12-29:

| Item | Value |
|---|---|
| Project | `mostlygeek/llama-swap` |
| Latest stable | **v286**, published 2026-12-23T05:20:02Z, `draft=false`, `prerelease=false` |
| Licence | **MIT** (repository declared) |
| Checksums asset | `llama-swap_286_checksums.txt` (SHA-256 published alongside the release) |
| `linux_amd64` tar.gz | sha256 `b92b461f4b2603f894e916acddfb6199b47a742407bcfde4354c130b0c237d1a`, 25,589,255 B |
| `windows_amd64` zip | sha256 `4469a943c570b8de73fc86611ebcc631a93cf38f4d7da9bf5d51964e0f8c0b11`, 25,520,650 B |
| Provenance | artifacts published by `github-actions[bot]` from `main`; digest supplied by GitHub's own asset metadata, so download verification is independent of the checksum file |
| Adoption-relevant fixes in v286 | **#1543** — swaps wait for `cmdStop` to return before the next model starts, i.e. **no overlapping VRAM during eviction**, precisely the hazard in a 48 GiB multi-model design; #1539 renders model replies as text rather than HTML (injection hardening); #1525 rejects empty model commands at config load instead of failing every request |

Before adoption: pin tag **v286** + digest, verify the downloaded archive against the published checksums
**and** the API digest, record in the Living Technology register with licence terms, and pin the
`llama-server` (llama.cpp) build the swap will launch, so a nightly upstream cannot silently change the
engine under a qualified roster. Loopback binding only; API keys enabled; no telemetry; no outbound
network from the swap process beyond model files already on disk.

Note v286's own release notes thank contributors for **filing security issues**, and the project ships
Docker images including `unified-cuda13` (Turing→Blackwell, CUDA 13) and `unified-cuda` (Pascal→Ada,
CUDA 12) — the L40S falls in the CUDA-13-supported range, which must still be matched to the instance's
driver before choosing container vs bare binary.

---

## 6. What this specification deliberately does not do

- No production cutover, no controller modification, no change to the schedule or financial authority.
- No new authority or configuration system: Model Fabric remains the selector, the relay remains the
  private path, and llama-swap receives no permission semantics.
- No claim that four models exist today. **Measured state:** the endpoint advertises exactly **one**
  model (`Qwen3.8-27B-UD-Q4_K_XL`), which is chat/tool/reasoning/vision qualified; `4B` and `9B` are
  configured but not served; `Qwen4-35B-A3B` is neither served nor rostered. The four-model candidate
  migration **rolled back** (`candidate_FOUNDER_V2_INVALID`) and weights arithmetic shows full residency
  exceeds 48 GiB, which is the reason this architecture exists rather than a defect to route around.
