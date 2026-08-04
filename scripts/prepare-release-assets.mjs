import { spawnSync } from "node:child_process";
import { access, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";

const packageJson = JSON.parse(await readFile("package.json", "utf8"));
const name = packageJson.name;
const version = process.env.RELEASE_VERSION ?? packageJson.version;
if (!/^\d+\.\d+\.\d+(?:\.\d+)*$/.test(version)) {
  throw new Error(`RELEASE_VERSION must be a semantic version or dot suffix: ${version}`);
}
const outputDirectory = "release-assets";
const sourceArchive = `${name}-${version}-sources.tgz`;

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });

const bundledArtifacts = [
  ["bundle/miku-confluence.mjs", `${outputDirectory}/${name}-${version}.mjs`],
  ["bundle/miku-confluence-runtime.mjs", `${outputDirectory}/${name}-runtime-${version}.mjs`],
];
for (const [source, destination] of bundledArtifacts) {
  await access(source);
  await copyFile(source, destination);
}

const archive = spawnSync(
  "git",
  ["archive", "--format=tar.gz", `--prefix=${name}-${version}/`, "HEAD"],
  { encoding: null, maxBuffer: 64 * 1024 * 1024 },
);
if (archive.error) throw archive.error;
if (archive.status !== 0 || archive.stdout === null) {
  process.stderr.write(archive.stderr?.toString("utf8") ?? "");
  throw new Error(`git archive failed with exit code ${archive.status ?? "unknown"}.`);
}
await writeFile(`${outputDirectory}/${sourceArchive}`, archive.stdout);

process.stdout.write(`Prepared release assets in ${outputDirectory}/ for ${name} ${version}.\n`);
