#!/usr/bin/env node
// Disk-space preflight for substantial builds.
//
// A full native build needs several gigabytes of scratch space. Running out
// mid-link leaves a large partial target directory and can destabilize the
// workstation, so check first and fail with the exact numbers.
//
// Usage: node scripts/preflight-disk.mjs [minimum-gigabytes] [directory]
import { statfsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const minimum = Number(process.argv[2] ?? 3);
const directory = path.resolve(process.argv[3] ?? root);

export function freeGigabytes(directory) {
  const stats = statfsSync(directory);
  return (stats.bavail * stats.bsize) / (1024 ** 3);
}

if (!Number.isFinite(minimum) || minimum <= 0) {
  console.error("preflight: the minimum must be a positive number of gigabytes");
  process.exit(2);
}
const free = freeGigabytes(directory);
if (free < minimum) {
  console.error(`preflight: ${free.toFixed(2)} GB free on ${directory}, ${minimum} GB required. ` +
    "Remove verified disposable build output or caches before building.");
  process.exit(1);
}
console.log(`preflight: ${free.toFixed(2)} GB free on ${directory} (minimum ${minimum} GB).`);
