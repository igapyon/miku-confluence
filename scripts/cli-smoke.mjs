import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const command = process.platform === "win32" ? "node.exe" : "node";
const bundlePath = fileURLToPath(new URL("../bundle/miku-confluence.mjs", import.meta.url));
const catalog = run(["operations", "list"]);
const output = JSON.parse(catalog.stdout);
if (!Array.isArray(output.operations) || output.operations.length === 0) {
  throw new Error("CLI smoke did not return a non-empty operation catalog.");
}
for (const operationName of [
  "api.v2.getPageById",
  "api.v2.getPageDirectChildren",
  "api.v2.getPageAttachments",
  "api.v2.getAttachmentById",
  "api.v2.getAttachmentLabels",
  "api.v2.getBlogPostById",
  "api.v2.getBlogPostLabels",
  "api.v2.getBlogPosts",
  "api.v2.getCustomContentById",
  "api.v2.getCustomContentByType",
  "api.v2.getLabelAttachments",
  "api.v2.getLabelBlogPosts",
  "api.v2.getLabels",
  "api.v2.getLabelPages",
  "api.v2.getPageLabels",
  "api.v2.getPages",
  "api.v2.getPagesInSpace",
  "api.v2.getSpaces",
  "api.v2.getSpaceById",
  "api.v2.getSpaceLabels",
]) {
  if (!output.operations.some((operation) => operation.name === operationName && operation.executable === true)) {
    throw new Error(`CLI smoke did not expose the implemented API operation ${operationName}.`);
  }
}
if (!output.operations.some((operation) => operation.name === "page.export-subtree" && operation.executable === true)) {
  throw new Error("CLI smoke did not expose the export workflow.");
}
if (!output.operations.some((operation) => operation.name === "page.prepare-markdown-update" && operation.executable === true)) {
  throw new Error("CLI smoke did not expose the offline Markdown prepare workflow.");
}
if (!output.operations.some((operation) => operation.name === "snapshot.export-markdown" && operation.executable === true)) {
  throw new Error("CLI smoke did not expose the Markdown export workflow.");
}

const apiDryRun = JSON.parse(run(["call", "api.v2.getPageById", "--dry-run"], '{"path":{"id":"100"},"query":{"body-format":"storage"}}').stdout);
if (apiDryRun.success !== true || apiDryRun.dryRun !== true || apiDryRun.request?.relativePath !== "/wiki/api/v2/pages/100?body-format=storage") {
  throw new Error("CLI bundle API dry-run contract failed.");
}

const spacesDryRun = JSON.parse(run(["call", "api.v2.getSpaces", "--dry-run"], '{"query":{"ids":["10"],"limit":1}}').stdout);
if (spacesDryRun.success !== true || spacesDryRun.dryRun !== true || spacesDryRun.request?.relativePath !== "/wiki/api/v2/spaces?ids=10&limit=1") {
  throw new Error("CLI bundle space-list dry-run contract failed.");
}

const pagesInSpaceDryRun = JSON.parse(run(["call", "api.v2.getPagesInSpace", "--dry-run"], '{"path":{"id":"10"},"query":{"status":["current"],"limit":1}}').stdout);
if (pagesInSpaceDryRun.success !== true || pagesInSpaceDryRun.dryRun !== true || pagesInSpaceDryRun.request?.relativePath !== "/wiki/api/v2/spaces/10/pages?status=current&limit=1") {
  throw new Error("CLI bundle space-page-list dry-run contract failed.");
}

const labelPagesDryRun = JSON.parse(run(["call", "api.v2.getLabelPages", "--dry-run"], '{"path":{"id":"10"},"query":{"space-id":["20"],"limit":1}}').stdout);
if (labelPagesDryRun.success !== true || labelPagesDryRun.dryRun !== true || labelPagesDryRun.request?.relativePath !== "/wiki/api/v2/labels/10/pages?space-id=20&limit=1") {
  throw new Error("CLI bundle label-page-list dry-run contract failed.");
}

const pageLabelsDryRun = JSON.parse(run(["call", "api.v2.getPageLabels", "--dry-run"], '{"path":{"id":"10"},"query":{"prefix":"global","limit":1}}').stdout);
if (pageLabelsDryRun.success !== true || pageLabelsDryRun.dryRun !== true || pageLabelsDryRun.request?.relativePath !== "/wiki/api/v2/pages/10/labels?prefix=global&limit=1") {
  throw new Error("CLI bundle page-label-list dry-run contract failed.");
}

const attachmentLabelsDryRun = JSON.parse(run(["call", "api.v2.getAttachmentLabels", "--dry-run"], '{"path":{"id":"10"},"query":{"prefix":"global","limit":1}}').stdout);
if (attachmentLabelsDryRun.success !== true || attachmentLabelsDryRun.dryRun !== true || attachmentLabelsDryRun.request?.relativePath !== "/wiki/api/v2/attachments/10/labels?prefix=global&limit=1") {
  throw new Error("CLI bundle attachment-label-list dry-run contract failed.");
}

const blogPostsDryRun = JSON.parse(run(["call", "api.v2.getBlogPosts", "--dry-run"], '{"query":{"space-id":["10"],"limit":1}}').stdout);
if (blogPostsDryRun.success !== true || blogPostsDryRun.dryRun !== true || blogPostsDryRun.request?.relativePath !== "/wiki/api/v2/blogposts?space-id=10&limit=1") {
  throw new Error("CLI bundle blog-post-list dry-run contract failed.");
}

const labelBlogPostsDryRun = JSON.parse(run(["call", "api.v2.getLabelBlogPosts", "--dry-run"], '{"path":{"id":"10"},"query":{"space-id":["20"],"limit":1}}').stdout);
if (labelBlogPostsDryRun.success !== true || labelBlogPostsDryRun.dryRun !== true || labelBlogPostsDryRun.request?.relativePath !== "/wiki/api/v2/labels/10/blogposts?space-id=20&limit=1") {
  throw new Error("CLI bundle label-blog-post-list dry-run contract failed.");
}

const customContentDryRun = JSON.parse(run(["call", "api.v2.getCustomContentByType", "--dry-run"], '{"query":{"type":"example:custom","space-id":["10"],"limit":1}}').stdout);
if (customContentDryRun.success !== true || customContentDryRun.dryRun !== true || customContentDryRun.request?.relativePath !== "/wiki/api/v2/custom-content?type=example%3Acustom&space-id=10&limit=1") {
  throw new Error("CLI bundle custom-content-list dry-run contract failed.");
}

const workflowDryRun = JSON.parse(run(["call", "page.export-subtree", "--dry-run"], '{"rootPageId":"100","outputDirectory":"workplace/smoke-export","includeAttachments":true}').stdout);
if (workflowDryRun.success !== true || workflowDryRun.dryRun !== true || workflowDryRun.plan?.includeAttachments !== true) {
  throw new Error("CLI bundle workflow dry-run contract failed.");
}

const prepareDryRun = JSON.parse(run(["call", "page.prepare-markdown-update", "--dry-run"], '{"snapshotDirectory":"workplace/smoke-export","pageId":"100","workingMarkdownPath":"workplace/working.md","outputDirectory":"workplace/smoke-plan"}').stdout);
if (prepareDryRun.success !== true || prepareDryRun.dryRun !== true || prepareDryRun.plan?.outputDirectory !== "workplace/smoke-plan") {
  throw new Error("CLI bundle Markdown prepare workflow dry-run contract failed.");
}

const markdownDryRun = JSON.parse(run(["call", "snapshot.export-markdown", "--dry-run"], '{"inputDirectory":"workplace/smoke-export","outputDirectory":"workplace/smoke-markdown"}').stdout);
if (markdownDryRun.success !== true || markdownDryRun.dryRun !== true || markdownDryRun.plan?.inputDirectory !== "workplace/smoke-export") {
  throw new Error("CLI bundle Markdown workflow dry-run contract failed.");
}

const configDirectory = await mkdtemp(join(tmpdir(), "miku-confluence-cli-smoke-"));
try {
  const configInit = JSON.parse(run(["config", "init"], undefined, configDirectory).stdout);
  if (configInit.success !== true || configInit.created !== true || configInit.path !== ".env") {
    throw new Error("CLI bundle config init contract failed.");
  }
  const template = await readFile(join(configDirectory, ".env"), "utf8");
  if (!template.includes('export MIKU_CONFLUENCE_API_TOKEN=""')) {
    throw new Error("CLI bundle config init did not create the values-empty template.");
  }
} finally {
  await rm(configDirectory, { recursive: true, force: true });
}

process.stdout.write("CLI smoke passed.\n");

function run(arguments_, input, cwd) {
  const result = spawnSync(command, [bundlePath, ...arguments_], {
    cwd,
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
