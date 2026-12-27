## Development UI record — GoogleConnect (Models & Connections), Impeccable + Unslop applied

Revision: recovery/desktop-20261225 @ (this commit) — Gmail/Drive connection journey, Dev-owned files only.
Findings (Unslop audit, 6): status-colored icons; mixed strokes; odd icon size; stray translate nudge; weight 650; hyphen-dashes + trailing periods in short strings.
Fixes: single muted icon color, uniform 1.5 stroke, 16px icon column, 2px optical margin, weight 500, em-dashes + period-free labels/status.
Verification: rendered via real compiled stylesheet (2 batched rounds), tsc 0, security 45/45, journey 13/13, cargo 209/209.
Unverified states (honest): live WebView2 render on the installed app (deferred to install-candidate CDP pass per exclusive-slot rule); actual Google consent screen appearance on the owner account (owner-side step pending).
