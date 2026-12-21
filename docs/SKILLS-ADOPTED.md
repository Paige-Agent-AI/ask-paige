# Specialized UI/UX skills — adoption record (Owner addendum 2026-12-19)

Reviewed source, compatibility, licensing and installation before adoption. Project-scoped
installs live in `.agents/skills/`. No paid subscriptions, no new runtime dependencies, no global
config changes, no added infrastructure.

| Skill | Source / revision | License | Disposition |
|---|---|---|---|
| Impeccable (primary design critique/refinement) | already installed `~/.agents/skills/impeccable` | upstream | USED as primary; context loaded; Operate mode |
| Frontend Design | anthropics/skills @ main (fetched 2026-12-19) | upstream LICENSE.txt | ADOPTED project-scoped; distinctive-direction guidance applied |
| Web Design Guidelines | vercel-labs/agent-skills @ main; rules pinned web-interface-guidelines@434b7f9 | upstream | ADOPTED project-scoped; a11y/interaction audit applied (Lighthouse + rules) |
| React Best Practices | vercel-labs/agent-skills @ main (v1.0.0) | MIT | ADOPTED project-scoped (client subset); existing React/Vite preserved |
| Playwright CLI (microsoft/playwright-cli) | reviewed | MIT | NOT installed: the accepted in-app browser driver already provides Playwright-equivalent inspection/screenshots/journeys; installing would add a redundant CLI + browser download (unnecessary dependency). Decision recorded. |

Complementary tools (Radix, shadcn/ui, Lucide, Motion, Storybook, axe-core): evaluated, NOT installed —
no demonstrated need beyond existing tokens/components/icons and Lighthouse (which covers the axe a11y
engine). Existing brand assets, Icons.tsx and CSS tokens retained.

Design decisions applied from these skills:
- Distinctive PAIGE identity (Pearl + Mulberry brand core pinned; premium surfaces on new tokens), not a templated card kit.
- No single-word headline accent, no all-caps eyebrow labels; sentence-case section labels.
- Visible :focus-visible rings, touch-action manipulation, reduced-motion honored, transform/opacity-only motion.
- Reading width < 80ch, generous line-height, tabular timestamps; code blocks with copy.
- Components defined at module scope (no inline components); versioned localStorage; direct icon imports.