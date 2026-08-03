import type {
  ApiExecutionEnvelope,
  ApiResponseEnvelope,
  Diagnostic,
  ExportSubtreeResult,
  OpenApiSource,
  SnapshotCounts,
  WorkflowExecutionEnvelope,
} from "../types.js";

const operationName = "page.export-subtree" as const;

export interface ExportSubtreeInput {
  readonly includeAttachments: boolean;
  readonly limits: ExportLimits;
  readonly maxDepth: number;
  readonly outputDirectory: string;
  readonly rootPageId: string;
}

export interface ExportLimits {
  readonly downloadTimeoutMs: number;
  readonly maxApiRequests: number;
  readonly maxAttachmentBytes: number;
  readonly maxAttachments: number;
  readonly maxCollectionPages: number;
  readonly maxPages: number;
  readonly maxTotalAttachmentBytes: number;
  readonly requestTimeoutMs: number;
}

export interface WorkflowApiCall {
  readonly envelope: ApiExecutionEnvelope;
  readonly requestUrl: URL;
}

export interface WorkflowApiCaller {
  call(operation: string, input: unknown, requestTimeoutMs: number): Promise<WorkflowApiCall>;
}

export interface SnapshotWriterPort {
  abort(): Promise<void>;
  finalize(): Promise<void>;
  writeExportManifest(manifest: unknown): Promise<void>;
  writePage(pageId: string, pageBody: unknown, storageValue: string, diagnostics: readonly Diagnostic[]): Promise<void>;
  writePageDiagnostics(pageId: string, diagnostics: readonly Diagnostic[]): Promise<void>;
  writeAttachmentMetadata(pageId: string, attachmentId: string, attachmentBody: unknown): Promise<void>;
  writeAttachmentContent(
    pageId: string,
    attachmentId: string,
    content: AsyncIterable<Uint8Array>,
    options: AttachmentContentWriteOptions,
  ): Promise<AttachmentContentWriteResult>;
  writeTree(tree: unknown): Promise<void>;
}

export interface AttachmentContentWriteOptions {
  readonly maxBytes: number;
  readonly mediaType: string;
  readonly originalFileName: string;
}

export type AttachmentContentWriteResult =
  | { readonly ok: true; readonly value: { readonly bytes: number; readonly contentPath: string; readonly sha256: string } }
  | { readonly ok: false; readonly code: "FILESYSTEM_ERROR" | "LIMIT_EXCEEDED" | "NETWORK_ERROR" | "TIMEOUT" };

export interface AttachmentDownloaderPort {
  download(downloadLink: string, timeoutMs: number): Promise<AttachmentDownloadResult>;
}

export type AttachmentDownloadResult =
  | { readonly ok: true; readonly body: AsyncIterable<Uint8Array> }
  | { readonly ok: false; readonly diagnostic: Diagnostic };

export interface SnapshotOutputPlanPort {
  readonly outputDirectory: string;
}

export type SnapshotOutputPlanResult =
  | { readonly ok: true; readonly value: SnapshotOutputPlanPort }
  | { readonly ok: false; readonly diagnostic: Diagnostic };

export interface SnapshotStoragePort {
  create(plan: SnapshotOutputPlanPort): Promise<SnapshotWriterPort>;
  planOutput(outputDirectory: string): Promise<SnapshotOutputPlanResult>;
}

export type NextPageUrlPort = (
  page: { readonly currentUrl: URL; readonly response: ApiResponseEnvelope },
  options: { readonly apiBaseUrl: URL; readonly collectionPath: string },
) => { readonly ok: true; readonly value: URL | undefined } | { readonly ok: false; readonly diagnostic: Diagnostic };

export interface ExportSubtreeDependencies {
  readonly apiBaseUrl: URL;
  readonly attachmentDownloader?: AttachmentDownloaderPort;
  readonly apiCaller?: WorkflowApiCaller;
  readonly now?: () => Date;
  readonly nextPageUrl?: NextPageUrlPort;
  readonly openApiSource: OpenApiSource;
  readonly snapshotStorage?: SnapshotStoragePort;
}

interface TreeNode {
  artifactStatus: "failed" | "written";
  childPosition: number | null;
  children: string[];
  depth: number;
  diagnostics: Diagnostic[];
  pageId: string;
  sourceParentPageId: string | null;
  traversalIndex: number;
  traversalParentPageId: string | null;
}

type MutableSnapshotCounts = { -readonly [Key in keyof SnapshotCounts]: number };

export function parseExportSubtreeInput(value: unknown): { readonly ok: true; readonly value: ExportSubtreeInput } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value)) return invalidInput("$", "must be a JSON object");
  const allowed = new Set(["rootPageId", "outputDirectory", "maxDepth", "includeAttachments", "limits"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return invalidInput(`$.${key}`, "is not allowed for this operation");
  }
  const rootPageId = value.rootPageId;
  if (typeof rootPageId !== "string" || !/^[0-9]+$/u.test(rootPageId)) return invalidInput("$.rootPageId", "must be a decimal page ID string");
  const outputDirectory = value.outputDirectory;
  if (typeof outputDirectory !== "string" || outputDirectory.length === 0 || outputDirectory.includes("\0")) {
    return invalidInput("$.outputDirectory", "must be a non-empty path without NUL");
  }
  const maxDepth = value.maxDepth === undefined ? 100 : value.maxDepth;
  if (!integerInRange(maxDepth, 0, 1000)) return invalidInput("$.maxDepth", "must be an integer between 0 and 1000");
  const includeAttachments = value.includeAttachments === undefined ? false : value.includeAttachments;
  if (typeof includeAttachments !== "boolean") return invalidInput("$.includeAttachments", "must be a boolean");
  const limits = parseLimits(value.limits);
  if (limits.ok === false) return limits;
  return { ok: true, value: { rootPageId, outputDirectory, maxDepth, includeAttachments, limits: limits.value } };
}

export async function runExportSubtree(inputValue: unknown, dependencies: ExportSubtreeDependencies, dryRun: boolean): Promise<WorkflowExecutionEnvelope> {
  const parsed = parseExportSubtreeInput(inputValue);
  if (parsed.ok === false) return failure([parsed.diagnostic]);
  const input = parsed.value;
  if (dryRun) {
    return {
      schemaVersion: 1,
      operation: operationName,
      kind: "workflow",
      success: true,
      dryRun: true,
      plan: {
        outputDirectory: input.outputDirectory,
        rootPageId: input.rootPageId,
        maxDepth: input.maxDepth,
        includeAttachments: input.includeAttachments,
        artifacts: input.includeAttachments
          ? ["export.json", "tree.json", "pages/<pageId>/page.api-v2.json", "pages/<pageId>/body.storage.xml", "pages/<pageId>/diagnostics.json", "pages/<pageId>/attachments/<attachmentId>/attachment.api-v2.json", "pages/<pageId>/attachments/<attachmentId>/content.json", "pages/<pageId>/attachments/<attachmentId>/content.<ext>"]
          : ["export.json", "tree.json", "pages/<pageId>/page.api-v2.json", "pages/<pageId>/body.storage.xml", "pages/<pageId>/diagnostics.json"],
      },
      diagnostics: [],
    };
  }
  if (
    dependencies.apiCaller === undefined
    || dependencies.nextPageUrl === undefined
    || dependencies.snapshotStorage === undefined
    || (input.includeAttachments && dependencies.attachmentDownloader === undefined)
  ) {
    return failure([{ severity: "error", code: "UNEXPECTED_ERROR", message: "The workflow execution ports are unavailable.", operation: operationName }]);
  }

  const outputPlan = await dependencies.snapshotStorage.planOutput(input.outputDirectory);
  if (outputPlan.ok === false) return failure([outputPlan.diagnostic]);

  let writer: SnapshotWriterPort | undefined;
  try {
    writer = await dependencies.snapshotStorage.create(outputPlan.value);
    return await exportIntoStaging(input, dependencies, writer);
  } catch {
    if (writer !== undefined) await writer.abort();
    return failure([{ severity: "error", code: "FILESYSTEM_ERROR", message: "The snapshot could not be written safely.", operation: operationName }]);
  }
}

async function exportIntoStaging(input: ExportSubtreeInput, dependencies: ExportSubtreeDependencies, writer: SnapshotWriterPort): Promise<WorkflowExecutionEnvelope> {
  const diagnostics: Diagnostic[] = [];
  const counts: MutableSnapshotCounts = {
    pagesDiscovered: 1,
    pagesWritten: 0,
    pagesFailed: 0,
    nonPageChildrenObserved: 0,
    attachmentsDiscovered: 0,
    attachmentsWritten: 0,
    attachmentsFailed: 0,
    attachmentBytesWritten: 0,
    apiRequests: 0,
  };
  const nodes: TreeNode[] = [{
    pageId: input.rootPageId,
    sourceParentPageId: null,
    traversalParentPageId: null,
    depth: 0,
    childPosition: null,
    traversalIndex: 0,
    artifactStatus: "failed",
    children: [],
    diagnostics: [],
  }];

  const callApi = async (operation: string, apiInput: unknown): Promise<WorkflowApiCall | undefined> => {
    if (counts.apiRequests >= input.limits.maxApiRequests) {
      addDiagnostic(diagnostics, undefined, {
        severity: "error",
        code: "LIMIT_EXCEEDED",
        message: "The API request limit was reached before export completed.",
        operation: operationName,
      });
      return undefined;
    }
    counts.apiRequests += 1;
    return dependencies.apiCaller!.call(operation, apiInput, input.limits.requestTimeoutMs);
  };

  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (node === undefined) continue;
    const page = await callApi("api.v2.getPageById", { path: { id: node.pageId }, query: { "body-format": "storage" } });
    if (page === undefined) break;
    const pageBody = successfulBody(page.envelope);
    if (pageBody === undefined) {
      addEnvelopeDiagnostics(diagnostics, node, page.envelope);
      continue;
    }
    const normalizedPage = normalizePageBody(pageBody, node.pageId);
    if (normalizedPage.ok === false) {
      addDiagnostic(diagnostics, node, normalizedPage.diagnostic);
      continue;
    }
    node.sourceParentPageId = normalizedPage.value.parentPageId;
    node.artifactStatus = "written";
    counts.pagesWritten += 1;
    await writer.writePage(node.pageId, pageBody, normalizedPage.value.storageValue, node.diagnostics);

    if (node.depth >= input.maxDepth) continue;
    const discovered = await discoverChildren(node, input, dependencies.apiBaseUrl, dependencies.nextPageUrl!, callApi, diagnostics);
    counts.nonPageChildrenObserved += discovered.nonPageChildrenObserved;
    for (const candidate of discovered.children) {
      if (nodes.length >= input.limits.maxPages) {
        addDiagnostic(diagnostics, node, {
          severity: "error",
          code: "LIMIT_EXCEEDED",
          message: "The page limit was reached before traversal completed.",
          operation: operationName,
          pageId: node.pageId,
        });
        break;
      }
      if (nodes.some((existing) => existing.pageId === candidate.pageId)) {
        addDiagnostic(diagnostics, node, {
          severity: "error",
          code: isAncestor(nodes, node.pageId, candidate.pageId) ? "PAGE_CYCLE" : "DUPLICATE_PAGE_ID",
          message: isAncestor(nodes, node.pageId, candidate.pageId)
            ? "A page child would create a cycle in the exported subtree."
            : "A page child was discovered more than once in the exported subtree.",
          operation: operationName,
          pageId: node.pageId,
        });
        continue;
      }
      node.children.push(candidate.pageId);
      nodes.push({
        pageId: candidate.pageId,
        sourceParentPageId: null,
        traversalParentPageId: node.pageId,
        depth: node.depth + 1,
        childPosition: candidate.childPosition,
        traversalIndex: nodes.length,
        artifactStatus: "failed",
        children: [],
        diagnostics: [],
      });
      counts.pagesDiscovered += 1;
    }
    if (discovered.stopTraversal) break;
  }

  if (input.includeAttachments) {
    const seenAttachmentIds = new Set<string>();
    for (const node of nodes) {
      if (node.artifactStatus !== "written") continue;
      const attachments = await exportPageAttachments(node, input, dependencies, callApi, diagnostics, counts, seenAttachmentIds, writer);
      if (attachments.stopExport) break;
    }
  }

  for (const node of nodes) {
    if (node.artifactStatus === "failed") counts.pagesFailed += 1;
    await writer.writePageDiagnostics(node.pageId, node.diagnostics);
  }
  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
    diagnostics.push({ severity: "error", code: "PARTIAL_SNAPSHOT", message: "The snapshot is incomplete.", operation: operationName });
  }
  const complete = !diagnostics.some((diagnostic) => diagnostic.severity === "error");
  const result: ExportSubtreeResult = {
    outputDirectory: input.outputDirectory,
    rootPageId: input.rootPageId,
    complete,
    counts,
  };
  await writer.writeTree({
    schemaVersion: "miku-confluence.tree/v1",
    rootPageId: input.rootPageId,
    traversal: "breadth-first",
    ordering: "childPosition-null-last-then-pageId",
    nodes: nodes.map((node) => ({
      pageId: node.pageId,
      sourceParentPageId: node.sourceParentPageId,
      traversalParentPageId: node.traversalParentPageId,
      depth: node.depth,
      childPosition: node.childPosition,
      traversalIndex: node.traversalIndex,
      artifactStatus: node.artifactStatus,
      ...(node.artifactStatus === "written" ? { artifactPath: `pages/${node.pageId}` } : {}),
      children: node.children,
    })),
  });
  await writer.writeExportManifest({
    schemaVersion: "miku-confluence.export/v1",
    createdAt: (dependencies.now ?? (() => new Date()))().toISOString(),
    complete,
    api: {
      product: "Confluence Cloud",
      version: "v2",
      openApiVersion: dependencies.openApiSource.infoVersion,
      openApiSha256: dependencies.openApiSource.sha256,
    },
    rootPageId: input.rootPageId,
    scope: { rootIncluded: true, edgeType: "page-to-page", maxDepth: input.maxDepth, includeAttachments: input.includeAttachments },
    limits: input.limits,
    paths: { tree: "tree.json", pages: "pages" },
    counts,
    diagnostics: { summary: summarizeDiagnostics(diagnostics), items: diagnostics },
  });
  await writer.finalize();
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: complete, result, diagnostics };
}

interface AttachmentCandidate {
  readonly attachmentId: string;
  readonly createdAt: string | null;
}

interface AttachmentExportResult {
  readonly stopExport: boolean;
}

async function exportPageAttachments(
  node: TreeNode,
  input: ExportSubtreeInput,
  dependencies: ExportSubtreeDependencies,
  callApi: (operation: string, apiInput: unknown) => Promise<WorkflowApiCall | undefined>,
  diagnostics: Diagnostic[],
  counts: MutableSnapshotCounts,
  seenAttachmentIds: Set<string>,
  writer: SnapshotWriterPort,
): Promise<AttachmentExportResult> {
  const discovered = await discoverAttachments(node, input, dependencies.apiBaseUrl, dependencies.nextPageUrl!, callApi, diagnostics);
  for (const candidate of discovered.attachments) {
    if (seenAttachmentIds.has(candidate.attachmentId)) {
      addDiagnostic(diagnostics, node, {
        severity: "error",
        code: "DUPLICATE_ATTACHMENT_ID",
        message: "An attachment ID was discovered more than once in the requested export.",
        operation: operationName,
        pageId: node.pageId,
        attachmentId: candidate.attachmentId,
      });
      continue;
    }
    seenAttachmentIds.add(candidate.attachmentId);
    if (counts.attachmentsDiscovered >= input.limits.maxAttachments) {
      addDiagnostic(diagnostics, node, {
        severity: "error",
        code: "LIMIT_EXCEEDED",
        message: "The attachment limit was reached before export completed.",
        operation: operationName,
        pageId: node.pageId,
        attachmentId: candidate.attachmentId,
      });
      return { stopExport: true };
    }
    counts.attachmentsDiscovered += 1;
    const metadata = await callApi("api.v2.getAttachmentById", { path: { id: candidate.attachmentId } });
    if (metadata === undefined) {
      counts.attachmentsFailed += 1;
      return { stopExport: true };
    }
    const metadataBody = successfulBody(metadata.envelope);
    if (metadataBody === undefined) {
      counts.attachmentsFailed += 1;
      addAttachmentEnvelopeDiagnostics(diagnostics, node, candidate.attachmentId, metadata.envelope);
      continue;
    }
    const normalized = normalizeAttachmentBody(metadataBody, candidate.attachmentId);
    if (normalized.ok === false) {
      counts.attachmentsFailed += 1;
      addDiagnostic(diagnostics, node, normalized.diagnostic);
      continue;
    }
    await writer.writeAttachmentMetadata(node.pageId, candidate.attachmentId, redactAttachmentDownloadLinks(metadataBody));
    const downloaded = await dependencies.attachmentDownloader!.download(normalized.value.downloadLink, input.limits.downloadTimeoutMs);
    if (downloaded.ok === false) {
      counts.attachmentsFailed += 1;
      addDiagnostic(diagnostics, node, withAttachmentContext(downloaded.diagnostic, node.pageId, candidate.attachmentId));
      continue;
    }
    const remainingTotalBytes = input.limits.maxTotalAttachmentBytes - counts.attachmentBytesWritten;
    if (remainingTotalBytes < 1) {
      counts.attachmentsFailed += 1;
      addDiagnostic(diagnostics, node, attachmentLimitDiagnostic(node.pageId, candidate.attachmentId));
      continue;
    }
    const content = await writer.writeAttachmentContent(node.pageId, candidate.attachmentId, downloaded.body, {
      originalFileName: normalized.value.originalFileName,
      mediaType: normalized.value.mediaType,
      maxBytes: Math.min(input.limits.maxAttachmentBytes, remainingTotalBytes),
    });
    if (content.ok === false) {
      counts.attachmentsFailed += 1;
      addDiagnostic(diagnostics, node, attachmentContentFailure(content.code, node.pageId, candidate.attachmentId));
      continue;
    }
    counts.attachmentsWritten += 1;
    counts.attachmentBytesWritten += content.value.bytes;
  }
  return { stopExport: discovered.stopTraversal };
}

interface DiscoveredAttachments {
  readonly attachments: readonly AttachmentCandidate[];
  readonly stopTraversal: boolean;
}

async function discoverAttachments(
  node: TreeNode,
  input: ExportSubtreeInput,
  apiBaseUrl: URL,
  getNextPageUrl: NextPageUrlPort,
  callApi: (operation: string, apiInput: unknown) => Promise<WorkflowApiCall | undefined>,
  diagnostics: Diagnostic[],
): Promise<DiscoveredAttachments> {
  const candidates: AttachmentCandidate[] = [];
  let cursor: string | undefined;
  let collectionPages = 0;
  const seenUrls = new Set<string>();
  const seenCursors = new Set<string>();

  while (true) {
    const current = await callApi("api.v2.getPageAttachments", {
      path: { id: node.pageId },
      query: { status: ["current"], sort: "created-date", limit: 250, ...(cursor === undefined ? {} : { cursor }) },
    });
    if (current === undefined) return finishedAttachments(candidates, true);
    const body = successfulBody(current.envelope);
    if (body === undefined) {
      addEnvelopeDiagnostics(diagnostics, node, current.envelope);
      return finishedAttachments(candidates, false);
    }
    const items = collectionItems(body);
    if (items === undefined) {
      addDiagnostic(diagnostics, node, invalidApiResponse("The attachment response must contain a results array.", node.pageId));
      return finishedAttachments(candidates, false);
    }
    collectionPages += 1;
    for (const item of items) {
      const attachment = normalizeAttachmentListItem(item);
      if (attachment === undefined) {
        addDiagnostic(diagnostics, node, invalidApiResponse("An attachment list entry did not contain a valid attachment ID.", node.pageId));
        continue;
      }
      candidates.push(attachment);
    }
    const next = getNextPageUrl({ currentUrl: current.requestUrl, response: current.envelope.response! }, {
      apiBaseUrl,
      collectionPath: current.requestUrl.pathname,
    });
    if (next.ok === false) {
      addDiagnostic(diagnostics, node, withPageId(next.diagnostic, node.pageId));
      return finishedAttachments(candidates, false);
    }
    if (next.value === undefined) break;
    if (collectionPages >= input.limits.maxCollectionPages) {
      addDiagnostic(diagnostics, node, {
        severity: "error",
        code: "LIMIT_EXCEEDED",
        message: "The collection page limit was reached before pagination completed.",
        operation: operationName,
        pageId: node.pageId,
      });
      return finishedAttachments(candidates, false);
    }
    const nextCursor = next.value.searchParams.get("cursor");
    if (nextCursor === null || nextCursor.length === 0 || seenUrls.has(next.value.toString()) || seenCursors.has(nextCursor)) {
      addDiagnostic(diagnostics, node, {
        severity: "error",
        code: nextCursor === null || nextCursor.length === 0 ? "INVALID_PAGINATION_LINK" : "PAGINATION_CYCLE",
        message: nextCursor === null || nextCursor.length === 0
          ? "Confluence returned a pagination next link without a cursor."
          : "Confluence pagination repeated a previously seen next link or cursor.",
        operation: operationName,
        pageId: node.pageId,
      });
      return finishedAttachments(candidates, false);
    }
    seenUrls.add(next.value.toString());
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
  return finishedAttachments(candidates, false);
}

function finishedAttachments(candidates: AttachmentCandidate[], stopTraversal: boolean): DiscoveredAttachments {
  return {
    attachments: candidates.sort((left, right) => {
      if (left.createdAt !== null && right.createdAt !== null && left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? -1 : 1;
      if (left.createdAt !== null && right.createdAt === null) return -1;
      if (left.createdAt === null && right.createdAt !== null) return 1;
      return compareAttachmentIds(left.attachmentId, right.attachmentId);
    }),
    stopTraversal,
  };
}

interface DiscoveredChildren {
  readonly children: readonly { readonly childPosition: number | null; readonly pageId: string }[];
  readonly nonPageChildrenObserved: number;
  readonly stopTraversal: boolean;
}

async function discoverChildren(
  node: TreeNode,
  input: ExportSubtreeInput,
  apiBaseUrl: URL,
  getNextPageUrl: NextPageUrlPort,
  callApi: (operation: string, apiInput: unknown) => Promise<WorkflowApiCall | undefined>,
  diagnostics: Diagnostic[],
): Promise<DiscoveredChildren> {
  const candidates: Array<{ childPosition: number | null; pageId: string }> = [];
  let nonPageChildrenObserved = 0;
  let cursor: string | undefined;
  let collectionPages = 0;
  const seenUrls = new Set<string>();
  const seenCursors = new Set<string>();
  let current: WorkflowApiCall | undefined;

  while (true) {
    current = await callApi("api.v2.getPageDirectChildren", {
      path: { id: node.pageId },
      query: { limit: 250, sort: "child-position", ...(cursor === undefined ? {} : { cursor }) },
    });
    if (current === undefined) return finishedChildren(candidates, nonPageChildrenObserved, true);
    const body = successfulBody(current.envelope);
    if (body === undefined) {
      addEnvelopeDiagnostics(diagnostics, node, current.envelope);
      return finishedChildren(candidates, nonPageChildrenObserved, false);
    }
    const items = collectionItems(body);
    if (items === undefined) {
      addDiagnostic(diagnostics, node, invalidApiResponse("The direct-children response must contain a results array.", node.pageId));
      return finishedChildren(candidates, nonPageChildrenObserved, false);
    }
    collectionPages += 1;
    for (const item of items) {
      const child = normalizeChild(item);
      if (child === undefined) {
        addDiagnostic(diagnostics, node, invalidApiResponse("A direct child did not contain a valid type and decimal ID.", node.pageId));
        continue;
      }
      if (child.type !== "page") {
        nonPageChildrenObserved += 1;
        addDiagnostic(diagnostics, node, {
          severity: "warning",
          code: "UNSUPPORTED_CHILD_CONTENT_TYPE",
          message: "A non-page child was excluded from the page-only subtree.",
          operation: operationName,
          pageId: node.pageId,
        });
        continue;
      }
      candidates.push({ pageId: child.pageId, childPosition: child.childPosition });
    }
    const next = getNextPageUrl({ currentUrl: current.requestUrl, response: current.envelope.response! }, {
      apiBaseUrl,
      collectionPath: current.requestUrl.pathname,
    });
    if (next.ok === false) {
      addDiagnostic(diagnostics, node, withPageId(next.diagnostic, node.pageId));
      return finishedChildren(candidates, nonPageChildrenObserved, false);
    }
    if (next.value === undefined) break;
    if (collectionPages >= input.limits.maxCollectionPages) {
      addDiagnostic(diagnostics, node, {
        severity: "error",
        code: "LIMIT_EXCEEDED",
        message: "The collection page limit was reached before pagination completed.",
        operation: operationName,
        pageId: node.pageId,
      });
      return finishedChildren(candidates, nonPageChildrenObserved, false);
    }
    const nextCursor = next.value.searchParams.get("cursor");
    if (nextCursor === null || nextCursor.length === 0 || seenUrls.has(next.value.toString()) || seenCursors.has(nextCursor)) {
      addDiagnostic(diagnostics, node, {
        severity: "error",
        code: nextCursor === null || nextCursor.length === 0 ? "INVALID_PAGINATION_LINK" : "PAGINATION_CYCLE",
        message: nextCursor === null || nextCursor.length === 0
          ? "Confluence returned a pagination next link without a cursor."
          : "Confluence pagination repeated a previously seen next link or cursor.",
        operation: operationName,
        pageId: node.pageId,
      });
      return finishedChildren(candidates, nonPageChildrenObserved, false);
    }
    seenUrls.add(next.value.toString());
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
  return finishedChildren(candidates, nonPageChildrenObserved, false);
}

function finishedChildren(
  candidates: Array<{ childPosition: number | null; pageId: string }>,
  nonPageChildrenObserved: number,
  stopTraversal: boolean,
): DiscoveredChildren {
  return { children: candidates.sort((left, right) => compareChildren(left, right)), nonPageChildrenObserved, stopTraversal };
}

function successfulBody(envelope: ApiExecutionEnvelope): unknown | undefined {
  return envelope.success && envelope.response !== undefined ? envelope.response.body : undefined;
}

function normalizePageBody(body: unknown, expectedId: string): { readonly ok: true; readonly value: { readonly parentPageId: string | null; readonly storageValue: string } } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(body) || decimalId(body.id) !== expectedId || !isRecord(body.body) || !isRecord(body.body.storage) || typeof body.body.storage.value !== "string") {
    return { ok: false, diagnostic: invalidApiResponse("The page response did not contain the requested ID and storage body.", expectedId) };
  }
  const parentId = body.parentId;
  const normalizedParent = parentId === null || parentId === undefined ? null : decimalId(parentId);
  if (parentId !== null && parentId !== undefined && normalizedParent === undefined) {
    return { ok: false, diagnostic: invalidApiResponse("The page response contained an invalid parent ID.", expectedId) };
  }
  return { ok: true, value: { storageValue: body.body.storage.value, parentPageId: normalizedParent ?? null } };
}

function collectionItems(body: unknown): readonly unknown[] | undefined {
  return isRecord(body) && Array.isArray(body.results) ? body.results : undefined;
}

function normalizeChild(value: unknown): { readonly childPosition: number | null; readonly pageId: string; readonly type: string } | undefined {
  if (!isRecord(value) || typeof value.type !== "string") return undefined;
  const pageId = decimalId(value.id);
  if (pageId === undefined) return undefined;
  const position = value.childPosition ?? value.position;
  const childPosition = position === undefined || position === null ? null : safeInteger(position);
  if (childPosition === undefined) return undefined;
  return { type: value.type, pageId, childPosition };
}

function normalizeAttachmentListItem(value: unknown): AttachmentCandidate | undefined {
  if (!isRecord(value)) return undefined;
  const attachmentId = attachmentIdValue(value.id);
  if (attachmentId === undefined) return undefined;
  return { attachmentId, createdAt: typeof value.createdAt === "string" ? value.createdAt : null };
}

function normalizeAttachmentBody(
  value: unknown,
  expectedAttachmentId: string,
): { readonly ok: true; readonly value: { readonly downloadLink: string; readonly mediaType: string; readonly originalFileName: string } } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value) || attachmentIdValue(value.id) !== expectedAttachmentId) {
    return { ok: false, diagnostic: attachmentInvalidResponse("The attachment response did not contain the requested attachment ID.", expectedAttachmentId) };
  }
  const originalFileName = typeof value.title === "string" ? value.title : typeof value.fileName === "string" ? value.fileName : undefined;
  if (originalFileName === undefined) {
    return { ok: false, diagnostic: attachmentInvalidResponse("The attachment response did not contain an original file name.", expectedAttachmentId) };
  }
  const mediaType = typeof value.mediaType === "string" && value.mediaType.length > 0 ? value.mediaType : undefined;
  if (mediaType === undefined) {
    return { ok: false, diagnostic: attachmentInvalidResponse("The attachment response did not contain a media type.", expectedAttachmentId) };
  }
  const links = isRecord(value._links) ? value._links : undefined;
  const downloadLink = typeof value.downloadLink === "string" ? value.downloadLink : typeof links?.download === "string" ? links.download : undefined;
  if (downloadLink === undefined || downloadLink.length === 0) {
    return { ok: false, diagnostic: attachmentInvalidResponse("The attachment response did not contain a download link.", expectedAttachmentId) };
  }
  return { ok: true, value: { originalFileName, mediaType, downloadLink } };
}

function redactAttachmentDownloadLinks(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redactAttachmentDownloadLinks(item));
  if (!isPlainRecord(value)) return value;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    result[key] = ["download", "downloadlink", "downloadurl"].includes(key.toLowerCase())
      ? "[redacted download link]"
      : redactAttachmentDownloadLinks(child);
  }
  return result;
}

function addEnvelopeDiagnostics(all: Diagnostic[], node: TreeNode, envelope: ApiExecutionEnvelope): void {
  const items = envelope.diagnostics.length === 0
    ? [invalidApiResponse("The API call did not return a usable response.", node.pageId)]
    : envelope.diagnostics.map((diagnostic) => withPageId(diagnostic, node.pageId));
  for (const item of items) addDiagnostic(all, node, item);
}

function addAttachmentEnvelopeDiagnostics(all: Diagnostic[], node: TreeNode, attachmentId: string, envelope: ApiExecutionEnvelope): void {
  const items = envelope.diagnostics.length === 0
    ? [attachmentInvalidResponse("The attachment API call did not return a usable response.", attachmentId)]
    : envelope.diagnostics.map((diagnostic) => withAttachmentContext(diagnostic, node.pageId, attachmentId));
  for (const item of items) addDiagnostic(all, node, item);
}

function addDiagnostic(all: Diagnostic[], node: TreeNode | undefined, diagnostic: Diagnostic): void {
  all.push(diagnostic);
  if (node !== undefined) node.diagnostics.push(diagnostic);
}

function invalidApiResponse(message: string, pageId: string): Diagnostic {
  return { severity: "error", code: "INVALID_API_RESPONSE", message, operation: operationName, pageId };
}

function attachmentInvalidResponse(message: string, attachmentId: string): Diagnostic {
  return { severity: "error", code: "INVALID_API_RESPONSE", message, operation: operationName, attachmentId };
}

function withPageId(diagnostic: Diagnostic, pageId: string): Diagnostic {
  return diagnostic.pageId === undefined ? { ...diagnostic, pageId } : diagnostic;
}

function withAttachmentContext(diagnostic: Diagnostic, pageId: string, attachmentId: string): Diagnostic {
  return {
    ...diagnostic,
    ...(diagnostic.pageId === undefined ? { pageId } : {}),
    ...(diagnostic.attachmentId === undefined ? { attachmentId } : {}),
  };
}

function attachmentLimitDiagnostic(pageId: string, attachmentId: string): Diagnostic {
  return {
    severity: "error",
    code: "LIMIT_EXCEEDED",
    message: "The total attachment byte limit was reached before download completed.",
    operation: operationName,
    pageId,
    attachmentId,
  };
}

function attachmentContentFailure(
  code: "FILESYSTEM_ERROR" | "LIMIT_EXCEEDED" | "NETWORK_ERROR" | "TIMEOUT",
  pageId: string,
  attachmentId: string,
): Diagnostic {
  const message = code === "LIMIT_EXCEEDED"
    ? "The attachment content exceeded a configured byte limit."
    : code === "TIMEOUT"
      ? "The attachment download timed out."
      : code === "NETWORK_ERROR"
        ? "The attachment download could not be completed."
        : "The attachment content could not be saved safely.";
  return { severity: "error", code, message, operation: operationName, pageId, attachmentId, retryable: code === "NETWORK_ERROR" || code === "TIMEOUT" };
}

function isAncestor(nodes: readonly TreeNode[], parentId: string, candidateId: string): boolean {
  let current: string | null = parentId;
  while (current !== null) {
    if (current === candidateId) return true;
    current = nodes.find((node) => node.pageId === current)?.traversalParentPageId ?? null;
  }
  return false;
}

function compareChildren(left: { readonly childPosition: number | null; readonly pageId: string }, right: { readonly childPosition: number | null; readonly pageId: string }): number {
  if (left.childPosition !== null && right.childPosition !== null && left.childPosition !== right.childPosition) return left.childPosition - right.childPosition;
  if (left.childPosition !== null && right.childPosition === null) return -1;
  if (left.childPosition === null && right.childPosition !== null) return 1;
  return compareDecimalIds(left.pageId, right.pageId);
}

function compareDecimalIds(left: string, right: string): number {
  const normalizedLeft = left.replace(/^0+(?=\d)/u, "");
  const normalizedRight = right.replace(/^0+(?=\d)/u, "");
  if (normalizedLeft.length !== normalizedRight.length) return normalizedLeft.length - normalizedRight.length;
  return normalizedLeft < normalizedRight ? -1 : normalizedLeft > normalizedRight ? 1 : 0;
}

function compareAttachmentIds(left: string, right: string): number {
  const numericLeft = left.startsWith("att") ? left.slice(3) : left;
  const numericRight = right.startsWith("att") ? right.slice(3) : right;
  return compareDecimalIds(numericLeft, numericRight) || (left < right ? -1 : left > right ? 1 : 0);
}

function decimalId(value: unknown): string | undefined {
  if (typeof value === "string" && /^[0-9]+$/u.test(value)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (value !== null && typeof value === "object") {
    const text = String(value);
    if (/^[0-9]+$/u.test(text)) return text;
  }
  return undefined;
}

function attachmentIdValue(value: unknown): string | undefined {
  if (typeof value === "string" && /^(att)?[0-9]+$/u.test(value)) return value;
  return undefined;
}

function safeInteger(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && Number.isInteger(value)) return value;
  if (value !== null && typeof value === "object") {
    const text = String(value);
    if (/^-?\d+$/u.test(text)) {
      const parsed = Number(text);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
  }
  return undefined;
}

function parseLimits(value: unknown): { readonly ok: true; readonly value: ExportLimits } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  const defaults: ExportLimits = {
    maxPages: 1000,
    maxAttachments: 5000,
    maxAttachmentBytes: 104857600,
    maxTotalAttachmentBytes: 1073741824,
    maxApiRequests: 10000,
    maxCollectionPages: 1000,
    requestTimeoutMs: 30000,
    downloadTimeoutMs: 120000,
  };
  if (value === undefined) return { ok: true, value: defaults };
  if (!isRecord(value)) return invalidInput("$.limits", "must be an object");
  const ranges: Readonly<Record<keyof ExportLimits, readonly [number, number]>> = {
    maxPages: [1, 10000], maxAttachments: [1, 50000], maxAttachmentBytes: [1, 1073741824], maxTotalAttachmentBytes: [1, 10737418240],
    maxApiRequests: [1, 100000], maxCollectionPages: [1, 10000], requestTimeoutMs: [1, 300000], downloadTimeoutMs: [1, 1800000],
  };
  const result: Record<keyof ExportLimits, number> = { ...defaults };
  for (const key of Object.keys(value)) {
    if (!(key in ranges)) return invalidInput(`$.limits.${key}`, "is not a supported limit");
  }
  for (const key of Object.keys(ranges) as Array<keyof ExportLimits>) {
    const candidate = value[key];
    if (candidate === undefined) continue;
    const [minimum, maximum] = ranges[key];
    if (!integerInRange(candidate, minimum, maximum)) return invalidInput(`$.limits.${key}`, `must be an integer between ${minimum} and ${maximum}`);
    result[key] = candidate;
  }
  return { ok: true, value: result };
}

function summarizeDiagnostics(diagnostics: readonly Diagnostic[]): { readonly error: number; readonly info: number; readonly warning: number } {
  let error = 0;
  let info = 0;
  let warning = 0;
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === "error") error += 1;
    if (diagnostic.severity === "info") info += 1;
    if (diagnostic.severity === "warning") warning += 1;
  }
  return { info, warning, error };
}

function integerInRange(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum && value <= maximum;
}

function invalidInput(path: string, reason: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "INVALID_INPUT", message: `Operation input ${reason}.`, path, operation: operationName } };
}

function failure(diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, diagnostics };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
