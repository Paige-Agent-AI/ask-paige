---
name: vercel-react-best-practices
description: React performance/rendering guidelines (Vercel Engineering, MIT). Adopted project-scoped from vercel-labs/agent-skills (main, fetched 2026-12-19). Apply to the existing React/Vite architecture; no Next.js/server rules needed.
---

# React Best Practices (adopted, client subset)

Source: https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices (MIT).

Relevant to this React/Vite SPA:
- rerender-no-inline-components: define components at module scope (CodePre, ReplyActions, Welcome, WorkspaceSidebar are).
- rerender-functional-setstate / lazy-state-init for expensive values.
- rerender-derived-state: derive during render, not effects.
- client-passive-event-listeners for scroll; dedupe global listeners.
- client-localstorage-schema: version + minimize stored JSON (paige.* keys are versioned).
- rendering-content-visibility for long history lists if they grow >50.
- bundle-barrel-imports: import icons directly (Icons.tsx named exports), avoid broad barrels.
- js-hoist-regexp / set-map-lookups for repeated filters.
- advanced-effect-event-deps: keep useEffectEvent results out of deps.
Preserve existing architecture; do not introduce Next.js, SWR, or new runtime deps without demonstrated need.