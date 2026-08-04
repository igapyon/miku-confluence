import { createConfluenceAccessContext } from "./adapters/confluence-v2/access-context.js";
import { createAttachmentDownloader } from "./adapters/confluence-v2/attachment-download.js";
import { executeApiOperation } from "./adapters/confluence-v2/execute-operation.js";
import type { FetchLike } from "./adapters/confluence-v2/http-client.js";
import { nextPageUrl } from "./adapters/confluence-v2/pagination.js";
import { prepareRelativeApiRequest } from "./adapters/confluence-v2/request-builder.js";
import { filesystemSnapshotStorage } from "./adapters/filesystem/snapshot-writer.js";
import { exportSnapshotAsMarkdown } from "./adapters/filesystem/markdown-export.js";
import { prepareMarkdownUpdateFromSnapshot } from "./adapters/filesystem/markdown-update-prepare.js";
import { confluenceV2OpenApiSource } from "./generated/confluence-v2-operations.js";
import { operationNotImplementedDiagnostic } from "./core/diagnostics.js";
import { allowsPermission } from "./core/permissions.js";
import { describeCatalogEntry, findApiOperationDefinition, listCatalogEntries } from "./core/operation-catalog.js";
import { parseExportSubtreeInput, runExportSubtree } from "./core/workflows/export-subtree.js";
import { exportMarkdownDryRun, exportMarkdownFailure, parseExportMarkdownInput } from "./core/workflows/export-markdown.js";
import { parsePrepareMarkdownUpdateInput, prepareMarkdownUpdateDryRun, prepareMarkdownUpdateFailure } from "./core/workflows/prepare-markdown-update.js";
import type { ConfluenceEnvironment } from "./adapters/confluence-v2/access-context.js";
import type { ApiExecutionEnvelope, CatalogEntry, OperationFailureEnvelope, Permission, WorkflowExecutionEnvelope } from "./core/types.js";

export function listOperations(): { readonly operations: readonly CatalogEntry[]; readonly schemaVersion: 1 } {
  return { schemaVersion: 1, operations: listCatalogEntries() };
}

export function describeOperation(name: string): CatalogEntry | undefined {
  return describeCatalogEntry(name);
}

export function operationNotImplemented(name: string, entry: CatalogEntry): OperationFailureEnvelope {
  return {
    schemaVersion: 1,
    operation: name,
    kind: entry.kind,
    success: false,
    diagnostics: [operationNotImplementedDiagnostic(name)],
  };
}

export interface RunApiOperationOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly dryRun: boolean;
  readonly environment: ConfluenceEnvironment;
  readonly fetch: FetchLike;
  readonly input: unknown;
  readonly operationName: string;
  readonly requestTimeoutMs?: number;
}

export type ApiOperationRunResult = ApiExecutionEnvelope & {
  readonly dryRun?: true;
  readonly request?: {
    readonly method: string;
    readonly pathTemplate: string;
    readonly queryParameterNames: readonly string[];
    readonly relativePath: string;
  };
};

export async function runApiOperation(options: RunApiOperationOptions): Promise<ApiOperationRunResult> {
  const definition = findApiOperationDefinition(options.operationName);
  if (definition === undefined) {
    throw new Error(`Unknown API operation: ${options.operationName}`);
  }
  const { metadata, policy } = definition;
  if (policy.coverage !== "implemented") {
    return apiFailure(metadata, [operationNotImplementedDiagnostic(metadata.operationName)]);
  }
  if (!options.callPermissions.has(policy.requiredPermission)) {
    return apiFailure(metadata, [{
      severity: "error",
      code: "PERMISSION_REQUIRED",
      message: "The call-level permission set does not allow this operation.",
      operation: metadata.operationName,
    }]);
  }
  if (options.dryRun) {
    const prepared = prepareRelativeApiRequest(metadata, options.input);
    if (prepared.ok === false) return apiFailure(metadata, prepared.diagnostics);
    return {
      schemaVersion: 1,
      operation: metadata.operationName,
      kind: "api",
      success: true,
      api: apiMetadata(metadata),
      dryRun: true,
      request: {
        method: prepared.value.method,
        pathTemplate: metadata.pathTemplate,
        relativePath: prepared.value.relativePath,
        queryParameterNames: prepared.value.queryParameterNames,
      },
      diagnostics: [],
    };
  }

  const context = createConfluenceAccessContext(options.environment);
  if (context.ok === false) return apiFailure(metadata, [context.diagnostic]);
  if (!allowsPermission(context.value.allowedPermissions, options.callPermissions, policy.requiredPermission)) {
    return apiFailure(metadata, [{
      severity: "error",
      code: "PERMISSION_REQUIRED",
      message: "The configured local permission set does not allow this operation.",
      operation: metadata.operationName,
    }]);
  }
  return executeApiOperation(
    context.value,
    metadata,
    policy,
    options.input,
    options.requestTimeoutMs === undefined ? { fetch: options.fetch } : { fetch: options.fetch, requestTimeoutMs: options.requestTimeoutMs },
  );
}

export interface RunExportSubtreeOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly dryRun: boolean;
  readonly environment: ConfluenceEnvironment;
  readonly fetch: FetchLike;
  readonly input: unknown;
}

export async function runExportSubtreeWorkflow(options: RunExportSubtreeOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parseExportSubtreeInput(options.input);
  if (parsed.ok === false) return workflowFailure([parsed.diagnostic]);
  if (options.dryRun) {
    return runExportSubtree(options.input, { apiBaseUrl: new URL("https://miku-confluence.invalid/wiki/api/v2"), openApiSource: confluenceV2OpenApiSource }, true);
  }
  const context = createConfluenceAccessContext(options.environment);
  if (context.ok === false) return workflowFailure([context.diagnostic]);
  if (!allowsPermission(context.value.allowedPermissions, options.callPermissions, "READ")) {
    return workflowFailure([{
      severity: "error",
      code: "PERMISSION_REQUIRED",
      message: "The configured local permission set does not allow this operation.",
      operation: "page.export-subtree",
    }]);
  }
  return runExportSubtree(options.input, {
    apiBaseUrl: context.value.apiBaseUrl,
    attachmentDownloader: createAttachmentDownloader(context.value, { fetch: options.fetch }),
    nextPageUrl,
    openApiSource: confluenceV2OpenApiSource,
    snapshotStorage: filesystemSnapshotStorage,
    apiCaller: {
      async call(operationName, input, requestTimeoutMs) {
        const definition = findApiOperationDefinition(operationName);
        if (definition === undefined) throw new Error(`Unknown API operation: ${operationName}`);
        const prepared = prepareRelativeApiRequest(definition.metadata, input);
        if (prepared.ok === false) throw new Error(`Invalid internal API operation input: ${operationName}`);
        return {
          requestUrl: new URL(prepared.value.relativePath, context.value.apiBaseUrl.origin),
          envelope: await runApiOperation({
            operationName,
            input,
            dryRun: false,
            callPermissions: options.callPermissions,
            environment: options.environment,
            fetch: options.fetch,
            requestTimeoutMs,
          }),
        };
      },
    },
  }, false);
}

export interface RunExportMarkdownOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly dryRun: boolean;
  readonly input: unknown;
}

export async function runExportMarkdownWorkflow(options: RunExportMarkdownOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parseExportMarkdownInput(options.input);
  if (parsed.ok === false) return exportMarkdownFailure([parsed.diagnostic]);
  if (!options.callPermissions.has("READ")) {
    return exportMarkdownFailure([{
      severity: "error",
      code: "PERMISSION_REQUIRED",
      message: "The call-level permission set does not allow this operation.",
      operation: "snapshot.export-markdown",
    }]);
  }
  if (options.dryRun) return exportMarkdownDryRun(parsed.value);
  return exportSnapshotAsMarkdown(parsed.value);
}

export interface RunPrepareMarkdownUpdateOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly dryRun: boolean;
  readonly input: unknown;
}

export async function runPrepareMarkdownUpdateWorkflow(options: RunPrepareMarkdownUpdateOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parsePrepareMarkdownUpdateInput(options.input);
  if (parsed.ok === false) return prepareMarkdownUpdateFailure([parsed.diagnostic]);
  if (!options.callPermissions.has("READ")) {
    return prepareMarkdownUpdateFailure([{
      severity: "error",
      code: "PERMISSION_REQUIRED",
      message: "The call-level permission set does not allow this operation.",
      operation: "page.prepare-markdown-update",
    }]);
  }
  if (options.dryRun) return prepareMarkdownUpdateDryRun(parsed.value);
  return prepareMarkdownUpdateFromSnapshot(parsed.value);
}

function apiFailure(
  metadata: { readonly method: string; readonly operationId: string; readonly operationName: string; readonly pathTemplate: string },
  diagnostics: ApiExecutionEnvelope["diagnostics"],
): ApiOperationRunResult {
  return {
    schemaVersion: 1,
    operation: metadata.operationName,
    kind: "api",
    success: false,
    api: apiMetadata(metadata),
    diagnostics,
  };
}

function apiMetadata(metadata: { readonly method: string; readonly operationId: string; readonly pathTemplate: string }): ApiExecutionEnvelope["api"] {
  return {
    version: "v2",
    operationId: metadata.operationId,
    method: metadata.method,
    pathTemplate: metadata.pathTemplate,
  };
}

function workflowFailure(diagnostics: WorkflowExecutionEnvelope["diagnostics"]): WorkflowExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation: "page.export-subtree",
    kind: "workflow",
    success: false,
    diagnostics,
  };
}
