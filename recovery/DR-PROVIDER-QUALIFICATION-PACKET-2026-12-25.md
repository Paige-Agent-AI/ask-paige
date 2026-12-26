# Deep Research Provider Qualification Packet — for canonical paige-web-search / fetch-url-content owner session (2026-12-25)

Scope per Owner decisions: SearXNG + Trafilatura evaluated ONLY as candidate providers behind the existing canonical seams. The engine (paige-deep-research), its A2 bounds, M0 tenant lineage, governed RPCs, evidence requirements and anti-fabrication gate are protected invariants; nothing here changes them. No commercial admission before this packet's open items close in the owner session.

## Candidate 1 — SearXNG (search provider behind paige-web-search)
- Licensing: AGPL-3.0-or-later (verified from repo LICENSE/setup.py 2026-12-25). Integration model: SEPARATE self-hosted service behind the existing HTTP seam -> no linking into canonical code -> AGPL obligations stay with the service deployment (source of modifications to users interacting over network = the operator itself in our single-tenant topology). Owner to confirm legal posture; permissive fallbacks noted (Searxng-compatible fork none needed unless posture objected).
- Privacy: no user tracking/profiling by design; queries leave the platform ONLY to selected upstream engines; per-instance limiter + bot-detection configurable; NO query-log retention requirement -> can be configured to satisfy the no-logging posture. Tenant isolation: stateless per-request; no cross-tenant leakage surface if deployed per environment.
- Security: Python/Flask stack; attack surface = one internal HTTP endpoint (bind private only); SSRF not applicable inbound (queries only, no URL fetch); upstream engine egress = the same allow/deny policy question already governed for web reads; supply chain: moderate (pin releases, containerized).
- Performance/quality: metasearch aggregation (200+ engines); quality below Google-class SERPs for commercial queries but ADEQUATE for research citations (official sites, docs, news); JSON API native (format=json) matches paige-web-search's typed result shape {title,description,url} with minimal mapping; latency typically 0.5-2s -> fits the engine's 60s/10-search bounds.
- Honest gaps: engine CAPTCHA/soft-block under volume; result relevance tuning for finance/legal verticals; requires hosting (KVM8 CPU tier or node CPU - never the 128K/Blackwell GPU inference allocation).
- Admission checklist: [ ] legal posture sign-off [ ] deployment target + limiter config [ ] no-query-log verification [ ] relevance baseline vs current provider on 20 canonical research questions [ ] cost/ops acceptance

## Candidate 2 — Trafilatura (extraction option behind fetch-url-content)
- Licensing: Apache-2.0 for >=v1.8 (verified; earlier GPL - pin >=1.8). Safe to integrate.
- Function: main-content + metadata extraction from HTML; lightest CPU option; complements (not replaces) safeFetch's SSRF/byte bounds - runs AFTER the guarded fetch, before text-cap.
- Security: pure Python parsing, no execution of page code, no browser -> strictly smaller attack surface than Playwright-class renderers; XSS-JS irrelevant to server-side parse; still must sanitize outputs (canonical already treats extraction output as untrusted data).
- Performance: milliseconds/page; cuts prompt tokens materially vs raw HTML (directly helps the engine's 6,000-char read cap + cost ceiling).
- Limit: JS-rendered pages yield thin content -> those cases route to the separately-gated renderer decision (canonical browser service), NOT silently.
- Admission checklist: [ ] pin >=1.8 + dependency audit [ ] output-schema alignment with research_sources [ ] eval on the same 20-question corpus (chars-recovered vs current extractor) [ ] fail-open behavior review (empty extraction must NOT fabricate - matches engine honesty rule)

## Explicitly NOT proposed
- Firecrawl-hosted as data path (customer URLs to third party; licensing AGPL core + hosted ToS privacy posture unqualified).
- Any desktop-side parallel research engine (Owner: reuse; deep research is canonical).

## Provider decision questions for the canonical owner session
1. Does paige-web-search gain a PROVIDER registry (provider column/telemetry) or env-selected single provider? (Recommend: env-selected per deployment, telemetry records provider + result coverage - keeps "Research never names a provider" at engine level true.)
2. Multi-provider fallback ordering (current -> SearXNG) on configured:false propagation - preserve honest no-source outcome over silent degradation.
3. Where SearXNG deploys (KVM8 CPU tier pending Owner purchase checkpoint vs canonical preview server) - capacity + data-residency answer.
4. Retention/logging policy for search queries at the provider (privacy doctrine conformance).
5. Acceptance corpus ownership: agree the 20-question research baseline + scoring rubric (feeds canonical Evals per FND-05).

Prepared by the AskPAIGE dev line under Owner decisions 2026-12-25; evidence classes: license/feature claims = documented (verified from primary sources), performance = expected-until-measured.

## BICES v1.0 conformity (Founder mandate 2026-12-25, Section 5)
This packet is the Section-5 comparative evaluation record for the WEB-DISC provider decision. Checklist mapping:
1. Outcome: natural-language request -> DISCOVERED, cited public sources; zero irrelevant engineering receipts; no hardcoded answers; honest no-source degradation.
2. Leading alternatives identified: SearXNG (self-hosted, AGPL-3.0 metasearch), self-hosted Firecrawl + Trafilatura parsing, Firecrawl-hosted, Brave Search API, DuckDuckGo/DuckAI, hosted SerpAPI-class.
3. Replica competitive benchmarking: Research owns benchmark methodology; provider result-quality measured on the 20-question baseline corpus below.
4. Existing original tech evaluated: canonical paige-web-search + fetch-url-content seams are the REQUIRED consumption surface (reuse-first, Section 7); engine invariants (A2 bounds, M0 lineage, anti-fabrication gate) unchanged.
5. Capability/perf/scale/reliability/security: to be measured at qualification (current: documented feature claims = verified primary-source; performance = expected-until-measured).
6. Licensing/ownership/sovereignty/commercial: AGPL-3.0 isolation analysis (self-hosted behind our seam, no linking contamination), Apache-2.0 Trafilatura, hosted-provider ToS privacy posture (Firecrawl-hosted REJECTED for customer URLs), no-unapproved-data-transfer per Section 9.
7. Economics: KVM8 $39.99/mo CPU tier (Owner purchase checkpoint pending) vs canonical preview-server hosting vs per-query API cost at Alpha volumes.
8. Compatibility/regression: provider plugs in BEHIND the canonical seams only; Desktop behavioral matrix + engine battery must stay green; WEB-DISC-01/02 become PASS-or-honest-FAIL evidence.
9. Independent qualification: non-author review of the measurement results before adoption (Owner/reviewer per Section 12; Dev may not self-accept).
10. Selection: superior qualified resource adopted with explicit entry criteria; provisional = SearXNG+Trafilatura behind canonical seams.
11. Decision record: this packet + ACCEPTANCE-REGISTER entry + ANT handbacks (single authoritative record, Section 2).
12. Reassessment/retirement criteria: result-coverage < 80% on baseline corpus across 2 consecutive monthly evals, licensing change, privacy-posture regression, or a materially superior qualified alternative -> reopen Section 5 without waiting for market adoption (Section 4).
