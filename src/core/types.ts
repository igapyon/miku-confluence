export type JsonPrimitive = boolean | null | number | string;
export type JsonValue = JsonArray | JsonObject | JsonPrimitive;
export type JsonArray = readonly JsonValue[];
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

export type Coverage = "excluded" | "implemented" | "planned";
export type MutationClass = "create" | "delete" | "read" | "update";
export type OperationKind = "api" | "workflow";
export type Permission = "CREATE" | "DELETE" | "READ" | "UPDATE";

export interface OpenApiSource {
  readonly infoVersion: string;
  readonly openApiVersion: string;
  readonly retrievedAt: string;
  readonly serverTemplate: string;
  readonly sha256: string;
  readonly url: string;
}

export interface ApiParameterMetadata {
  readonly effectiveSchema: JsonObject;
  readonly location: "path" | "query";
  readonly name: string;
  readonly required: boolean;
  readonly sourceSchema: JsonObject;
}

export interface ApiRequestBodyMetadata {
  readonly contentType: "application/json";
  readonly effectiveSchema: JsonObject;
  readonly required: boolean;
  readonly sourceSchema: JsonObject;
}

export interface ApiOperationMetadata {
  readonly deprecated: boolean;
  readonly experimental: boolean;
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly operationId: string;
  readonly operationName: string;
  readonly parameters: readonly ApiParameterMetadata[];
  readonly pathTemplate: string;
  readonly requestBody?: ApiRequestBodyMetadata;
  readonly scopes: readonly string[];
  readonly summary: string;
}

export interface OperationPolicy {
  readonly coverage: Coverage;
  readonly description?: string;
  readonly exclusionReason?: string;
  readonly mutationClass: MutationClass;
  readonly requiredPermission: Permission;
  readonly requiresConfirmation: boolean;
  readonly safeResponseHeaders: readonly string[];
  readonly supportsDryRun: boolean;
}

export interface WorkflowDefinition {
  readonly description: string;
  readonly inputSchema: JsonObject;
  readonly name: string;
}

export interface CatalogEntry {
  readonly api?: {
    readonly deprecated: boolean;
    readonly experimental: boolean;
    readonly method: string;
    readonly operationId: string;
    readonly pathTemplate: string;
    readonly scopes: readonly string[];
  };
  readonly coverage: Coverage;
  readonly description: string;
  readonly executable: boolean;
  readonly exclusionReason?: string;
  readonly inputSchema: JsonObject;
  readonly kind: OperationKind;
  readonly mutationClass: MutationClass;
  readonly name: string;
  readonly requiredPermission: Permission;
  readonly requiresConfirmation: boolean;
  readonly safeResponseHeaders: readonly string[];
  readonly sourceParameters?: readonly ApiParameterMetadata[];
  readonly supportsDryRun: boolean;
}

export interface Diagnostic {
  readonly attachmentId?: string;
  readonly code: string;
  readonly httpStatus?: number;
  readonly message: string;
  readonly operation?: string;
  readonly pageId?: string;
  readonly path?: string;
  readonly retryable?: boolean;
  readonly severity: "error" | "info" | "warning";
}

export interface ApiResponseEnvelope {
  readonly body: unknown;
  readonly headers: Readonly<Record<string, string>>;
  readonly status: number;
}

export interface ApiExecutionEnvelope {
  readonly api: {
    readonly method: string;
    readonly operationId: string;
    readonly pathTemplate: string;
    readonly version: "v2";
  };
  readonly diagnostics: readonly Diagnostic[];
  readonly kind: "api";
  readonly operation: string;
  readonly response?: ApiResponseEnvelope;
  readonly schemaVersion: 1;
  readonly success: boolean;
}

export interface OperationFailureEnvelope {
  readonly diagnostics: readonly Diagnostic[];
  readonly kind: OperationKind;
  readonly operation: string;
  readonly schemaVersion: 1;
  readonly success: false;
}

export interface SnapshotCounts {
  readonly apiRequests: number;
  readonly attachmentBytesWritten: number;
  readonly attachmentsDiscovered: number;
  readonly attachmentsFailed: number;
  readonly attachmentsWritten: number;
  readonly nonPageChildrenObserved: number;
  readonly pagesDiscovered: number;
  readonly pagesFailed: number;
  readonly pagesWritten: number;
}

export interface ExportSubtreeResult {
  readonly complete: boolean;
  readonly counts: SnapshotCounts;
  readonly outputDirectory: string;
  readonly rootPageId: string;
}

export interface MarkdownExportCounts {
  readonly attributesPreserved: number;
  readonly attachmentsCopied: number;
  readonly pagesConverted: number;
  readonly pagesWithWarnings: number;
}

export interface MarkdownExportResult {
  readonly complete: boolean;
  readonly counts: MarkdownExportCounts;
  readonly inputDirectory: string;
  readonly outputDirectory: string;
}

export interface MarkdownPreservationInspectionResult {
  readonly blockerCount: number;
  readonly mappingEligible: boolean;
  readonly outputDirectory: string;
  readonly pageId: string;
  readonly sourceBlockCount: number;
  readonly workingBlockCount: number;
  readonly writeEligible: false;
}

export interface MarkdownUpdatePrepareResult {
  readonly action: "blocked" | "no-op" | "review" | "update";
  readonly applyEligible: boolean;
  readonly outputDirectory: string;
  readonly pageId: string;
  readonly planDigest: string;
}

export interface MarkdownUpdateApplyResult {
  readonly attemptDirectory: string;
  readonly outcome: "blocked" | "no-op" | "unresolved" | "updated";
  readonly pageId: string;
  readonly planDigest: string;
  readonly requestCount: number;
}

export interface MarkdownCreatePrepareResult {
  readonly action: "blocked" | "create";
  readonly applyEligible: boolean;
  readonly outputDirectory: string;
  readonly planDigest: string;
  readonly spaceId: string;
}

export interface MarkdownCreateApplyResult {
  readonly attemptDirectory: string;
  readonly outcome: "blocked" | "created" | "unresolved";
  readonly pageId?: string;
  readonly planDigest: string;
  readonly requestCount: number;
}

export interface ArticleCreatePrepareResult {
  readonly action: "blocked" | "prepared";
  readonly applyEligible: boolean;
  readonly outputDirectory: string;
  readonly planDigest: string;
  readonly title?: string;
}

export interface ArticleCreateApplyResult {
  readonly attemptDirectory: string;
  readonly outcome: "created" | "partial" | "unresolved";
  readonly pageId?: string;
  readonly planDigest: string;
  readonly requestCount: number;
}

export interface SnapshotImportPrepareResult {
  readonly action: "blocked" | "create";
  readonly applyEligible: boolean;
  readonly outputDirectory: string;
  readonly pageCount: number;
  readonly planDigest: string;
}

export interface SnapshotImportApplyResult {
  readonly attemptDirectory: string;
  readonly createdPageCount: number;
  readonly outcome: "blocked" | "created" | "partial" | "unresolved";
  readonly planDigest: string;
  readonly requestCount: number;
}

export interface WorkflowPlan {
  readonly artifacts: readonly string[];
  readonly expectedPlanDigest?: string;
  readonly includeAttachments?: boolean;
  readonly inputDirectory?: string;
  readonly maxDepth?: number;
  readonly outputDirectory: string;
  readonly planDirectory?: string;
  readonly rootPageId?: string;
}

export interface WorkflowExecutionEnvelope {
  readonly diagnostics: readonly Diagnostic[];
  readonly dryRun?: true;
  readonly kind: "workflow";
  readonly operation: string;
  readonly plan?: WorkflowPlan;
  readonly result?: ArticleCreateApplyResult | ArticleCreatePrepareResult | ExportSubtreeResult | MarkdownCreateApplyResult | MarkdownCreatePrepareResult | MarkdownExportResult | MarkdownPreservationInspectionResult | MarkdownUpdateApplyResult | MarkdownUpdatePrepareResult | SnapshotImportApplyResult | SnapshotImportPrepareResult;
  readonly schemaVersion: 1;
  readonly success: boolean;
}
