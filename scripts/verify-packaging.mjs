// Build evidence only. Never launch the executable. Use a clean target per lane.
import { readFileSync, globSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function packagingEvidence(exe) {
  const cwd=path.dirname(exe);
  const readOne = pattern => {
    const files=globSync(pattern,{cwd});
    if(files.length!==1) throw Error("Missing or ambiguous packaging record for "+pattern);
    return readFileSync(path.join(cwd,files[0]),"utf8");
  };
  const features = pattern => JSON.parse(JSON.parse(readOne(pattern)).features);
  const tauri=features("build/tauri/*/fingerprint/lib-tauri.json");
  const app=features("build/paige-desktop/*/fingerprint/bin-paige-desktop.json");
  const lib=features("build/paige-desktop/*/fingerprint/lib-paige_desktop_lib.json");
  const flags=globSync("build/tauri/*/run/stdout",{cwd}).flatMap(f=>
    readFileSync(path.join(cwd,f),"utf8").split(/\r?\n/).filter(s=>s.startsWith('cargo:dev=')));
  if(flags.length!==1)throw Error("Missing or ambiguous Tauri build mode");
  const deps=readOne("paige-desktop.d").replaceAll("\\","/");
  const image=readFileSync(exe);
  return {
    digest:createHash("sha256").update(image).digest("hex"),
    customProtocol:tauri.includes("custom-protocol"),mode:flags[0],
    frontend:deps.includes("/dist/index.html") && /\/dist\/assets\/index-[\w-]+\.js\b/.test(deps),
    appTest:app.includes("insecure-test-bypass"),libTest:lib.includes("insecure-test-bypass"),
    testCommand:image.includes("broker_test_force_readback_failure"),
    testGateway:image.includes("TEST-ONLY local harness gateway")
  };
}

export function checkPackaging(e,expected,kind) {
  if(!/^[a-f0-9]{64}$/i.test(expected??"") || e.digest!==expected.toLowerCase()) throw Error("Image digest mismatch");
  if(!e.customProtocol || e.mode!=="cargo:dev=false" || !e.frontend)throw Error("Expected a packaged frontend");
  if(!["test","release"].includes(kind))throw Error("Unknown build kind");
  if(![e.appTest,e.libTest,e.testCommand,e.testGateway].every(x=>x===(kind==="test")))throw Error("Build kind mismatch");
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , image, expected, kind]=process.argv;
  const evidence=packagingEvidence(path.resolve(image));
  console.log(JSON.stringify(evidence));
  try { checkPackaging(evidence,expected,kind);console.log("PASS packaging only"); }
  catch(e) { console.error("HOLD",e.message);process.exitCode=1; }
}
