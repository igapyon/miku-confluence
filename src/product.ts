import { createConfluenceAccessContext, parseConfiguredPermissions } from "./adapters/confluence-v2/access-context.js";
import { createAttachmentDownloader } from "./adapters/confluence-v2/attachment-download.js";
import { uploadArticleAttachment } from "./adapters/confluence-v2/article-attachment-upload.js";
import { executeApiOperation } from "./adapters/confluence-v2/execute-operation.js";
import type { FetchLike } from "./adapters/confluence-v2/http-client.js";
import { nextPageUrl } from "./adapters/confluence-v2/pagination.js";
import { prepareRelativeApiRequest } from "./adapters/confluence-v2/request-builder.js";
import { filesystemSnapshotStorage } from "./adapters/filesystem/snapshot-writer.js";
import { exportSnapshotAsMarkdown } from "./adapters/filesystem/markdown-export.js";
import { prepareMarkdownUpdateFromSnapshot } from "./adapters/filesystem/markdown-update-prepare.js";
import { inspectMarkdownPreservation } from "./adapters/filesystem/markdown-preservation-inspect.js";
import { applyInspectedMarkdownUpdate, inspectMarkdownUpdateApply, type MarkdownUpdateApiPort } from "./adapters/filesystem/markdown-update-apply.js";
import { applyInspectedMarkdownCreate, inspectMarkdownCreateApply, type MarkdownCreateApiPort } from "./adapters/filesystem/markdown-create-apply.js";
import { prepareMarkdownCreate } from "./adapters/filesystem/markdown-create-prepare.js";
import { prepareArticleConfluenceCreate } from "./adapters/filesystem/article-import-prepare.js";
import { applyInspectedArticleCreate, inspectArticleCreateApply } from "./adapters/filesystem/article-create-apply.js";
import type { ArticleCreateOrchestrationPort } from "./adapters/filesystem/article-create-orchestration.js";
import { applyInspectedSnapshotImport, inspectSnapshotImportApply, type SnapshotImportApiPort } from "./adapters/filesystem/snapshot-import-apply.js";
import { prepareSnapshotImport } from "./adapters/filesystem/snapshot-import-prepare.js";
import { confluenceV2OpenApiSource } from "./generated/confluence-v2-operations.js";
import { operationNotImplementedDiagnostic } from "./core/diagnostics.js";
import { allowsPermission } from "./core/permissions.js";
import { describeCatalogEntry, findApiOperationDefinition, listCatalogEntries } from "./core/operation-catalog.js";
import { parseExportSubtreeInput, runExportSubtree } from "./core/workflows/export-subtree.js";
import { exportMarkdownDryRun, exportMarkdownFailure, parseExportMarkdownInput } from "./core/workflows/export-markdown.js";
import { parsePrepareMarkdownUpdateInput, prepareMarkdownUpdateDryRun, prepareMarkdownUpdateFailure } from "./core/workflows/prepare-markdown-update.js";
import { inspectMarkdownPreservationDryRun, inspectMarkdownPreservationFailure, parseInspectMarkdownPreservationInput } from "./core/workflows/inspect-markdown-preservation.js";
import { applyMarkdownUpdateDryRun, applyMarkdownUpdateFailure, parseApplyMarkdownUpdateInput } from "./core/workflows/apply-markdown-update.js";
import { applyMarkdownCreateDryRun, applyMarkdownCreateFailure, parseApplyMarkdownCreateInput } from "./core/workflows/apply-markdown-create.js";
import { parsePrepareMarkdownCreateInput, prepareMarkdownCreateDryRun, prepareMarkdownCreateFailure } from "./core/workflows/prepare-markdown-create.js";
import { parsePrepareArticleConfluenceCreateInput, prepareArticleConfluenceCreateDryRun, prepareArticleConfluenceCreateFailure } from "./core/workflows/prepare-article-confluence-create.js";
import { applyArticleConfluenceCreateDryRun, applyArticleConfluenceCreateFailure, parseApplyArticleConfluenceCreateInput } from "./core/workflows/apply-article-confluence-create.js";
import { applySnapshotImportDryRun, parseApplySnapshotImportInput, parsePrepareSnapshotImportInput, prepareSnapshotImportDryRun, snapshotImportFailure } from "./core/workflows/snapshot-import.js";
import type { ConfluenceAccessContext, ConfluenceEnvironment } from "./adapters/confluence-v2/access-context.js";
import type { ApiExecutionEnvelope, CatalogEntry, OperationFailureEnvelope, Permission, WorkflowExecutionEnvelope } from "./core/types.js";

export function listOperations(): { readonly operations: readonly CatalogEntry[]; readonly schemaVersion: 1 } {
  return { schemaVersion: 1, operations: listCatalogEntries() };
}

export interface OperationSummary {
  readonly coverage: CatalogEntry["coverage"];
  readonly description: string;
  readonly executable: boolean;
  readonly kind: CatalogEntry["kind"];
  readonly mutationClass: CatalogEntry["mutationClass"];
  readonly name: string;
  readonly requiredPermission: Permission;
  readonly requiresConfirmation: boolean;
  readonly supportsDryRun: boolean;
}

export function listOperationSummaries(): { readonly operations: readonly OperationSummary[]; readonly schemaVersion: 1; readonly view: "summary" } {
  return {
    schemaVersion: 1,
    view: "summary",
    operations: listCatalogEntries().map((entry) => ({
      name: entry.name,
      kind: entry.kind,
      description: entry.description,
      coverage: entry.coverage,
      executable: entry.executable,
      mutationClass: entry.mutationClass,
      requiredPermission: entry.requiredPermission,
      supportsDryRun: entry.supportsDryRun,
      requiresConfirmation: entry.requiresConfirmation,
    })),
  };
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
  readonly confirmDestructive?: boolean;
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
    readonly requestBody?: { readonly contentType: "application/json"; readonly schemaValidated: true };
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
  if (policy.requiresConfirmation && !options.dryRun && options.confirmDestructive !== true) {
    return apiFailure(metadata, [{
      severity: "error",
      code: "CONFIRMATION_REQUIRED",
      message: "This mutation operation requires --confirm-destructive before configuration is read.",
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
        ...(prepared.value.contentType === undefined ? {} : { requestBody: { contentType: prepared.value.contentType, schemaValidated: true as const } }),
        pathTemplate: metadata.pathTemplate,
        relativePath: prepared.value.relativePath,
        queryParameterNames: prepared.value.queryParameterNames,
      },
      diagnostics: [],
    };
  }

  const configuredPermissions = parseConfiguredPermissions(options.environment);
  if (configuredPermissions.ok === false) return apiFailure(metadata, [configuredPermissions.diagnostic]);
  if (!allowsPermission(configuredPermissions.value, options.callPermissions, policy.requiredPermission)) {
    return apiFailure(metadata, [{
      severity: "error",
      code: "PERMISSION_REQUIRED",
      message: "The configured local permission set does not allow this operation.",
      operation: metadata.operationName,
    }]);
  }

  const context = createConfluenceAccessContext(options.environment);
  if (context.ok === false) return apiFailure(metadata, [context.diagnostic]);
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

export interface RunInspectMarkdownPreservationOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly dryRun: boolean;
  readonly input: unknown;
}

export async function runInspectMarkdownPreservationWorkflow(options: RunInspectMarkdownPreservationOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parseInspectMarkdownPreservationInput(options.input);
  if (parsed.ok === false) return inspectMarkdownPreservationFailure([parsed.diagnostic]);
  if (!options.callPermissions.has("READ")) {
    return inspectMarkdownPreservationFailure([{
      severity: "error",
      code: "PERMISSION_REQUIRED",
      message: "The call-level permission set does not allow this operation.",
      operation: "page.inspect-markdown-preservation",
    }]);
  }
  if (options.dryRun) return inspectMarkdownPreservationDryRun(parsed.value);
  return inspectMarkdownPreservation(parsed.value);
}

export interface RunPrepareMarkdownCreateOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly dryRun: boolean;
  readonly input: unknown;
}

export interface RunPrepareArticleConfluenceCreateOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly dryRun: boolean;
  readonly input: unknown;
}

export async function runPrepareArticleConfluenceCreateWorkflow(options: RunPrepareArticleConfluenceCreateOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parsePrepareArticleConfluenceCreateInput(options.input);
  if (parsed.ok === false) return prepareArticleConfluenceCreateFailure([parsed.diagnostic]);
  if (!options.callPermissions.has("READ")) {
    return prepareArticleConfluenceCreateFailure([{ severity: "error", code: "PERMISSION_REQUIRED", message: "The call-level permission set does not allow this operation.", operation: "article.prepare-confluence-create" }]);
  }
  if (options.dryRun) return prepareArticleConfluenceCreateDryRun(parsed.value);
  return prepareArticleConfluenceCreate(parsed.value);
}

export interface RunApplyArticleConfluenceCreateOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly confirmDestructive?: boolean;
  readonly dryRun: boolean;
  readonly environment: ConfluenceEnvironment;
  readonly fetch: FetchLike;
  readonly input: unknown;
  readonly requestTimeoutMs?: number;
}

/**
 * Public, deliberately guarded boundary for a reviewed article create plan.
 * The workflow needs CREATE for the page and UPDATE for the v1 attachment
 * create endpoint. Its v2 reads are only pre/postconditions within that
 * already-authorized mutation sequence.
 */
export async function runApplyArticleConfluenceCreateWorkflow(options: RunApplyArticleConfluenceCreateOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parseApplyArticleConfluenceCreateInput(options.input);
  if (parsed.ok === false) return applyArticleConfluenceCreateFailure([parsed.diagnostic]);
  if (!options.callPermissions.has("CREATE") || !options.callPermissions.has("UPDATE")) {
    return applyArticleConfluenceCreateFailure([{ severity: "error", code: "PERMISSION_REQUIRED", message: "This article create requires both CREATE and UPDATE in the call-level permission set.", operation: "article.apply-confluence-create" }]);
  }
  if (options.dryRun) return applyArticleConfluenceCreateDryRun(parsed.value);
  if (options.confirmDestructive !== true) {
    return applyArticleConfluenceCreateFailure([{ severity: "error", code: "CONFIRMATION_REQUIRED", message: "This reviewed article create requires --confirm-destructive before the plan or configuration is read.", operation: "article.apply-confluence-create" }]);
  }

  const inspection = await inspectArticleCreateApply(parsed.value);
  if (inspection.ok === false) return applyArticleConfluenceCreateFailure([inspection.diagnostic]);
  const configuredPermissions = parseConfiguredPermissions(options.environment);
  if (configuredPermissions.ok === false) return applyArticleConfluenceCreateFailure([configuredPermissions.diagnostic]);
  if (!allowsPermission(configuredPermissions.value, options.callPermissions, "CREATE") || !allowsPermission(configuredPermissions.value, options.callPermissions, "UPDATE")) {
    return applyArticleConfluenceCreateFailure([{ severity: "error", code: "PERMISSION_REQUIRED", message: "This article create requires both CREATE and UPDATE in the configured local permission set.", operation: "article.apply-confluence-create" }]);
  }
  const context = createConfluenceAccessContext(options.environment);
  if (context.ok === false) return applyArticleConfluenceCreateFailure([context.diagnostic]);
  return applyInspectedArticleCreate(inspection.value, articleCreateApiPort(context.value, options));
}

export async function runPrepareMarkdownCreateWorkflow(options: RunPrepareMarkdownCreateOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parsePrepareMarkdownCreateInput(options.input);
  if (parsed.ok === false) return prepareMarkdownCreateFailure([parsed.diagnostic]);
  if (!options.callPermissions.has("READ")) {
    return prepareMarkdownCreateFailure([{ severity: "error", code: "PERMISSION_REQUIRED", message: "The call-level permission set does not allow this operation.", operation: "page.prepare-markdown-create" }]);
  }
  if (options.dryRun) return prepareMarkdownCreateDryRun(parsed.value);
  return prepareMarkdownCreate(parsed.value);
}

export interface RunPrepareSnapshotImportOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly dryRun: boolean;
  readonly input: unknown;
}

export async function runPrepareSnapshotImportWorkflow(options: RunPrepareSnapshotImportOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parsePrepareSnapshotImportInput(options.input);
  if (parsed.ok === false) return snapshotImportFailure("snapshot.prepare-import", [parsed.diagnostic]);
  if (!options.callPermissions.has("READ")) {
    return snapshotImportFailure("snapshot.prepare-import", [{ severity: "error", code: "PERMISSION_REQUIRED", message: "The call-level permission set does not allow this operation.", operation: "snapshot.prepare-import" }]);
  }
  if (options.dryRun) return prepareSnapshotImportDryRun(parsed.value);
  return prepareSnapshotImport(parsed.value);
}

export interface RunApplySnapshotImportOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly confirmDestructive?: boolean;
  readonly dryRun: boolean;
  readonly environment: ConfluenceEnvironment;
  readonly fetch: FetchLike;
  readonly input: unknown;
  readonly requestTimeoutMs?: number;
}

export async function runApplySnapshotImportWorkflow(options: RunApplySnapshotImportOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parseApplySnapshotImportInput(options.input);
  if (parsed.ok === false) return snapshotImportFailure("snapshot.apply-import", [parsed.diagnostic]);
  if (!options.callPermissions.has("CREATE")) {
    return snapshotImportFailure("snapshot.apply-import", [{ severity: "error", code: "PERMISSION_REQUIRED", message: "The call-level permission set does not allow this operation.", operation: "snapshot.apply-import" }]);
  }
  if (options.dryRun) return applySnapshotImportDryRun(parsed.value);
  if (options.confirmDestructive !== true) {
    return snapshotImportFailure("snapshot.apply-import", [{ severity: "error", code: "CONFIRMATION_REQUIRED", message: "This reviewed import requires --confirm-destructive before the plan or configuration is read.", operation: "snapshot.apply-import" }]);
  }
  const inspection = await inspectSnapshotImportApply(parsed.value);
  if (inspection.ok === false) return snapshotImportFailure("snapshot.apply-import", [inspection.diagnostic]);
  const configuredPermissions = parseConfiguredPermissions(options.environment);
  if (configuredPermissions.ok === false) return snapshotImportFailure("snapshot.apply-import", [configuredPermissions.diagnostic]);
  if (!allowsPermission(configuredPermissions.value, options.callPermissions, "CREATE")) {
    return snapshotImportFailure("snapshot.apply-import", [{ severity: "error", code: "PERMISSION_REQUIRED", message: "The configured local permission set does not allow this operation.", operation: "snapshot.apply-import" }]);
  }
  const context = createConfluenceAccessContext(options.environment);
  if (context.ok === false) return snapshotImportFailure("snapshot.apply-import", [context.diagnostic]);
  return applyInspectedSnapshotImport(inspection.value, snapshotImportApiPort(context.value, options));
}

export interface RunApplyMarkdownCreateOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly confirmDestructive?: boolean;
  readonly dryRun: boolean;
  readonly environment: ConfluenceEnvironment;
  readonly fetch: FetchLike;
  readonly input: unknown;
  readonly requestTimeoutMs?: number;
}

export async function runApplyMarkdownCreateWorkflow(options: RunApplyMarkdownCreateOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parseApplyMarkdownCreateInput(options.input);
  if (parsed.ok === false) return applyMarkdownCreateFailure([parsed.diagnostic]);
  if (!options.callPermissions.has("CREATE")) {
    return applyMarkdownCreateFailure([{ severity: "error", code: "PERMISSION_REQUIRED", message: "The call-level permission set does not allow this operation.", operation: "page.apply-markdown-create" }]);
  }
  if (options.dryRun) return applyMarkdownCreateDryRun(parsed.value);
  if (options.confirmDestructive !== true) {
    return applyMarkdownCreateFailure([{ severity: "error", code: "CONFIRMATION_REQUIRED", message: "This reviewed create requires --confirm-destructive before configuration is read.", operation: "page.apply-markdown-create" }]);
  }
  const inspection = await inspectMarkdownCreateApply(parsed.value);
  if (inspection.ok === false) return applyMarkdownCreateFailure([inspection.diagnostic]);
  if (inspection.value.plan.action !== "create") return applyInspectedMarkdownCreate(inspection.value);
  const configuredPermissions = parseConfiguredPermissions(options.environment);
  if (configuredPermissions.ok === false) return applyMarkdownCreateFailure([configuredPermissions.diagnostic]);
  if (!allowsPermission(configuredPermissions.value, options.callPermissions, "CREATE")) {
    return applyMarkdownCreateFailure([{ severity: "error", code: "PERMISSION_REQUIRED", message: "The configured local permission set does not allow this operation.", operation: "page.apply-markdown-create" }]);
  }
  const context = createConfluenceAccessContext(options.environment);
  if (context.ok === false) return applyMarkdownCreateFailure([context.diagnostic]);
  return applyInspectedMarkdownCreate(inspection.value, markdownCreateApiPort(context.value, options));
}

function articleCreateApiPort(context: ConfluenceAccessContext, options: RunApplyArticleConfluenceCreateOptions): ArticleCreateOrchestrationPort {
  const execute = async (operationName: "api.v2.createPage" | "api.v2.getPageAttachments" | "api.v2.getPageById", input: unknown) => {
    const definition = findApiOperationDefinition(operationName);
    if (definition === undefined) throw new Error(`Unknown API operation: ${operationName}`);
    // The public entry point requires CREATE+UPDATE. These v2 reads are only
    // immutable-plan pre/postconditions; they are not separately callable.
    const effectiveContext = definition.policy.requiredPermission === "READ"
      ? { ...context, allowedPermissions: new Set([...context.allowedPermissions, "READ" as const]) }
      : context;
    return executeApiOperation(
      effectiveContext,
      definition.metadata,
      definition.policy,
      input,
      options.requestTimeoutMs === undefined ? { fetch: options.fetch } : { fetch: options.fetch, requestTimeoutMs: options.requestTimeoutMs },
    );
  };
  return {
    createPage: (input) => execute("api.v2.createPage", input),
    getPageAttachments: (pageId) => execute("api.v2.getPageAttachments", { path: { id: pageId }, query: { status: ["current"] } }),
    getPageById: (pageId) => execute("api.v2.getPageById", { path: { id: pageId }, query: { "body-format": "storage" } }),
    uploadAttachment: (request) => uploadArticleAttachment(
      context,
      request,
      options.requestTimeoutMs === undefined ? { fetch: options.fetch } : { fetch: options.fetch, requestTimeoutMs: options.requestTimeoutMs },
    ),
  };
}

function markdownCreateApiPort(context: ConfluenceAccessContext, options: RunApplyMarkdownCreateOptions): MarkdownCreateApiPort {
  const execute = async (operationName: "api.v2.createPage" | "api.v2.getPageById", input: unknown) => {
    const definition = findApiOperationDefinition(operationName);
    if (definition === undefined) throw new Error(`Unknown API operation: ${operationName}`);
    const effectiveContext = definition.policy.requiredPermission === "READ"
      ? { ...context, allowedPermissions: new Set([...context.allowedPermissions, "READ" as const]) }
      : context;
    return executeApiOperation(
      effectiveContext,
      definition.metadata,
      definition.policy,
      input,
      options.requestTimeoutMs === undefined ? { fetch: options.fetch } : { fetch: options.fetch, requestTimeoutMs: options.requestTimeoutMs },
    );
  };
  return {
    createPage: (input) => execute("api.v2.createPage", input),
    getPageById: (pageId) => execute("api.v2.getPageById", { path: { id: pageId }, query: { "body-format": "storage" } }),
  };
}

function snapshotImportApiPort(context: ConfluenceAccessContext, options: RunApplySnapshotImportOptions): SnapshotImportApiPort {
  const execute = async (operationName: "api.v2.createPage" | "api.v2.getPageById", input: unknown) => {
    const definition = findApiOperationDefinition(operationName);
    if (definition === undefined) throw new Error(`Unknown API operation: ${operationName}`);
    const effectiveContext = definition.policy.requiredPermission === "READ"
      ? { ...context, allowedPermissions: new Set([...context.allowedPermissions, "READ" as const]) }
      : context;
    return executeApiOperation(
      effectiveContext,
      definition.metadata,
      definition.policy,
      input,
      options.requestTimeoutMs === undefined ? { fetch: options.fetch } : { fetch: options.fetch, requestTimeoutMs: options.requestTimeoutMs },
    );
  };
  return {
    createPage: (input) => execute("api.v2.createPage", input),
    getPageById: (pageId) => execute("api.v2.getPageById", { path: { id: pageId }, query: { "body-format": "storage" } }),
  };
}

export interface RunApplyMarkdownUpdateOptions {
  readonly callPermissions: ReadonlySet<Permission>;
  readonly confirmDestructive?: boolean;
  readonly dryRun: boolean;
  readonly environment: ConfluenceEnvironment;
  readonly fetch: FetchLike;
  readonly input: unknown;
  readonly requestTimeoutMs?: number;
}

export async function runApplyMarkdownUpdateWorkflow(options: RunApplyMarkdownUpdateOptions): Promise<WorkflowExecutionEnvelope> {
  const parsed = parseApplyMarkdownUpdateInput(options.input);
  if (parsed.ok === false) return applyMarkdownUpdateFailure([parsed.diagnostic]);
  if (!options.callPermissions.has("UPDATE")) {
    return applyMarkdownUpdateFailure([{
      severity: "error",
      code: "PERMISSION_REQUIRED",
      message: "The call-level permission set does not allow this operation.",
      operation: "page.apply-markdown-update",
    }]);
  }
  if (options.dryRun) return applyMarkdownUpdateDryRun(parsed.value);
  if (options.confirmDestructive !== true) {
    return applyMarkdownUpdateFailure([{
      severity: "error",
      code: "CONFIRMATION_REQUIRED",
      message: "This reviewed update requires --confirm-destructive before configuration is read.",
      operation: "page.apply-markdown-update",
    }]);
  }

  const inspection = await inspectMarkdownUpdateApply(parsed.value);
  if (inspection.ok === false) return applyMarkdownUpdateFailure([inspection.diagnostic]);
  if (inspection.value.plan.action !== "update") return applyInspectedMarkdownUpdate(inspection.value);

  const configuredPermissions = parseConfiguredPermissions(options.environment);
  if (configuredPermissions.ok === false) return applyMarkdownUpdateFailure([configuredPermissions.diagnostic]);
  if (!allowsPermission(configuredPermissions.value, options.callPermissions, "UPDATE")) {
    return applyMarkdownUpdateFailure([{
      severity: "error",
      code: "PERMISSION_REQUIRED",
      message: "The configured local permission set does not allow this operation.",
      operation: "page.apply-markdown-update",
    }]);
  }
  const context = createConfluenceAccessContext(options.environment);
  if (context.ok === false) return applyMarkdownUpdateFailure([context.diagnostic]);
  return applyInspectedMarkdownUpdate(inspection.value, markdownUpdateApiPort(context.value, options));
}

function markdownUpdateApiPort(context: ConfluenceAccessContext, options: RunApplyMarkdownUpdateOptions): MarkdownUpdateApiPort {
  const execute = async (operationName: "api.v2.getPageById" | "api.v2.updatePage", input: unknown) => {
    const definition = findApiOperationDefinition(operationName);
    if (definition === undefined) throw new Error(`Unknown API operation: ${operationName}`);
    // The enclosing Workflow already requires UPDATE. Its internal re-reads are
    // pre/postconditions, not independently user-invocable READ operations.
    const effectiveContext = definition.policy.requiredPermission === "READ"
      ? { ...context, allowedPermissions: new Set([...context.allowedPermissions, "READ" as const]) }
      : context;
    return executeApiOperation(
      effectiveContext,
      definition.metadata,
      definition.policy,
      input,
      options.requestTimeoutMs === undefined ? { fetch: options.fetch } : { fetch: options.fetch, requestTimeoutMs: options.requestTimeoutMs },
    );
  };
  return {
    getPageById: (pageId) => execute("api.v2.getPageById", { path: { id: pageId }, query: { "body-format": "storage" } }),
    updatePage: (input) => execute("api.v2.updatePage", input),
  };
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
