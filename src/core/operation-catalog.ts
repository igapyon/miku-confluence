import { confluenceV2Operations } from "../generated/confluence-v2-operations.js";
import { operationPolicies } from "./operation-policy.js";
import type { ApiOperationMetadata, CatalogEntry, JsonObject, JsonValue, OperationPolicy } from "./types.js";
import { workflowDefinitions } from "./workflows.js";

function compareCodePoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function objectFromEntries(entries: readonly (readonly [string, JsonValue])[]): JsonObject {
  return Object.fromEntries(entries) as JsonObject;
}

function apiInputSchema(operation: ApiOperationMetadata): JsonObject {
  const locations: Array<"path" | "query"> = ["path", "query"];
  const properties: Array<readonly [string, JsonValue]> = [];

  for (const location of locations) {
    const parameters = operation.parameters.filter((parameter) => parameter.location === location);
    if (parameters.length === 0) continue;

    const parameterProperties = parameters.map((parameter) => [parameter.name, parameter.effectiveSchema] as const);
    const required = parameters.filter((parameter) => parameter.required).map((parameter) => parameter.name);
    const locationSchema: Record<string, JsonValue> = {
      type: "object",
      additionalProperties: false,
      properties: objectFromEntries(parameterProperties),
    };
    if (required.length > 0) locationSchema.required = required;
    properties.push([location, locationSchema]);
  }
  if (operation.requestBody !== undefined) properties.push(["body", operation.requestBody.effectiveSchema]);

  const requiredLocations = [
    ...(operation.parameters.some((parameter) => parameter.location === "path" && parameter.required) ? ["path"] : []),
    ...(operation.requestBody?.required === true ? ["body"] : []),
  ];
  const schema: Record<string, JsonValue> = {
    type: "object",
    additionalProperties: false,
    properties: objectFromEntries(properties),
  };
  if (requiredLocations.length > 0) schema.required = requiredLocations;
  return schema;
}

function apiCatalogEntry(operation: ApiOperationMetadata, policy: OperationPolicy): CatalogEntry {
  const base = {
    name: operation.operationName,
    kind: "api" as const,
    description: policy.description ?? operation.summary,
    coverage: policy.coverage,
    executable: policy.coverage === "implemented",
    mutationClass: policy.mutationClass,
    requiredPermission: policy.requiredPermission,
    supportsDryRun: policy.supportsDryRun,
    requiresConfirmation: policy.requiresConfirmation,
    safeResponseHeaders: policy.safeResponseHeaders,
    inputSchema: apiInputSchema(operation),
    sourceParameters: operation.parameters,
    api: {
      operationId: operation.operationId,
      method: operation.method,
      pathTemplate: operation.pathTemplate,
      scopes: operation.scopes,
      deprecated: operation.deprecated,
      experimental: operation.experimental,
    },
  };
  return policy.exclusionReason === undefined ? base : { ...base, exclusionReason: policy.exclusionReason };
}

function workflowCatalogEntry(definition: (typeof workflowDefinitions)[number], policy: OperationPolicy): CatalogEntry {
  return {
    name: definition.name,
    kind: "workflow",
    description: definition.description,
    coverage: policy.coverage,
    executable: policy.coverage === "implemented",
    mutationClass: policy.mutationClass,
    requiredPermission: policy.requiredPermission,
    supportsDryRun: policy.supportsDryRun,
    requiresConfirmation: policy.requiresConfirmation,
    safeResponseHeaders: policy.safeResponseHeaders,
    inputSchema: definition.inputSchema,
  };
}

function createCatalog(): readonly CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  for (const operation of confluenceV2Operations) {
    const policy = operationPolicies[operation.operationName];
    if (policy !== undefined) entries.push(apiCatalogEntry(operation, policy));
  }
  for (const workflow of workflowDefinitions) {
    const policy = operationPolicies[workflow.name];
    if (policy !== undefined) entries.push(workflowCatalogEntry(workflow, policy));
  }
  return entries.sort((left, right) => compareCodePoint(left.name, right.name));
}

const catalog = createCatalog();

export interface ApiOperationDefinition {
  readonly metadata: ApiOperationMetadata;
  readonly policy: OperationPolicy;
}

export function listCatalogEntries(): readonly CatalogEntry[] {
  return catalog;
}

export function describeCatalogEntry(name: string): CatalogEntry | undefined {
  return catalog.find((entry) => entry.name === name);
}

export function findApiOperationDefinition(name: string): ApiOperationDefinition | undefined {
  const metadata = confluenceV2Operations.find((operation) => operation.operationName === name);
  if (metadata === undefined) return undefined;
  const policy = operationPolicies[name];
  if (policy === undefined) return undefined;
  return { metadata, policy };
}
