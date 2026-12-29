// Prints authoritative build-kind evidence for a built executable as JSON.
//
// Added 2026-12-29 because the promotion tool embedded this call as a shell-quoted `node -e` string,
// which broke twice: first on Windows path separators, then on `ERR_UNSUPPORTED_ESM_URL_SCHEME`
// (a drive letter parses as a URL scheme). A file path argument beats string interpolation: quoting
// problems disappear and the behaviour is independently testable.
//
// Sibling modules resolve from THIS file's location, never from the caller's current directory - an
// earlier revision used process.cwd() and imported a same-named script from an unrelated worktree.
//
// Exit code 2 with {"ok":false} means INCONCLUSIVE. Callers must fail closed on it; inconclusive is
// never treated as a pass.
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const verifier = path.join(here, "verify-packaging.mjs");

const target = process.argv[2];
if (!target) {
  console.log(JSON.stringify({ ok: false, error: "usage: packaging-evidence.mjs <executable>" }));
  process.exit(2);
}
try {
  const mod = await import(pathToFileURL(verifier).href);
  const evidence = mod.packagingEvidence(path.resolve(target));
  console.log(JSON.stringify({ ok: true, exe: path.resolve(target), evidence }));
} catch (error) {
  console.log(JSON.stringify({
    ok: false,
    exe: target,
    error: String(error && error.message ? error.message : error),
  }));
  process.exit(2);
}
