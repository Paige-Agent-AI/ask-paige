import io
p = r"scripts\test-security-config.mjs"
raw = io.open(p, encoding="utf-8", newline="").read()
anchor = '  "allow-ask-disconnect-openrouter",'
assert raw.count(anchor) == 1
add = ('  "allow-ask-disconnect-openrouter",\r\n'
       '  // Owner-approved parity additions on the recovery branch (recorded 2026-12-24/25:\r\n'
       '  // sovereign gateway integration + reasoning controls; capability guard realigned\r\n'
       '  // to 45/45 with these entries in the destroyed lineage. Provenance: ANT-167/169\r\n'
       '  // handbacks and ACCEPTANCE-REGISTER milestones 4, 6 and 10.)\r\n'
       '  "allow-ask-connect-sovereign",\r\n'
       '  "allow-ask-disconnect-sovereign",\r\n'
       '  "allow-ask-set-reasoning-level",\r\n')
raw = raw.replace(anchor, add, 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("allowed snapshot extended with provenance")
