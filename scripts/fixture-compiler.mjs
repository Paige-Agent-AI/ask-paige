// Transpile only test-owned inputs. Keep each fixture's globals and instance state separate.
import { API, ModuleKind, ScriptTarget } from "typescript/async";
import { readFile } from "node:fs/promises";

export async function compileFixture(source, format = "cjs") {
  if (format !== "esm" && format !== "cjs") throw new TypeError("Unknown fixture module format");
  const api = new API();
  try {
    const { outputText, diagnostics = [] } = await api.transpileModule(source, {
      compilerOptions: { module: format === "esm" ? ModuleKind.ES2022 : ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
      reportDiagnostics: true,
    });
    if (diagnostics.length) throw new Error("Fixture compile diagnostics: " + diagnostics.map(d => d.code).join(", "));
    return outputText;
  } finally {
    await api.close();
  }
}

// The existing browser simulations need a synchronous factory for each fresh instance.
export async function compileSources(paths) {
  const compiled = new Map();
  for (const path of paths) {
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    compiled.set(path, await compileFixture(source));
  }
  return path => {
    if (!compiled.has(path)) throw new Error("Unknown test source: " + path);
    return compiled.get(path);
  };
}
