#!/usr/bin/env node
// Build-to-source fidelity verifier (permanent release-engineering protection).
// Compares every release input between the source branch tree and the build tree:
//   src-tauri/ (capabilities, permissions, build.rs, Cargo.toml, tauri*.conf.json, icons, src, ...)
//   src/ (frontend), scripts/, package.json, package-lock.json, index.html, tsconfig*, vite config.
// Excludes generated/build-only dirs: target, target-test, gen, node_modules, dist, .git.
// Exits 1 when any source input is MISSING or STALE in the build tree, or an unexplained EXTRA exists.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, lstatSync } from 'node:fs';
import path from 'node:path';

const [repo, build] = process.argv.slice(2);
if (!repo || !build) { console.error('usage: verify-build-fidelity.mjs <repoRoot> <buildRoot>'); process.exit(2); }
const EXCLUDE = new Set(['target', 'target-test', 'gen', 'node_modules', 'dist', '.git']);
const ROOTS = ['src-tauri', 'src', 'scripts'];
const TOP = ['package.json', 'package-lock.json', 'index.html', 'vite.config.ts', 'vite.config.js', 'tsconfig.json', 'tsconfig.node.json'];
const h = p => createHash('sha256').update(readFileSync(p)).digest('hex');

function walk(root, rel, out) {
  const full = path.join(root, rel);
  if (!existsSync(full)) return;
  for (const name of readdirSync(full)) {
    if (EXCLUDE.has(name)) continue;
    const relp = path.join(rel, name);
    const st = lstatSync(path.join(root, relp));
    if (st.isDirectory()) walk(root, relp, out);
    else if (st.isFile()) out.set(relp.replace(/\\/g, '/'), h(path.join(root, relp)));
  }
}
function manifest(root) {
  const m = new Map();
  for (const r of ROOTS) walk(root, r, m);
  for (const f of TOP) { const p = path.join(root, f); if (existsSync(p) && lstatSync(p).isFile()) m.set(f, h(p)); }
  return m;
}
const src = manifest(repo), dst = manifest(build);
const missing = [], stale = [], extra = [];
for (const [k, v] of src) { if (!dst.has(k)) missing.push(k); else if (dst.get(k) !== v) stale.push(k); }
for (const k of dst.keys()) if (!src.has(k)) extra.push(k);
// Extras matter in compiled inputs (src-tauri) and top-level manifests; script/src extras are reported as warnings.
const criticalExtra = extra.filter(k => k.startsWith('src-tauri/') || !k.includes('/'));
const warnExtra = extra.filter(k => !criticalExtra.includes(k));
const report = { source: repo, build, checked: src.size, missing, stale, criticalExtra, warnExtra, ok: !missing.length && !stale.length && !criticalExtra.length };
if (!report.ok) {
  console.error('FIDELITY FAIL ' + JSON.stringify(report));
  process.exit(1);
}
console.log('FIDELITY OK files=' + src.size + ' warnings=' + JSON.stringify({ warnExtra }));
