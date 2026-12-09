# Free-First provider qualification — 2026-12-09

Scope: temporary multi-provider $0 inference for Ask PAIGE (Owner directive item 3).
Method: verify free entitlements, card/billing requirement, data training, retention,
OpenAI-compatibility and tool support, and the absence of paid fallback, from provider
terms and current (2026-10/11) third-party audits. No key was obtained and no route was
activated — activation and route authoring stay with the Model Fabric custodian and the
owner's keys.

## Classification

| Provider | $0 entitlement | Card required | Trains on data | Retention | OpenAI-compatible | Tool calling | Verdict |
|---|---|---|---|---|---|---|---|
| Groq | Standing free tier (~30 RPM / ~1,000 RPD / per-model TPM) | No | **No** (unless opted in); ZDR available | No default inference retention; abuse logs <=30 days | Yes | Yes (open models) | **Qualified — real material** |
| Cloudflare Workers AI | 10,000 Neurons/day, ~300 RPM | No | **No** ("does not use Customer Content to train") | No retention after response (safety/legal excepted) | No (own REST) | No native function calling | **Qualified — real material, needs adapter** |
| Google Gemini API | Standing free tier (~20 RPD 3.8 Flash / ~500 RPD Flash-Lite) | No | **Yes** (free tier, outside EEA/CH/UK); human review possible | 1 day (Interactions), abuse logs | Yes (OpenAI-compat endpoint) | Yes | **Restricted — synthetic/public/cleared only** |
| NVIDIA NIM | Prototyping only (non-commercial); rate-limited, limits unpublished | Not stated | Not stated | Not stated | Yes | Yes | **Restricted — synthetic eval only** |
| Cerebras Inference | One-time $5 credit | **Yes** (verified payment method) | No (terms) | Not stated | Yes | Yes | **Not qualified** (credit + card, 30-day expiry) |
| OpenRouter Free | Existing route | Existing owner key | Depends on serving provider | Depends on serving provider | Yes | Yes | **Already qualified** (per served model) |

## Detail and evidence

### Groq — qualified
- Entitlement: no card; billed only after adding a payment method and moving to paid
  Developer tier. Free plan rate limits apply per organisation; cached tokens don't count.
- Data: "Groq is not permitted to use Inputs or Outputs for training ... unless explicitly
  granted permission"; "By default, Groq does not retain customer data for inference
  requests"; abuse/reliability logs up to 30 days; Zero Data Retention toggle for all.
- Integration: OpenAI-compatible `https://api.groq.com/openai/v1`; Bearer key; tool/function
  calling on supported open models (gpt-oss, Qwen); Whisper for audio (out of scope here).
- No paid fallback: over-limit returns 429; billing requires an explicit plan change.

### Cloudflare Workers AI — qualified with an adapter contract
- Entitlement: Workers Free plan, 10,000 Neurons/day, ~300 RPM text generation.
- Data: "Cloudflare does not use Customer Content processed by Workers AI to train AI
  models"; standard inference is not retained after the response.
- Integration: **not** OpenAI chat-completions. Its REST API (account/zone scoped) needs a
  dedicated gateway adapter; most models have no native function calling, so Ask PAIGE's
  tool loop would need a text-only or agentic-tool convention. This is the largest
  integration cost of the qualified set.

### Google Gemini API — restricted to synthetic/public/cleared
- Entitlement: free quota per project, reset midnight Pacific; limits shown in AI Studio.
- Data: free (unpaid) tier "uses the content you submit ... to provide, improve, and develop
  Google products and services and machine learning technologies"; human reviewers may read
  it — **except** in the EEA/CH/UK where paid-service terms apply. This is exactly the
  "unsuitable data-training term" the directive excludes from real Customer Zero material.
- Integration: OpenAI-compatible endpoint plus native Gemini; function calling supported.
- No paid fallback: free quota returns 429; a linked billing account returns 402 instead of
  falling back to free, and the $300 Cloud credit does not cover Gemini API.

### NVIDIA NIM — restricted
- Entitlement: free NIM endpoints for **prototyping** via the NVIDIA Developer Program;
  production use requires AI Enterprise. No published per-model limits (staff cite ~40 RPM).
- Data: training and retention are **not stated** in user-facing terms — an honesty gap that
  keeps it off real material until the owner confirms.
- Integration: OpenAI-compatible `https://integrate.api.nvidia.com/v1`, Bearer `nvapi-*` key.

### Cerebras — not qualified
- One-time $5 credit, requires a verified payment method, expires 30 days, non-renewing,
  prototyping-only. Conflicts with "no credits/billing" and has no standing $0 tier.

## Recommended next step (Model Fabric custodian)

Groq is the single cleanest addition: no card, no training, no default retention,
OpenAI-compatible, tool calling, $0 with no paid fallback. The route belongs in
`gateway.rs` under the existing selection policy:

- Add a `GatewayId` variant (e.g. `Groq`) with `key()`/`label()`/`base_url() =
  "https://api.groq.com/openai/v1"` and a free catalog (`gpt-oss-*`, `qwen-*`) mirroring
  the existing `OPENROUTER_KNOWN_MODELS` shape.
- Reuse the existing key-verification path (the OpenRouter direct route already verifies a
  stored key against the provider's models endpoint) and the `RoundEvidence` attribution
  fields (served model/provider/cost/usage) so Groq results are recorded exactly like the
  OpenRouter lane.
- Keep it behind the same manual-pin / auto-select boundaries; do not merge Groq results
  with OpenRouter or deterministic results.

No route is activated in this tree; activation requires the owner's Groq key and is a Model
Fabric change, not an Ask PAIGE change.

## Source of record

Provider terms pages plus third-party audits read 2026-10/11 (developersdigest.tech,
freellmapihub.com, agentdeals.dev, zerodollarstack.com, and the providers' own
docs/console pages). Figures change; the provider's live Limits/Data pages win.
