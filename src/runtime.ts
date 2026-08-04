export { confluenceV2OpenApiSource, confluenceV2Operations } from "./generated/confluence-v2-operations.js";
export { createConfluenceAccessContext } from "./adapters/confluence-v2/access-context.js";
export { createAttachmentDownloader, AttachmentDownloadStreamFailure } from "./adapters/confluence-v2/attachment-download.js";
export { executeApiOperation } from "./adapters/confluence-v2/execute-operation.js";
export { collectCursorPages, nextPageUrl } from "./adapters/confluence-v2/pagination.js";
export { filesystemSnapshotStorage, planSnapshotOutput, SnapshotWriter } from "./adapters/filesystem/snapshot-writer.js";
export { exportSnapshotAsMarkdown } from "./adapters/filesystem/markdown-export.js";
export { prepareMarkdownUpdateFromSnapshot } from "./adapters/filesystem/markdown-update-prepare.js";
export { describeOperation, listOperations, operationNotImplemented, runExportMarkdownWorkflow, runExportSubtreeWorkflow, runPrepareMarkdownUpdateWorkflow } from "./product.js";
export { runApiOperation } from "./product.js";
export { parseExportSubtreeInput, runExportSubtree } from "./core/workflows/export-subtree.js";
export { convertStorageToMarkdown } from "./core/markdown/storage-to-markdown.js";
export { exportMarkdownDryRun, parseExportMarkdownInput } from "./core/workflows/export-markdown.js";
export { parsePrepareMarkdownUpdateInput, prepareMarkdownUpdateDryRun } from "./core/workflows/prepare-markdown-update.js";
export { canonicalJson, compareNormalized, markdownStorageProfileVersion, normalizedDigest, parseStorageToNormalized, parseWorkingMarkdown, renderMarkdown, renderStorage } from "./core/markdown/markdown-storage-profile.js";
export { allowsPermission, parsePermissionSet } from "./core/permissions.js";
export type {
  ApiOperationMetadata,
  ApiExecutionEnvelope,
  ApiResponseEnvelope,
  CatalogEntry,
  Diagnostic,
  JsonArray,
  JsonObject,
  JsonPrimitive,
  JsonValue,
  OpenApiSource,
  OperationFailureEnvelope,
  OperationPolicy,
  ExportSubtreeResult,
  MarkdownExportCounts,
  MarkdownExportResult,
  MarkdownUpdatePrepareResult,
  SnapshotCounts,
  WorkflowExecutionEnvelope,
} from "./core/types.js";
export type { MarkdownAttachmentReference, StorageToMarkdownOptions, StorageToMarkdownResult } from "./core/markdown/storage-to-markdown.js";
export type { ExportMarkdownInput } from "./core/workflows/export-markdown.js";
export type { PrepareMarkdownUpdateInput } from "./core/workflows/prepare-markdown-update.js";
export type { NormalizedMarkdownDocument, NormalizedBlock, NormalizedInline, ProfileProblem, ProfileParseResult, StructuralComparison } from "./core/markdown/markdown-storage-profile.js";
export type {
  ConfluenceAccessContext,
  ConfluenceEnvironment,
} from "./adapters/confluence-v2/access-context.js";
export type {
  CursorIterationOptions,
  CursorIterationResult,
  CursorPage,
} from "./adapters/confluence-v2/pagination.js";
export type {
  NextPageUrlPort,
  SnapshotOutputPlanPort,
  SnapshotStoragePort,
  SnapshotWriterPort,
  WorkflowApiCall,
  WorkflowApiCaller,
  AttachmentDownloaderPort,
  AttachmentDownloadResult,
  AttachmentContentWriteOptions,
  AttachmentContentWriteResult,
} from "./core/workflows/export-subtree.js";
