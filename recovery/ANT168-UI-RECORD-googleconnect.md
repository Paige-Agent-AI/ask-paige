## Development UI record — GoogleConnect (Models & Connections)

Revision: recovery/desktop-20261225 @ (this commit) — Gmail/Drive connection journey, Dev-owned files only (`ModelsConnections.tsx`, `ModelsConnections.css`).

### Pass 1 — Impeccable + Unslop (prior commit 78c0773)
Dedicated GoogleConnect component: staged path (client setup → browser hand-off with Cancel → capability receipt), patient recovery copy, quiet surface. Six signs fixed: icon colours → muted role; mixed strokes → 1.5; odd icon size → 16px column; translate nudge → optical margin; weight 650 → 500; hyphen-dashes/trailing periods → em dashes/period-free labels.

### Pass 2 — Game UI/UX refinement (Owner directive 2026-12-27)
- **Buttons:** replaced the custom `.gc-copy` pill with the shared `Button` component; all actions are `md` (36px desktop, 44px coarse pointer) with base-size labels; one primary action per state; `type="button"` and `aria-busy` set; saving and connecting states are separate (Cancel appears only during browser sign-in, not while saving client id); Change is a secondary outline control; clipboard failure gives a recoverable instruction instead of false success.
- **Type:** instructions, status and capabilities read at `--pd-text-base` (0.95rem), weights 400/500; redirect URI uses `--pd-font-mono` at `--pd-text-sm` with token line-height; placeholder uses `--pd-text-dim`, opacity 1 (no UA default contrast); placeholder shortened to `…apps.googleusercontent.com`; no arbitrary em sizes.
- **CSS usage:** replaced magic values with tokens and logical properties (`padding-inline`, `margin-block`, `min-block-size`); unified control height 36px for code chip, input and buttons; removed dead `.gc-ic-lock` selector and custom transition/reduced-motion patch; shared focus-visible outline retained; added `text-wrap: pretty`; capability receipt sits on one hairline surface (`--pd-bg-input`, `--pd-border`, `--pd-radius`); saved state is an intentional 2-column grid (note + right-aligned action) that stacks at ≤420px; input stacks on narrow windows; reduced-motion disables press transform.
- **Focus and states:** focus moves to the first needed control on open, to Sign in after save, to Cancel during browser wait, and to the field or Sign in on errors; info uses `role="status"`, errors use `role="alert"` with the shared `connection-error` surface; duplicate save confirmation removed; copied feedback is `aria-live="polite"`.

### Final Unslop pass on the refined render
- Audited final light desktop, dark desktop, compact (360px iframe → ~280px panel), saved, connecting and error states against the signs + checklist.
- Remaining signs found and fixed: (1) UA placeholder contrast → `--pd-text-dim`; (2) ghost Change action read as plain text → secondary outlined button; (3) saved note wrapped its action onto an indented orphan line → 2-column saved-state grid that stacks deliberately at compact width; (4) code chip broke mid-word at narrow width → token mono size so it wraps at the URI slash when space is genuinely tight.
- Template check: copy names Google Cloud Console, OAuth client id, redirect URI, Gmail gated drafts/sends and Drive read-only; not swappable to another product. 0 remaining signs.

### Verification
- Rendered with the real compiled stylesheet (`dist` CSS) in a faithful HTML harness: light desktop, dark desktop, compact 360px, with setup / saved / connecting / error states inspected.
- `npx tsc --noEmit` 0 errors; `npm run build` clean; `node scripts/test-mcp-journey-static.mjs` 13/13; `npm run test:security` 45/45; `cargo test --lib` 209 passed, 0 failed.
- Unverified states (honest): live WebView2 render inside the installed app (deferred to install-candidate CDP pass per exclusive-slot rule); actual Google consent screen appearance on the owner's account (Owner client-id step pending). No live Google OAuth journey claimed here.
