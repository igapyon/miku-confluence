import { spawnSync } from "node:child_process";

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const result = spawnSync(npmCommand, ["pack", "--dry-run", "--json", "--cache", "workplace/.npm-cache"], { encoding: "utf8" });
if (result.error) throw result.error;
if (result.status !== 0) {
  process.stderr.write(result.stderr);
  throw new Error(`npm pack --dry-run failed with exit code ${result.status ?? "unknown"}.`);
}
const packed = JSON.parse(result.stdout);
if (!Array.isArray(packed) || packed.length !== 1 || !Array.isArray(packed[0]?.files)) {
  throw new Error("npm pack --dry-run did not return one file manifest.");
}
const files = new Set(packed[0].files.map((file) => file.path));
for (const required of ["README.md", "LICENSE", "bundle/miku-confluence.mjs", "bundle/miku-confluence-runtime.mjs", "dist/cli.js", "dist/runtime.js", "dist/runtime.d.ts"]) {
  if (!files.has(required)) throw new Error(`Package manifest is missing required file: ${required}`);
}
for (const path of files) {
  if (path === ".env" || path.startsWith("workplace/") || path.startsWith("node_modules/") || path.includes(".npm-cache")) {
    throw new Error(`Package manifest contains an excluded local path: ${path}`);
  }
}
process.stdout.write(`Package check passed (${files.size} files).\n`);
