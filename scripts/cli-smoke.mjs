import { spawnSync } from "node:child_process";

const command = process.platform === "win32" ? "node.exe" : "node";
const catalog = run(["operations", "list"]);
const output = JSON.parse(catalog.stdout);
if (!Array.isArray(output.operations) || output.operations.length === 0) {
  throw new Error("CLI smoke did not return a non-empty operation catalog.");
}
if (!output.operations.some((operation) => operation.name === "api.v2.getPageById" && operation.executable === true)) {
  throw new Error("CLI smoke did not expose the initial API operation.");
}
if (!output.operations.some((operation) => operation.name === "page.export-subtree" && operation.executable === true)) {
  throw new Error("CLI smoke did not expose the export workflow.");
}

const apiDryRun = JSON.parse(run(["call", "api.v2.getPageById", "--dry-run"], '{"path":{"id":"100"},"query":{"body-format":"storage"}}').stdout);
if (apiDryRun.success !== true || apiDryRun.dryRun !== true || apiDryRun.request?.relativePath !== "/wiki/api/v2/pages/100?body-format=storage") {
  throw new Error("CLI bundle API dry-run contract failed.");
}

const workflowDryRun = JSON.parse(run(["call", "page.export-subtree", "--dry-run"], '{"rootPageId":"100","outputDirectory":"workplace/smoke-export","includeAttachments":true}').stdout);
if (workflowDryRun.success !== true || workflowDryRun.dryRun !== true || workflowDryRun.plan?.includeAttachments !== true) {
  throw new Error("CLI bundle workflow dry-run contract failed.");
}

process.stdout.write("CLI smoke passed.\n");

function run(arguments_, input) {
  const result = spawnSync(command, ["bundle/miku-confluence.mjs", ...arguments_], {
    encoding: "utf8",
    input,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stderr);
    throw new Error(`CLI smoke failed with exit code ${result.status ?? "unknown"}.`);
  }
  return result;
}
