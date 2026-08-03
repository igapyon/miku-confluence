import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const packageJson = JSON.parse(await readFile("package.json", "utf8"));
const prefix = `${packageJson.name}-${packageJson.version}/`;
const outputDirectory = "workplace/source-archives";
const outputPath = `${outputDirectory}/${packageJson.name}-${packageJson.version}-source.tar.gz`;
await mkdir(outputDirectory, { recursive: true });

const result = spawnSync("git", ["archive", "--format=tar.gz", `--prefix=${prefix}`, "HEAD"], { encoding: null, maxBuffer: 64 * 1024 * 1024 });
if (result.error) throw result.error;
if (result.status !== 0 || result.stdout === null) {
  process.stderr.write(result.stderr?.toString("utf8") ?? "");
  throw new Error(`git archive failed with exit code ${result.status ?? "unknown"}.`);
}
await writeFile(outputPath, result.stdout);
process.stdout.write(`Wrote source archive: ${outputPath}\n`);
