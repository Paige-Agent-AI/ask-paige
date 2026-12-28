// Only a complete, plain pipe table in its own Markdown paragraph qualifies.
// Leave other Markdown to the original renderer, especially raw HTML and code.
export function answerTable(raw: string) {
  if (raw.length > 24000 || !raw.startsWith("|") || /[\\`<>\[\]]/.test(raw)) return;
  const lines = raw.split(/\r?\n/).map(s => s.trim());
  if (lines.length < 3 || lines.length > 102 || lines.some(s => !s.startsWith("|") || !s.endsWith("|"))) return;
  const rows = lines.map(s => s.slice(1, -1).split("|").map(cell => cell.trim()));
  const [headers, rules, ...body] = rows;
  if (headers.length < 2 || headers.length > 10 || headers.some(s => !s)
      || rows.some(row => row.length !== headers.length)
      || !rules.every(s => /^:?-{3,}:?$/.test(s))) return;
  return { headers, body, alignment: rules.map(s => s.endsWith(":") ? (s.startsWith(":") ? "center" : "right") : "left") };
}

