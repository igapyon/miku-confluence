const runtime = await import("../dist/runtime.js");

const catalog = runtime.listOperations();
if (!Array.isArray(catalog.operations) || !catalog.operations.some((operation) => operation.name === "page.export-subtree" && operation.executable === true)) {
  throw new Error("Runtime smoke did not expose the executable export workflow.");
}
if (!catalog.operations.some((operation) => operation.name === "snapshot.export-markdown" && operation.executable === true)) {
  throw new Error("Runtime smoke did not expose the executable Markdown export workflow.");
}
if (!catalog.operations.some((operation) => operation.name === "page.prepare-markdown-update" && operation.executable === true)) {
  throw new Error("Runtime smoke did not expose the executable Markdown prepare workflow.");
}

const dryRun = await runtime.runExportSubtree(
  { rootPageId: "100", outputDirectory: "workplace/runtime-smoke", includeAttachments: true },
  { apiBaseUrl: new URL("https://miku-confluence.invalid/wiki/api/v2"), openApiSource: runtime.confluenceV2OpenApiSource },
  true,
);
if (dryRun.success !== true || dryRun.dryRun !== true || dryRun.plan?.includeAttachments !== true) {
  throw new Error("Runtime smoke workflow dry-run contract failed.");
}

const parsedMarkdown = runtime.parseExportMarkdownInput({ inputDirectory: "workplace/snapshot", outputDirectory: "workplace/markdown" });
if (parsedMarkdown.ok !== true) throw new Error("Runtime smoke could not parse the Markdown workflow input.");
const markdownDryRun = runtime.exportMarkdownDryRun(parsedMarkdown.value);
if (markdownDryRun.success !== true || markdownDryRun.dryRun !== true || markdownDryRun.plan?.outputDirectory !== "workplace/markdown") {
  throw new Error("Runtime smoke Markdown workflow dry-run contract failed.");
}

const parsedPrepare = runtime.parsePrepareMarkdownUpdateInput({
  snapshotDirectory: "workplace/snapshot",
  pageId: "100",
  workingMarkdownPath: "workplace/working.md",
  outputDirectory: "workplace/plan",
});
if (parsedPrepare.ok !== true) throw new Error("Runtime smoke could not parse the Markdown prepare workflow input.");
const prepareDryRun = runtime.prepareMarkdownUpdateDryRun(parsedPrepare.value);
if (prepareDryRun.success !== true || prepareDryRun.dryRun !== true || prepareDryRun.plan?.outputDirectory !== "workplace/plan") {
  throw new Error("Runtime smoke Markdown prepare workflow dry-run contract failed.");
}

process.stdout.write("Runtime smoke passed.\n");
