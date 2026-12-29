# Four Sovereign Models on One 48 GB GPU — Root-Cause Boundary & Serving Strategy

Prepared by the desktop lane, 2026-12-29. Anchors: instance `i-0921992da2771dae0` (g6e.xlarge, L40S 48 GiB,
us-east-2c) · migration `e7daf575-90c6-4696-b285-ab1eaa9999b5` → `rolled_back` · candidate package
`founder-four-model-20261228` · live legacy service: 27B only, re-verified.

Evidence classes: **[V]** verified this session · **[R]** reported by a record · **[I]** inferred from
arithmetic or documentation, not yet measured · **[U]** unknown.

---

## 1. The actual failure boundary — `INVALID` narrowed by elimination

`guest_migration.py:56-61` classifies by exact exception type:

```python
reason = {RuntimeError: "CHECK",  subprocess.TimeoutExpired: "TIMEOUT",
          subprocess.CalledProcessError: "COMMAND",  FileNotFoundError: "ABSENT",
          FileExistsError: "EXISTS",  PermissionError: "PERMISSION"}.get(type(exc), "INVALID")
```

**What this rules out.** The module's own assertion helper raises `RuntimeError` (`need()` → `"qualification
failed"`). Therefore every failed `need()` — including `ready`, `auth`, `catalog`, model-count, tool-call and
clock/boot assertions — would have reported **`CHECK`**, not `INVALID`. So:

- ❌ it was **not** a failed roster assertion;
- ❌ it was **not** a docker command failure (`COMMAND`) or a timeout (`TIMEOUT`);
- ❌ it was **not** a missing or existing file (`ABSENT` / `EXISTS`) or a permission problem (`PERMISSION`).

`INVALID` means an exception type the mapper has no name for, raised inside the single `try` whose `except`
returns `rolled_back` (`guest_migration.py:474-494`). The reachable expressions there are:

| Expression | Plausible unmapped exception |
|---|---|
| `item, = json.loads(cmd("docker","inspect",NAME))` in `check_container` | unpack `ValueError` if inspect returned `[]` |
| `validate_catalog(payload)` | `KeyError`/`TypeError` if the response shape differs from expectation |
| `probe = runpy.run_path(str(PROBE))` + `probe["qualify"](...)` | any `ValueError`/`KeyError`/`TypeError` escaping the probe |
| `need([x["id"] for x in result["…"]]…)` | **`KeyError` if `qualify()` returned without that key** |
| `replace_ready(...)` | `OSError` that is neither `FileNotFoundError` nor `PermissionError` (e.g. `EEXIST`/`ENOSPC`/`EROFS`) |

`refusal()` deliberately never serializes the message or traceback — correct for a value stored in SSM —
so the receipt cannot close the last step. **The remaining gap is one boolean per site, not a mystery:**
the guest path lacks the `check` + `traceback_sha` fields that
`controller_migration.py:379-383` already emits. Requested: mirror them into `refusal()`. The next attempt
then names the failing expression without leaking anything.

**One strong hypothesis, labelled as inference not fact [I]:** the candidate launches all four models inside
one container per `roster.ini`, and §2 shows four-model residency exceeds 48 GiB by arithmetic. A container
that dies during weight load would produce empty or non-conforming `/v1/models` output, which is precisely
the shape that turns a probe into `KeyError`/`ValueError` → `INVALID`. This must be confirmed, not assumed.

---

## 2. Availability is not residency — the memory budget

Weights, using **[V]** byte counts from `STATUS-AND-EVIDENCE.md` for Qwen4 and **[I]** published-quantization
estimates for the others:

| Model | Quant | VRAM for weights | Basis |
|---|---|---|---|
| Qwen3.5-4B | Q4_K_M | ≈ 2.5 GiB | [I] |
| Qwen3.5-9B | Q4_K_M | ≈ 5.5 GiB | [I] |
| Qwen3.8-27B | Q4_K_XL | ≈ 16–18 GiB | [I] (serving today) |
| Qwen4-35B-A3B | Q4_K_M, 3 shards = **32,897,838,496 B** | ≈ 30.6 GiB + 0.57 GiB mmproj | **[V] sizes** |
| **Total** | | **≈ 56 GiB** | vs **48 GiB** on the L40S |

Before any KV cache. `roster.ini` additionally requests, for the 27B alone: `ctx-size = 131072`,
`parallel = 4`, `kv-unified = true`, `cache-type-k/v = q8_0`, plus a vision projector — KV for 131k tokens
across 4 slots is itself multi-gigabyte. **Conclusion [I, arithmetic]: simultaneous four-model residency on
one L40S is not achievable, and the current single-container all-models design cannot fit even with the
35B excluded at that context.**

So the correct objective is not "four models resident". It is **four models available, one or two resident,
with the routing decision made by measured cost rather than by configuration optimism.**

---

## 3. Proven architectures evaluated (single-user workstation, one GPU)

| Approach | Mechanism | Fits 48 GiB | Licence | Verdict |
|---|---|---|---|---|
| **llama.cpp multi-model in one server** (`--model` repeated, aliases, unified KV) | all resident | ❌ no | MIT | rejected by §2 arithmetic |
| **llama-swap** (mostlygeek/llama-swap) in front of `llama-server` | on-demand swap per request's `model`, TTL auto-unload, aliases, profiles, optional `matrix` for concurrent pairs | ✅ | **MIT**, Go, single binary, no external deps, Docker images incl. CUDA 12/13 | **recommended** |
| Ollama / LM Studio style loader | resident + eviction | ✅ | non-OSS / mixed | weaker fit: we already speak OpenAI-compatible HTTP and pin hashes |
| vLLM / SGLang multi-adapter | continuous batching, LoRA | ❌ for GGUF of this size on 48 GiB; Python-heavy | Apache-2.0 | overkill for one user; wrong tool for GGUF quants |
| Two containers, fixed split (small models hot; 27B+35B swapped) | manual | ✅ | — | viable fallback if swap latency proves unacceptable |

**Why llama-swap fits our constraints specifically:**
- Our relay pins the **endpoint shape** (`127.0.0.1:8000/v1`, bearer key, `/v1/models` must not answer
  unauthenticated). llama-swap proxies those endpoints and supports API keys — no change to Model Fabric,
  the roster or the relay's authority.
- Model ids are configuration, so our roster ids (`/models/qwen3.5-4b`, …, `Qwen4-35B-A3B`) can be aliases
  rather than layout accidents — which is exactly what `qualify_roster.py` asserts as a tuple equality.
- `ttl` gives us the ability to keep the 27B hot for engineering work and let the 35B load only when used —
  the actual-workload decision the owner asked for.
- MIT licence with a pinned release digest satisfies our review-before-adoption gate.

**Cost that must be measured, not assumed [U]:** cold-load latency for the 35B is a ~33 GiB read from gp3.
At the volume's throughput class this is plausibly 60–120 s for the first request. That is the price of
residency discipline and the reason the serving strategy must be chosen from **measured workloads**, not
from a model list.

---

## 4. Proposed qualification protocol (fills item 3 when models actually serve)

Per model, individually, recorded with hash + timestamp:

1. **Availability** — appears in `/v1/models` authenticated; 401/403 unauthenticated.
2. **Chat** — deterministic instruction following, `max_tokens` bounded.
3. **Tools** — one forced tool call with exact argument equality (the 27B pattern already proves this works).
4. **Reasoning** — non-empty `reasoning_content` where the model claims it.
5. **Vision** — only for entries with an `mmproj`; reject rather than silently degrade if absent.
6. **Context & residency** — measured tokens/sec and time-to-first-token at the configured `ctx-size`, plus
   VRAM actually occupied with the model resident, and cold-load time when it is not.
7. **Continuity** — a same-chat switch through each model without losing context (the MS-series criterion).

Then choose the resident set by frequency × latency, e.g. `4B + 9B + 27B` hot with `35B` swapped, or
`27B` hot with everything else swapped — **decided from the measurements, not from the roster file.**

---

## 5. Constraints honoured here

No instance restart or replacement, no additional GPU, no controller modification, no bypass of its integrity
protections, no spend authorization implied. The working 27B service remains the production path and is the
only model advertised. The controller correctly retained the previously qualified startup configuration
because four-model evidence does not exist; **it must continue to do so** until §4 is satisfied.
