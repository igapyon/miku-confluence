const runtime = await import("../dist/runtime.js");

const catalog = runtime.listOperations();
if (!Array.isArray(catalog.operations) || !catalog.operations.some((operation) => operation.name === "page.export-subtree" && operation.executable === true)) {
  throw new Error("Runtime smoke did not expose the executable export workflow.");
}

const dryRun = await runtime.runExportSubtree(
  { rootPageId: "100", outputDirectory: "workplace/runtime-smoke", includeAttachments: true },
  { apiBaseUrl: new URL("https://miku-confluence.invalid/wiki/api/v2"), openApiSource: runtime.confluenceV2OpenApiSource },
  true,
);
if (dryRun.success !== true || dryRun.dryRun !== true || dryRun.plan?.includeAttachments !== true) {
  throw new Error("Runtime smoke workflow dry-run contract failed.");
}

process.stdout.write("Runtime smoke passed.\n");
