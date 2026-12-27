import io

p = r"src\screens\ModelsConnections.css"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

css = '''
/* --- GoogleConnect (Impeccable pass, Owner directive 2026-12-27) ---
   Same world as the incumbent panel language; craft lives in rhythm, states,
   and the copy affordance - no new visual system, no headings that repeat
   the row label the user already read. */
.gc-panel { gap: var(--pd-space-4); }

.gc-setup {
  margin: 0;
  padding-inline-start: 1.35rem;
  display: grid;
  gap: var(--pd-space-3);
  font-size: var(--pd-text-sm);
  color: var(--pd-text);
  max-width: 62ch;
}

.gc-setup li { padding-inline-start: var(--pd-space-1); }
.gc-setup li::marker { color: var(--pd-text-faint, var(--pd-text-muted)); font-variant-numeric: tabular-nums; }
.gc-setup strong { font-weight: 650; }

.gc-code-row { display: flex; align-items: center; gap: var(--pd-space-2); margin-top: var(--pd-space-2); flex-wrap: wrap; }

.gc-code {
  font-family: var(--pd-font-mono);
  font-size: 0.86em;
  padding: 0.34rem 0.55rem;
  border: 1px solid var(--pd-border-strong);
  border-radius: var(--pd-radius-sm);
  background: var(--pd-bg-input);
  color: var(--pd-text);
  user-select: all;
  overflow-wrap: anywhere;
}

.gc-copy {
  font: inherit;
  font-size: var(--pd-text-xs, 0.78rem);
  font-weight: 600;
  color: var(--pd-text-muted);
  background: none;
  border: 1px solid var(--pd-border);
  border-radius: 99px;
  padding: 0.18rem 0.62rem;
  cursor: pointer;
  transition: color 140ms ease, border-color 140ms ease;
}
.gc-copy:hover { color: var(--pd-text); border-color: var(--pd-border-strong); }
.gc-copy:focus-visible { outline: 2px solid var(--pd-accent, currentColor); outline-offset: 2px; }

.gc-input-row { display: flex; gap: var(--pd-space-2); margin-top: var(--pd-space-2); align-items: stretch; }
.gc-input-row input { flex: 1; min-width: 0; }

.gc-abilities {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: var(--pd-space-2);
  font-size: var(--pd-text-sm);
  color: var(--pd-text-muted);
  max-width: 58ch;
}

.gc-abilities li { display: flex; gap: var(--pd-space-2); align-items: baseline; }

.gc-ic {
  width: 0.95rem;
  height: 0.95rem;
  flex: none;
  translate: 0 0.14rem;
  color: var(--pd-ok, #2f9e63);
}

.gc-ic-lock { color: var(--pd-warn, #b7791f); }

@media (prefers-reduced-motion: reduce) {
  .gc-copy { transition: none; }
}
'''
io.open(p, "a", encoding="utf-8", newline="").write(nl + css.replace("\n", nl))
print("gc css appended")
