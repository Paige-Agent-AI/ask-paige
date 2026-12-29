// Emits an isolated fixture root as JSON so a non-Node driver (PowerShell UIA) can reuse the exact
// directory contract the Node runtime suites already depend on, instead of re-implementing it.
import { isolatedFixture, runtimeProject } from "./packaged-test-fixture.mjs";

const f = isolatedFixture(runtimeProject());
console.log(JSON.stringify({ root: f.root, project: f.project, env: f.env }));
