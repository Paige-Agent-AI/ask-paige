import io

# ---------- TSX: copy + stroke/size unification ----------
p = r"src\screens\ModelsConnections.tsx"
raw = io.open(p, encoding="utf-8", newline="").read()
pairs = [
    ('"Consent was declined - nothing was stored. Try again whenever you\'re ready."',
     '"Consent was declined — nothing was stored. Try again whenever you\'re ready."'),
    ('"The browser sign-in didn\'t finish in time. Nothing was stored - try again."',
     '"The browser sign-in didn\'t finish in time. Nothing was stored — try again."'),
    ('setStatus("Finish in your browser - consent, then return here.");',
     'setStatus("Finish in your browser, then return here");'),
    ('setStatus("Client id saved on this computer. Gmail and Drive share it.");',
     'setStatus("Client id saved on this computer — Gmail and Drive share it");'),
    ('strokeWidth="1.6"', 'strokeWidth="1.5"'),   # only the gc check uses 1.6
]
for a, b in pairs:
    assert raw.count(a) >= 1, a[:60]
    raw = raw.replace(a, b)
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("tsx fixes applied")

# ---------- CSS: icon role color, baseline, weight ----------
p = r"src\screens\ModelsConnections.css"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
pairs = [
    (".gc-setup strong { font-weight: 650; }",
     ".gc-setup strong { font-weight: 500; }"),
    (".gc-abilities li { display: flex; gap: var(--pd-space-2); align-items: baseline; }",
     ".gc-abilities li { display: flex; gap: var(--pd-space-2); align-items: flex-start; }"),
    (""".gc-ic {
  width: 0.95rem;
  height: 0.95rem;
  flex: none;
  translate: 0 0.14rem;
  color: var(--pd-ok, #2f9e63);
}""",
     """.gc-ic {
  width: 16px;
  height: 16px;
  flex: none;
  margin-block-start: 2px;
  color: var(--pd-text-muted);
}"""),
    (".gc-ic-lock { color: var(--pd-warn, #b7791f); }", ""),
]
for a, b in pairs:
    a_nl = a.replace("\n", nl)
    assert a_nl in raw, a[:60]
    raw = raw.replace(a_nl, b.replace("\n", nl))
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("css fixes applied")
