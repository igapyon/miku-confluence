import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const packageJson = JSON.parse(await readFile("package.json", "utf8"));
const cliBundlePath = fileURLToPath(new URL("../bundle/miku-confluence.mjs", import.meta.url));
const runtimeBundlePath = fileURLToPath(new URL("../bundle/miku-confluence-runtime.mjs", import.meta.url));

const version = runCli(["--version"]);
if (version.stdout !== `${packageJson.version}\n`) {
  throw new Error("CLI bundle --version did not match package.json.");
}

const help = runCli(["--help"]);
if (!help.stdout.includes("miku-confluence")) {
  throw new Error("CLI bundle --help did not return help text.");
}

const summary = JSON.parse(runCli(["operations", "list", "--summary"]).stdout);
if (summary.view !== "summary" || !Array.isArray(summary.operations) || summary.operations.length === 0) {
  throw new Error("CLI bundle compact operation summary was invalid.");
}

const runtime = await import(pathToFileURL(runtimeBundlePath).href);
if (typeof runtime.listOperations !== "function" || typeof runtime.runApiOperation !== "function" || typeof runtime.runPrepareArticleConfluenceCreateWorkflow !== "function" || typeof runtime.prepareCodeMacroProbe !== "function") {
  throw new Error("Runtime bundle did not expose the documented API.");
}
const catalog = runtime.listOperations();
if (!Array.isArray(catalog.operations) || catalog.operations.length === 0) {
  throw new Error("Runtime bundle did not return an operation catalog.");
}

process.stdout.write("Bundle smoke passed.\n");

function runCli(arguments_) {
  const result = spawnSync(process.execPath, [cliBundlePath, ...arguments_], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stderr);
    throw new Error(`CLI bundle smoke failed with exit code ${result.status ?? "unknown"}.`);
  }
  return result;
}
