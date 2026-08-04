import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { convertStorageToMarkdown, type MarkdownAttachmentReference, type StorageAnnotation, type StorageOpaqueBlock, type StorageRenderedBlock } from "../../core/markdown/storage-to-markdown.js";
import { stringifyJson } from "../../core/json.js";
import { sha256 } from "../../core/markdown/markdown-storage-profile.js";
import { buildPreservationBaseline, buildPreservationInlineRanges, linkAnnotationsToBlocks, pageAttributesSchemaVersion, type PreservationOpaqueExtension } from "../../core/markdown/preservation.js";
import { exportMarkdownFailure, type ExportMarkdownInput } from "../../core/workflows/export-markdown.js";
import type { Diagnostic, MarkdownExportCounts, WorkflowExecutionEnvelope } from "../../core/types.js";
import { planSnapshotOutput, type SnapshotWriterPlan } from "./snapshot-writer.js";

const operationName = "snapshot.export-markdown";

interface SnapshotPage {
  readonly pageId: string;
  readonly title: string;
  readonly spaceId: string | undefined;
  readonly storage: string;
  readonly sourcePagePath: string;
  readonly sourceStoragePath: string;
  readonly version: number | undefined;
}

interface PageAttributeSidecar {
  readonly attributeCount: number;
  readonly content: string;
  readonly markdown: string;
  readonly sha256: string;
}

interface AttachmentArtifact extends MarkdownAttachmentReference {
  readonly originalFileName: string;
  readonly sourcePath: string;
}

interface SourceSnapshot {
  readonly pages: readonly SnapshotPage[];
  readonly rootPageId: string;
  readonly tree: string;
  readonly treeNodes: readonly SnapshotTreeNode[];
  readonly attachmentsByPageId: ReadonlyMap<string, ReadonlyMap<string, AttachmentArtifact | undefined>>;
  readonly attachmentArtifactsByPageId: ReadonlyMap<string, readonly AttachmentArtifact[]>;
  readonly attachmentDiagnosticsByPageId: ReadonlyMap<string, readonly Diagnostic[]>;
}

interface SnapshotTreeNode {
  readonly pageId: string;
  readonly traversalParentPageId: string | undefined;
}

export async function exportSnapshotAsMarkdown(input: ExportMarkdownInput): Promise<WorkflowExecutionEnvelope> {
  let source: Awaited<ReturnType<typeof readSourceSnapshot>>;
  try {
    source = await readSourceSnapshot(input.inputDirectory);
  } catch {
    return exportMarkdownFailure([{
      severity: "error",
      code: "INVALID_SNAPSHOT",
      message: "The input directory is not a complete, safe miku-confluence export snapshot.",
      operation: operationName,
    }]);
  }
  if (source.ok === false) return exportMarkdownFailure([source.diagnostic]);

  const outputPlan = await planSnapshotOutput(input.outputDirectory, operationName);
  if (outputPlan.ok === false) return exportMarkdownFailure([outputPlan.diagnostic]);

  let writer: MarkdownExportWriter | undefined;
  try {
    writer = await MarkdownExportWriter.create(outputPlan.value);
    const counts: { -readonly [Key in keyof MarkdownExportCounts]: number } = {
      pagesConverted: 0,
      pagesWithWarnings: 0,
      attachmentsCopied: 0,
      attributesPreserved: 0,
    };
    const diagnostics: Diagnostic[] = [];
    const pageIds = new Set(source.value.pages.map((page) => page.pageId));
    await writer.writeTree(source.value.tree);

    for (const page of source.value.pages) {
      const pageDiagnostics = [...(source.value.attachmentDiagnosticsByPageId.get(page.pageId) ?? [])];
      let converted: ReturnType<typeof convertStorageToMarkdown>;
      try {
        converted = convertStorageToMarkdown(page.storage, {
          pageId: page.pageId,
          pageIds,
          attachmentsByPageId: source.value.attachmentsByPageId,
        });
      } catch {
        await writer.abort();
        return exportMarkdownFailure([{
          severity: "error",
          code: "INVALID_SNAPSHOT",
          message: "The input snapshot contains storage XML that could not be parsed safely.",
          operation: operationName,
          pageId: page.pageId,
        }]);
      }
      pageDiagnostics.push(...converted.diagnostics);
      const attributeSidecar = createPageAttributeSidecar(page, converted.markdown, converted.annotations, converted.opaqueBlocks, converted.renderedBlocks);
      for (const attachment of source.value.attachmentArtifactsByPageId.get(page.pageId) ?? []) {
        await writer.copyAttachment(page.pageId, attachment);
        counts.attachmentsCopied += 1;
      }
      await writer.writePage(page, pageMarkdown(page, attributeSidecar.markdown, attributeSidecar), attributeSidecar, pageDiagnostics);
      counts.pagesConverted += 1;
      counts.attributesPreserved += attributeSidecar.attributeCount;
      if (pageDiagnostics.some((diagnostic) => diagnostic.severity === "warning")) counts.pagesWithWarnings += 1;
      diagnostics.push(...pageDiagnostics);
    }
    await writer.writeIndex(markdownIndex(source.value));

    const manifest = {
      schemaVersion: "miku-confluence.markdown-export/v1",
      complete: true,
      source: {
        snapshotSchemaVersion: "miku-confluence.export/v1",
        rootPageId: source.value.rootPageId,
      },
      paths: { index: "index.md", tree: "tree.json", pages: "pages" },
      counts,
      diagnostics: {
        summary: diagnosticSummary(diagnostics),
        items: diagnostics,
      },
    };
    await writer.writeManifest(manifest);
    await writer.finalize();
    return {
      schemaVersion: 1,
      operation: operationName,
      kind: "workflow",
      success: true,
      result: {
        inputDirectory: input.inputDirectory,
        outputDirectory: input.outputDirectory,
        complete: true,
        counts,
      },
      diagnostics,
    };
  } catch {
    if (writer !== undefined) await writer.abort();
    return exportMarkdownFailure([{
      severity: "error",
      code: "FILESYSTEM_ERROR",
      message: "The Markdown export could not be written safely.",
      operation: operationName,
    }]);
  }
}

async function readSourceSnapshot(inputDirectory: string): Promise<{ readonly ok: true; readonly value: SourceSnapshot } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const root = resolve(inputDirectory);
  const rootStat = await safeLstat(root);
  if (rootStat === undefined || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return invalidSnapshot();

  const manifest = await readJsonFile(resolve(root, "export.json"));
  if (!isRecord(manifest) || manifest.schemaVersion !== "miku-confluence.export/v1" || manifest.complete !== true || !isPageId(manifest.rootPageId)) {
    return invalidSnapshot();
  }
  const tree = await readRegularTextFile(resolve(root, "tree.json"));
  if (tree === undefined) return invalidSnapshot();
  const treeValue = parseJson(tree);
  if (!isRecord(treeValue)
    || treeValue.schemaVersion !== "miku-confluence.tree/v1"
    || treeValue.rootPageId !== manifest.rootPageId
    || !Array.isArray(treeValue.nodes)) return invalidSnapshot();
  const pagesRoot = resolve(root, "pages");
  const pagesRootStat = await safeLstat(pagesRoot);
  if (pagesRootStat === undefined || !pagesRootStat.isDirectory() || pagesRootStat.isSymbolicLink()) return invalidSnapshot();

  const pageIds: string[] = [];
  const treeNodes: SnapshotTreeNode[] = [];
  for (const node of treeValue.nodes) {
    if (!isRecord(node) || !isPageId(node.pageId) || node.artifactStatus !== "written") return invalidSnapshot();
    if (pageIds.includes(node.pageId)) return invalidSnapshot();
    const traversalParentPageId = node.traversalParentPageId;
    if (traversalParentPageId !== undefined && traversalParentPageId !== null && !isPageId(traversalParentPageId)) return invalidSnapshot();
    pageIds.push(node.pageId);
    treeNodes.push({
      pageId: node.pageId,
      traversalParentPageId: typeof traversalParentPageId === "string" ? traversalParentPageId : undefined,
    });
  }
  if (pageIds.length === 0 || !pageIds.includes(manifest.rootPageId)) return invalidSnapshot();

  const pages: SnapshotPage[] = [];
  const attachmentsByPageId = new Map<string, ReadonlyMap<string, AttachmentArtifact | undefined>>();
  const attachmentArtifactsByPageId = new Map<string, readonly AttachmentArtifact[]>();
  const attachmentDiagnosticsByPageId = new Map<string, readonly Diagnostic[]>();
  for (const pageId of pageIds) {
    const directory = resolve(root, "pages", pageId);
    const directoryStat = await safeLstat(directory);
    if (directoryStat === undefined || !directoryStat.isDirectory() || directoryStat.isSymbolicLink()) return invalidSnapshot();
    const pagePath = resolve(directory, "page.api-v2.json");
    const pageBody = await readJsonFile(pagePath);
    const storagePath = resolve(directory, "body.storage.xml");
    const storage = await readRegularTextFile(storagePath);
    if (!isRecord(pageBody)
      || pageBody.id !== pageId
      || typeof pageBody.title !== "string"
      || storage === undefined
      || storageValue(pageBody) !== storage) return invalidSnapshot();
    pages.push({
      pageId,
      title: pageBody.title,
      spaceId: typeof pageBody.spaceId === "string" ? pageBody.spaceId : undefined,
      storage,
      sourcePagePath: `pages/${pageId}/page.api-v2.json`,
      sourceStoragePath: `pages/${pageId}/body.storage.xml`,
      version: pageVersion(pageBody),
    });
    const attachments = await readAttachments(directory, pageId);
    attachmentsByPageId.set(pageId, attachments.byName);
    attachmentArtifactsByPageId.set(pageId, attachments.artifacts);
    attachmentDiagnosticsByPageId.set(pageId, attachments.diagnostics);
  }
  return {
    ok: true,
    value: {
      rootPageId: manifest.rootPageId,
      tree,
      treeNodes,
      pages,
      attachmentsByPageId,
      attachmentArtifactsByPageId,
      attachmentDiagnosticsByPageId,
    },
  };
}

async function readAttachments(pageDirectory: string, pageId: string): Promise<{
  readonly artifacts: readonly AttachmentArtifact[];
  readonly byName: ReadonlyMap<string, AttachmentArtifact | undefined>;
  readonly diagnostics: readonly Diagnostic[];
}> {
  const attachmentRoot = resolve(pageDirectory, "attachments");
  const attachmentRootStat = await safeLstat(attachmentRoot);
  if (attachmentRootStat === undefined) return { artifacts: [], byName: new Map(), diagnostics: [] };
  if (!attachmentRootStat.isDirectory() || attachmentRootStat.isSymbolicLink()) return malformedAttachmentResult(pageId);
  const entries = await readdir(attachmentRoot, { withFileTypes: true });
  const artifacts: AttachmentArtifact[] = [];
  const diagnostics: Diagnostic[] = [];
  for (const entry of entries.sort((left, right) => compareCodePoint(left.name, right.name))) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !isAttachmentId(entry.name)) {
      diagnostics.push(malformedAttachmentDiagnostic(pageId));
      continue;
    }
    const directory = resolve(attachmentRoot, entry.name);
    const content = await readJsonFile(resolve(directory, "content.json"));
    if (!isRecord(content)
      || content.attachmentId !== entry.name
      || typeof content.originalFileName !== "string"
      || !isSafeContentPath(content.contentPath)) {
      diagnostics.push(malformedAttachmentDiagnostic(pageId));
      continue;
    }
    const sourcePath = resolve(directory, content.contentPath);
    if (await readRegularFileStatus(sourcePath) === false) {
      diagnostics.push(malformedAttachmentDiagnostic(pageId));
      continue;
    }
    artifacts.push({
      attachmentId: entry.name,
      contentPath: content.contentPath,
      originalFileName: content.originalFileName,
      sourcePath,
    });
  }
  const byName = new Map<string, AttachmentArtifact | undefined>();
  for (const artifact of artifacts) {
    if (byName.has(artifact.originalFileName)) byName.set(artifact.originalFileName, undefined);
    else byName.set(artifact.originalFileName, artifact);
  }
  return { artifacts, byName, diagnostics };
}

class MarkdownExportWriter {
  private constructor(
    private readonly plan: SnapshotWriterPlan,
    private readonly stagingDirectory: string,
  ) {}

  static async create(plan: SnapshotWriterPlan): Promise<MarkdownExportWriter> {
    const prefix = `.${basename(plan.finalDirectory)}.miku-confluence-staging-`;
    const stagingDirectory = await mkdtemp(resolve(dirname(plan.finalDirectory), prefix));
    return new MarkdownExportWriter(plan, stagingDirectory);
  }

  async writeTree(tree: string): Promise<void> {
    await writeFile(resolve(this.stagingDirectory, "tree.json"), tree, "utf8");
  }

  async writeIndex(markdown: string): Promise<void> {
    await writeFile(resolve(this.stagingDirectory, "index.md"), markdown, "utf8");
  }

  async copyAttachment(pageId: string, attachment: AttachmentArtifact): Promise<void> {
    const directory = await this.attachmentDirectory(pageId, attachment.attachmentId);
    await copyFile(attachment.sourcePath, resolve(directory, attachment.contentPath));
    await writeFile(resolve(directory, "attachment.metadata.json"), `${stringifyJson({
      schemaVersion: "miku-confluence.markdown-attachment/v1",
      attachmentId: attachment.attachmentId,
      originalFileName: attachment.originalFileName,
      contentPath: attachment.contentPath,
    })}\n`, "utf8");
  }

  async writePage(page: SnapshotPage, markdown: string, attributeSidecar: PageAttributeSidecar, diagnostics: readonly Diagnostic[]): Promise<void> {
    const directory = await this.pageDirectory(page.pageId);
    await writeFile(resolve(directory, "page.attributes.json"), attributeSidecar.content, "utf8");
    await writeFile(resolve(directory, "page.md"), markdown, "utf8");
    const metadata: Record<string, unknown> = {
      schemaVersion: "miku-confluence.markdown-page/v1",
      pageId: page.pageId,
      title: page.title,
      source: { page: page.sourcePagePath, storage: page.sourceStoragePath, storageSha256: sha256(page.storage) },
      attributes: { path: "page.attributes.json", sha256: attributeSidecar.sha256 },
    };
    if (page.spaceId !== undefined) metadata.spaceId = page.spaceId;
    if (page.version !== undefined) metadata.version = page.version;
    await writeFile(resolve(directory, "page.metadata.json"), `${stringifyJson(metadata)}\n`, "utf8");
    await writeFile(resolve(directory, "diagnostics.json"), `${stringifyJson({
      schemaVersion: "miku-confluence.markdown-page-diagnostics/v1",
      pageId: page.pageId,
      items: diagnostics,
    })}\n`, "utf8");
  }

  async writeManifest(manifest: unknown): Promise<void> {
    await writeFile(resolve(this.stagingDirectory, "markdown-export.json"), `${stringifyJson(manifest)}\n`, "utf8");
  }

  async finalize(): Promise<void> {
    if (await safeLstat(this.plan.finalDirectory) !== undefined) throw new Error("final output exists");
    await rename(this.stagingDirectory, this.plan.finalDirectory);
  }

  async abort(): Promise<void> {
    await rm(this.stagingDirectory, { recursive: true, force: true });
  }

  private async pageDirectory(pageId: string): Promise<string> {
    const directory = resolve(this.stagingDirectory, "pages", pageId);
    await mkdir(directory, { recursive: true });
    return directory;
  }

  private async attachmentDirectory(pageId: string, attachmentId: string): Promise<string> {
    const directory = resolve(await this.pageDirectory(pageId), "attachments", attachmentId);
    await mkdir(directory, { recursive: true });
    return directory;
  }
}

function malformedAttachmentResult(pageId: string) {
  return { artifacts: [], byName: new Map<string, AttachmentArtifact | undefined>(), diagnostics: [malformedAttachmentDiagnostic(pageId)] };
}

function malformedAttachmentDiagnostic(pageId: string): Diagnostic {
  return {
    severity: "warning",
    code: "INVALID_ATTACHMENT_ARTIFACT",
    message: "A source attachment artifact could not be copied into the Markdown export.",
    operation: operationName,
    pageId,
  };
}

function invalidSnapshot(): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return {
    ok: false,
    diagnostic: {
      severity: "error",
      code: "INVALID_SNAPSHOT",
      message: "The input directory is not a complete, safe miku-confluence export snapshot.",
      operation: operationName,
    },
  };
}

function diagnosticSummary(items: readonly Diagnostic[]): { readonly error: number; readonly info: number; readonly warning: number } {
  return {
    info: items.filter((item) => item.severity === "info").length,
    warning: items.filter((item) => item.severity === "warning").length,
    error: items.filter((item) => item.severity === "error").length,
  };
}

function markdownIndex(source: SourceSnapshot): string {
  const pagesById = new Map(source.pages.map((page) => [page.pageId, page] as const));
  const root = pagesById.get(source.rootPageId);
  if (root === undefined) throw new Error("The Markdown export root page is missing.");
  const childrenByParent = new Map<string, string[]>();
  for (const node of source.treeNodes) {
    const parent = node.traversalParentPageId;
    if (parent === undefined || parent === node.pageId || !pagesById.has(parent)) continue;
    const children = childrenByParent.get(parent) ?? [];
    children.push(node.pageId);
    childrenByParent.set(parent, children);
  }

  const lines = [
    "# Confluence export: " + escapeHeading(root.title),
    "",
    "Generated navigation. Page contents are stored below pages/<pageId>/page.md.",
    "",
  ];
  const visited = new Set<string>();
  const appendPage = (pageId: string, depth: number): void => {
    if (visited.has(pageId)) return;
    const page = pagesById.get(pageId);
    if (page === undefined) return;
    visited.add(pageId);
    lines.push("  ".repeat(depth) + "- [" + escapeHeading(page.title) + "](pages/" + page.pageId + "/page.md)");
    for (const childId of childrenByParent.get(pageId) ?? []) appendPage(childId, depth + 1);
  };
  appendPage(source.rootPageId, 0);

  const additional = source.treeNodes.filter((node) => !visited.has(node.pageId));
  if (additional.length > 0) {
    lines.push("", "## Additional exported pages", "");
    for (const node of additional) appendPage(node.pageId, 0);
  }
  return lines.join("\n") + "\n";
}

async function safeLstat(path: string) {
  try {
    return await lstat(path);
  } catch {
    return undefined;
  }
}

async function readRegularTextFile(path: string): Promise<string | undefined> {
  if (await readRegularFileStatus(path) === false) return undefined;
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

async function readRegularFileStatus(path: string): Promise<boolean> {
  const fileStat = await safeLstat(path);
  return fileStat !== undefined && fileStat.isFile() && !fileStat.isSymbolicLink();
}

async function readJsonFile(path: string): Promise<unknown | undefined> {
  const text = await readRegularTextFile(path);
  return text === undefined ? undefined : parseJson(text);
}

function parseJson(text: string): unknown | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function storageValue(pageBody: Record<string, unknown>): string | undefined {
  const body = pageBody.body;
  if (!isRecord(body)) return undefined;
  const storage = body.storage;
  return isRecord(storage) && typeof storage.value === "string" ? storage.value : undefined;
}

function pageVersion(pageBody: Record<string, unknown>): number | undefined {
  const version = pageBody.version;
  return isRecord(version) && typeof version.number === "number" && Number.isSafeInteger(version.number) && version.number > 0
    ? version.number
    : undefined;
}

function isPageId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]+$/u.test(value);
}

function isAttachmentId(value: string): boolean {
  return /^(att)?[0-9]+$/u.test(value);
}

function isSafeContentPath(value: unknown): value is string {
  return typeof value === "string" && /^content\.[A-Za-z0-9]{1,16}$/u.test(value);
}

function compareCodePoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function escapeHeading(value: string): string {
  return value.replace(/([\\`*_#{}\[\]<>])/gu, "\\$1").replace(/\n/gu, " ");
}

function createPageAttributeSidecar(
  page: SnapshotPage,
  markdown: string,
  annotations: readonly StorageAnnotation[],
  opaqueBlocks: readonly StorageOpaqueBlock[],
  renderedBlocks: readonly StorageRenderedBlock[],
): PageAttributeSidecar {
  const provisionalBlocks = buildPreservationBaseline(page.pageId, renderedBlocks);
  const extensions: PreservationOpaqueExtension[] = opaqueBlocks.map((opaque) => {
    const block = provisionalBlocks.find((candidate) => candidate.storagePath === opaque.storagePath);
    if (block === undefined) throw new Error("An opaque extension has no top-level preservation block.");
    return {
      blockKey: block.blockKey,
      kind: opaque.kind,
      label: opaque.label,
      storagePath: opaque.storagePath,
      storageFragment: opaque.storageSubtree,
      storageFragmentSha256: sha256(opaque.storageSubtree),
    };
  });
  const extensionKeyByPlaceholder = new Map(opaqueBlocks.map((opaque, index) => [opaque.placeholder, extensions[index]?.blockKey]));
  const replaceExtensionPlaceholders = (value: string): string => [...extensionKeyByPlaceholder.entries()].reduce((output, [placeholder, blockKey]) => blockKey === undefined ? output : output.replaceAll(placeholder, blockKey), value);
  const finalMarkdown = replaceExtensionPlaceholders(markdown);
  const blocks = buildPreservationBaseline(page.pageId, renderedBlocks.map((block) => ({ ...block, markdown: replaceExtensionPlaceholders(block.markdown) })));
  const linkedAnnotations = linkAnnotationsToBlocks(annotations, blocks);
  const inlineRanges = buildPreservationInlineRanges(page.storage, linkedAnnotations, blocks);
  const content = `${stringifyJson({
    schemaVersion: pageAttributesSchemaVersion,
    pageId: page.pageId,
    source: {
      storageSha256: sha256(page.storage),
      ...(page.version === undefined ? {} : { version: page.version }),
      markdownBodySha256: sha256(finalMarkdown),
      mappingProfile: "miku-confluence.markdown-block-map/v1",
    },
    blocks,
    extensions,
    inlineRanges,
    annotations: linkedAnnotations,
  })}\n`;
  return {
    content,
    sha256: sha256(content),
    markdown: finalMarkdown,
    attributeCount: extensions.length + linkedAnnotations.reduce((count, annotation) => count + Object.keys(annotation.opaqueIdentifiers ?? {}).length + Object.keys(annotation.presentation ?? {}).length, 0),
  };
}

function pageMarkdown(page: SnapshotPage, body: string, attributeSidecar: PageAttributeSidecar): string {
  const source = [
    "---",
    "mikuConfluence:",
    "  schemaVersion: 1",
    "  source:",
    `    pageId: ${JSON.stringify(page.pageId)}`,
    ...(page.spaceId === undefined ? [] : [`    spaceId: ${JSON.stringify(page.spaceId)}`]),
    ...(page.version === undefined ? [] : [`    version: ${page.version}`]),
    `    storageSha256: ${JSON.stringify(sha256(page.storage))}`,
    "  attributes:",
    "    path: \"page.attributes.json\"",
    `    sha256: ${JSON.stringify(attributeSidecar.sha256)}`,
    "---",
  ];
  return `${source.join("\n")}\n\n# ${escapeHeading(page.title)}\n\n${body}`;
}
