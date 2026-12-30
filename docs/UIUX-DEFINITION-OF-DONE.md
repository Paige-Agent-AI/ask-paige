# UI/UX Operational Definition of Done — lead lane

Owner direction 2026-12-30: UI/UX is underserved; the engineering program must translate into
a superior customer experience; new UI/UX may be pushed by the lanes; a Coordinator-led
attention program is being defined with the owner THIS HOUR. This document is my lane's
operational answer, built entirely from evidence this program already produced — it takes
effect immediately and merges with whatever the Coordinator codifies.

## The complaint has receipts — all of these were caught by engineering, then shipped anyway
Every entry below reached the workstation before someone (owner or coordinator) had to notice:
1. Prose-only session while peers show live activity (owner observation → standard §Owner observation).
2. `0/0/0` view contradicting known data (owner observation → J-176; partial-view ≠ register).
3. "Full access" UI label with zero dispatch (RC13 regression → ANT-194/195; label ≠ authority).
4. Magic `read <path>` grammar requirement for ordinary work (retired; the grammar-is-UX-failure rule).
5. Model picker keyboard-inaccessible (ANT-193; J8k now gates it).
6. Silent truncation risks (fixed as never-silent receipts — a receipt is UI copy).
7. Dormant-UX releases: RC21 is HELD precisely because mounted experience ≠ merged code.

## Definition of done for ANY UI/UX change (all lanes), from now
1. **Truthful states:** every visible row/status derives from actual receipts/events (never-silent;
   partial says partial; unverified says "Needs verification"; no synthetic activity, no invented
   completion). Empty/partial/denied/unverifiable states each have designed, calm presentations.
2. **No customer-known seams:** ordinary language, no grammar, no hidden mode switching, no
   "which capability do I activate" burden — PAIGE determines composition; the UI shows what
   she is doing, why, and the remedy when blocked (Solution-Oriented standard's recovery
   sequence rendered, not narrated).
3. **Accessible by construction:** keyboard-complete paths for every interactive flow (J8k class
   gates in CI, not in promises); compact contextual headers per the owner's standing design
   assignment — first viewport shows the task, not a banner announcing where you are.
4. **Continuity visible:** progress survives tab switches, model/mode changes, pause/resume;
   reopen restores full authorized history at the saved position (ordered-complete-history gate).
5. **Money and artifacts render as products, not payloads:** workbook scenarios, Word companions,
   charts land inside the existing Work/design system (Design Tokens, Folia language), not
   bespoke one-off panels — "interactive financial scenarios" must FEEL like PAIGE's product.
6. **Experience review is now a named gate:** from round-11 on, independent review includes a
   dedicated UI/UX pass distinct from code review: reviewer runs the artifact AS A CUSTOMER
   (installed app, real flows) and files findings at the same severity ladder as security.
   Code-green + experience-poor = FIX REQUIRED. (Window-dependent; pre-window, prototype-level
   review applies via screenshots/UIA captures.)
7. **Measurement feeds the framework:** the Experience section of the Capacity Performance
   record (time-to-first-visible-progress, refusal clarity, recovery success, reopen integrity)
   is scored from receipts — no vibes.

## Immediate actions taken under this definition (today)
- RC21 held rather than staged half-mounted (rule 7 of the complaint list above).
- Round-11 protocol amended to include the customer-experience pass (rule 6).
- J8k keyboard gate in the runner; scenarios 12/14/15 are UI-truthfulness tests by construction.
- Lanes invited: Codex may now push new UI/UX files as branches (owner clearance) — mounts land
  through the lead gate above; WebData's provenance UI follows the same bar.
- Coordinator program alignment: when the coordination outcome lands, this definition merges
  into it; nothing here pre-empts or contradicts — it operationalizes until then.

## What I will NOT do
Ship "additional source code" as progress (owner's words). A release whose diff the customer
cannot feel gets labeled dormant in every record, exactly like RC19/RC20's authoring rows.
