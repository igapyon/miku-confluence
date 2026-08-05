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
if (!catalog.operations.some((operation) => operation.name === "page.inspect-markdown-preservation" && operation.executable === true && operation.requiredPermission === "READ")) {
  throw new Error("Runtime smoke did not expose the local Markdown preservation inspection workflow.");
}
if (!catalog.operations.some((operation) => operation.name === "page.apply-markdown-update" && operation.executable === true && operation.requiredPermission === "UPDATE")) {
  throw new Error("Runtime smoke did not expose the guarded Markdown apply workflow.");
}
if (!catalog.operations.some((operation) => operation.name === "page.prepare-markdown-create" && operation.executable === true)) {
  throw new Error("Runtime smoke did not expose the Markdown create prepare workflow.");
}
if (!catalog.operations.some((operation) => operation.name === "page.apply-markdown-create" && operation.executable === true && operation.requiredPermission === "CREATE")) {
  throw new Error("Runtime smoke did not expose the guarded Markdown create workflow.");
}
if (!catalog.operations.some((operation) => operation.name === "article.prepare-confluence-create" && operation.executable === true && operation.requiredPermission === "READ")) {
  throw new Error("Runtime smoke did not expose the local article create prepare workflow.");
}
if (!catalog.operations.some((operation) => operation.name === "snapshot.prepare-import" && operation.executable === true && operation.requiredPermission === "READ")) {
  throw new Error("Runtime smoke did not expose the snapshot import prepare workflow.");
}
if (!catalog.operations.some((operation) => operation.name === "snapshot.apply-import" && operation.executable === true && operation.requiredPermission === "CREATE")) {
  throw new Error("Runtime smoke did not expose the guarded snapshot import apply workflow.");
}

const codeMacroProbe = runtime.prepareCodeMacroProbe("", "ts", "const answer = 42;\n");
if (codeMacroProbe.ok !== true || codeMacroProbe.value.expected.language !== "javascript") {
  throw new Error("Runtime smoke could not prepare the local Code Block macro candidate.");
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

const parsedPreservingPrepare = runtime.parsePrepareMarkdownUpdateInput({
  snapshotDirectory: "workplace/snapshot",
  pageId: "100",
  workingMarkdownPath: "workplace/working.md",
  preservationProfile: "miku-confluence.markdown-preservation/v1",
  outputDirectory: "workplace/preserving-plan",
});
if (parsedPreservingPrepare.ok !== true) throw new Error("Runtime smoke could not parse the preserving Markdown prepare workflow input.");
const preservingPrepareDryRun = runtime.prepareMarkdownUpdateDryRun(parsedPreservingPrepare.value);
if (preservingPrepareDryRun.success !== true || preservingPrepareDryRun.dryRun !== true || !preservingPrepareDryRun.plan?.artifacts?.includes("artifacts/candidate-preservation.json")) {
  throw new Error("Runtime smoke preserving Markdown prepare workflow dry-run contract failed.");
}

const parsedPreservation = runtime.parseInspectMarkdownPreservationInput({
  snapshotDirectory: "workplace/snapshot",
  pageId: "100",
  workingMarkdownPath: "workplace/working.md",
  preservationProfile: "miku-confluence.markdown-preservation/v1",
  outputDirectory: "workplace/preservation",
});
if (parsedPreservation.ok !== true) throw new Error("Runtime smoke could not parse the Markdown preservation inspection input.");
const preservationDryRun = runtime.inspectMarkdownPreservationDryRun(parsedPreservation.value);
if (preservationDryRun.success !== true || preservationDryRun.dryRun !== true || preservationDryRun.plan?.outputDirectory !== "workplace/preservation") {
  throw new Error("Runtime smoke Markdown preservation inspection dry-run contract failed.");
}

const parsedApply = runtime.parseApplyMarkdownUpdateInput({
  planDirectory: "workplace/plan",
  expectedPlanDigest: "a".repeat(64),
  attemptDirectory: "workplace/attempt",
});
if (parsedApply.ok !== true) throw new Error("Runtime smoke could not parse the Markdown apply workflow input.");
const applyDryRun = runtime.applyMarkdownUpdateDryRun(parsedApply.value);
if (applyDryRun.success !== true || applyDryRun.dryRun !== true || applyDryRun.plan?.expectedPlanDigest !== "a".repeat(64)) {
  throw new Error("Runtime smoke Markdown apply workflow dry-run contract failed.");
}

const parsedPrepareCreate = runtime.parsePrepareMarkdownCreateInput({
  spaceId: "456",
  parentPageId: "100",
  title: "Runtime create",
  workingMarkdownPath: "workplace/working.md",
  outputDirectory: "workplace/create-plan",
});
if (parsedPrepareCreate.ok !== true) throw new Error("Runtime smoke could not parse the Markdown create prepare input.");
const prepareCreateDryRun = runtime.prepareMarkdownCreateDryRun(parsedPrepareCreate.value);
if (prepareCreateDryRun.success !== true || prepareCreateDryRun.dryRun !== true || prepareCreateDryRun.plan?.outputDirectory !== "workplace/create-plan") {
  throw new Error("Runtime smoke Markdown create prepare workflow dry-run contract failed.");
}

const parsedApplyCreate = runtime.parseApplyMarkdownCreateInput({
  planDirectory: "workplace/create-plan",
  expectedPlanDigest: "a".repeat(64),
  attemptDirectory: "workplace/create-attempt",
});
if (parsedApplyCreate.ok !== true) throw new Error("Runtime smoke could not parse the Markdown create apply input.");
const applyCreateDryRun = runtime.applyMarkdownCreateDryRun(parsedApplyCreate.value);
if (applyCreateDryRun.success !== true || applyCreateDryRun.dryRun !== true || applyCreateDryRun.plan?.outputDirectory !== "workplace/create-attempt") {
  throw new Error("Runtime smoke Markdown create apply workflow dry-run contract failed.");
}

const parsedArticlePrepare = runtime.parsePrepareArticleConfluenceCreateInput({
  spaceId: "456",
  parentPageId: "100",
  articleMarkdownPath: "workplace/article.md",
  outputDirectory: "workplace/article-plan",
});
if (parsedArticlePrepare.ok !== true) throw new Error("Runtime smoke could not parse the article create prepare input.");
const articlePrepareDryRun = runtime.prepareArticleConfluenceCreateDryRun(parsedArticlePrepare.value);
if (articlePrepareDryRun.success !== true || articlePrepareDryRun.dryRun !== true || articlePrepareDryRun.plan?.outputDirectory !== "workplace/article-plan") {
  throw new Error("Runtime smoke article create prepare workflow dry-run contract failed.");
}

const parsedPrepareImport = runtime.parsePrepareSnapshotImportInput({
  snapshotDirectory: "workplace/snapshot",
  sourceRootPageId: "100",
  targetSpaceId: "456",
  targetParentPageId: "900",
  outputDirectory: "workplace/import-plan",
});
if (parsedPrepareImport.ok !== true) throw new Error("Runtime smoke could not parse snapshot import prepare input.");
const prepareImportDryRun = runtime.prepareSnapshotImportDryRun(parsedPrepareImport.value);
if (prepareImportDryRun.success !== true || prepareImportDryRun.dryRun !== true || prepareImportDryRun.plan?.outputDirectory !== "workplace/import-plan") {
  throw new Error("Runtime smoke snapshot import prepare dry-run contract failed.");
}

const parsedApplyImport = runtime.parseApplySnapshotImportInput({
  planDirectory: "workplace/import-plan",
  expectedPlanDigest: "a".repeat(64),
  attemptDirectory: "workplace/import-attempt",
});
if (parsedApplyImport.ok !== true) throw new Error("Runtime smoke could not parse snapshot import apply input.");
const applyImportDryRun = runtime.applySnapshotImportDryRun(parsedApplyImport.value);
if (applyImportDryRun.success !== true || applyImportDryRun.dryRun !== true || applyImportDryRun.plan?.expectedPlanDigest !== "a".repeat(64)) {
  throw new Error("Runtime smoke snapshot import apply dry-run contract failed.");
}

const updateDryRun = await runtime.runApiOperation({
  operationName: "api.v2.updatePage",
  input: {
    path: { id: "100" },
    body: {
      id: "100",
      status: "current",
      title: "Runtime update",
      body: { representation: "storage", value: "<p>candidate</p>" },
      version: { number: 2 },
    },
  },
  dryRun: true,
  callPermissions: new Set(["UPDATE"]),
  environment: {},
  fetch: async () => { throw new Error("Runtime update dry-run must not fetch."); },
});
if (updateDryRun.success !== true || updateDryRun.dryRun !== true || updateDryRun.request?.method !== "PUT" || updateDryRun.request?.requestBody?.schemaValidated !== true || JSON.stringify(updateDryRun).includes("<p>candidate</p>")) {
  throw new Error("Runtime smoke update-page dry-run contract failed.");
}

const createDryRun = await runtime.runApiOperation({
  operationName: "api.v2.createPage",
  input: {
    body: {
      spaceId: "456",
      parentId: "100",
      status: "current",
      title: "Runtime create",
      body: { representation: "storage", value: "<p>candidate</p>" },
    },
  },
  dryRun: true,
  callPermissions: new Set(["CREATE"]),
  environment: {},
  fetch: async () => { throw new Error("Runtime create dry-run must not fetch."); },
});
if (createDryRun.success !== true || createDryRun.dryRun !== true || createDryRun.request?.method !== "POST" || createDryRun.request?.requestBody?.schemaValidated !== true || JSON.stringify(createDryRun).includes("<p>candidate</p>")) {
  throw new Error("Runtime smoke create-page dry-run contract failed.");
}

process.stdout.write("Runtime smoke passed.\n");
