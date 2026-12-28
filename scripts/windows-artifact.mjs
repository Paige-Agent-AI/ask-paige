// Resolve one Windows artifact from the same checked-in identity used by Tauri.
import { appendFileSync, lstatSync, readFileSync } from "node:fs";

const load = name => JSON.parse(readFileSync("src-tauri/" + name, "utf8"));
const config = { ...load("tauri.conf.json"), ...load("tauri.windows-release.conf.json") };
const { productName, mainBinaryName, identifier, version } = config;
const branded = productName === "Ask PAIGE";
if ((!branded && productName !== "PAIGE Desktop") || identifier !== "com.paige.desktop" ||
    (branded || mainBinaryName !== undefined) && mainBinaryName !== "paige-desktop" ||
    typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error("Review the Windows application identity or version before packaging.");
}
const installer = 'src-tauri/target/release/bundle/nsis/' + productName + '_' + version + '_x64-setup.exe';
const file = lstatSync(installer, { throwIfNoEntry: false });
const [mode] = process.argv.slice(2);
if (mode === "before") {
  if (file) throw new Error("Existing installer in the output folder. Use a clean build directory.");
} else if (mode === "after") {
  if (!file?.isFile() || file.size === 0) throw new Error("Expected a fresh x64 installer for " + productName);
  appendFileSync(process.env.GITHUB_OUTPUT, "installer=" + installer + "\n");
} else {
  throw new Error("Expected before or after.");
}
