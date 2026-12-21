# Web Interface Guidelines (snapshot @434b7f9)

Review target files against these rules; output terse `file:line` findings.

## Accessibility
- Icon-only buttons need aria-label; form controls need label/aria-label.
- button for actions, a/Link for navigation (no div onClick).
- Decorative icons aria-hidden; async updates aria-live=polite; semantic HTML before ARIA.
- Hierarchical headings; skip link; scroll-margin-top on anchors.

## Focus
- Visible focus via :focus-visible ring; never outline:none without replacement.
- :focus-within for compound controls; sticky chrome must not cover focused element.

## Forms
- autocomplete + meaningful name; correct type/inputmode; never block paste.
- Labels clickable; errors inline + focus first error; placeholders end with …; submit enabled until request starts.

## Animation
- Honor prefers-reduced-motion; animate transform/opacity only; never transition:all; interruptible.

## Typography
- … not ...; curly quotes; tabular-nums for number columns; text-wrap balance/pretty on headings.

## Content
- truncate/line-clamp/break-words for long content; min-w-0 on flex children; handle empty states.

## Performance
- Virtualize >50 items; no layout reads in render; batch DOM reads/writes; cheap controlled inputs.

## Navigation/State
- URL reflects state; links support ctrl/middle click; destructive actions confirm or undo.

## Touch
- touch-action:manipulation; overscroll-behavior:contain in drawers; gestures need tap/keyboard alternative.

## Theming
- color-scheme dark on html for dark; native select explicit bg/color.

## i18n
- Intl.DateTimeFormat/NumberFormat; translate=no on brand/code tokens.

## Hover
- hover/active/focus more prominent than rest.

## Copy
- Active voice; specific labels; errors include next step; second person.

## Anti-patterns
- user-scalable=no; onPaste preventDefault; transition:all; outline:none without replacement;
  div/span click handlers; images without dimensions; inputs without labels; icon buttons without aria-label;
  hardcoded date/number formats; autoFocus without justification.