import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const DEFAULT_SOURCE_URL = "https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json";
const DEFAULT_OUTPUT = "src/generated/confluence-v2-operations.ts";

const selectedOperations = [
  "getPageById",
  "getPageDirectChildren",
  "getPageAttachments",
  "getAttachmentById",
  "getChildPages",
  "getPages",
  "getSpaces",
  "getSpaceById",
  "getPagesInSpace",
  "getLabels",
  "getLabelPages",
  "getPageLabels",
  "getSpaceLabels",
  "getAttachmentLabels",
  "getLabelAttachments",
  "getBlogPosts",
  "getBlogPostById",
  "getBlogPostLabels",
  "getLabelBlogPosts",
  "getCustomContentByType",
  "getCustomContentById",
  "createPage",
  "updatePage",
];

function usage() {
  return "usage: node scripts/update-confluence-openapi.mjs [--input <openapi.json>] [--output <generated.ts>] [--retrieved-at <ISO-8601>] [--check]";
}

function parseArguments(argv) {
  const options = { check: false, input: undefined, output: DEFAULT_OUTPUT, retrievedAt: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--check") {
      options.check = true;
      continue;
    }
    if (argument === "--input" || argument === "--output" || argument === "--retrieved-at") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`missing value for ${argument}`);
      if (argument === "--input") options.input = value;
      if (argument === "--output") options.output = value;
      if (argument === "--retrieved-at") options.retrievedAt = value;
      index += 1;
      continue;
    }
    throw new Error(`unknown option: ${argument}`);
  }
  return options;
}

function asRecord(value, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value;
}

function asString(value, label) {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${label} must be a non-empty string`);
  return value;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function resolveReference(document, reference) {
  if (!reference.startsWith("#/")) throw new Error(`unsupported external reference: ${reference}`);
  let current = document;
  for (const segment of reference.slice(2).split("/")) {
    current = asRecord(current, `reference ${reference}`)[segment.replaceAll("~1", "/").replaceAll("~0", "~")];
  }
  if (current === undefined) throw new Error(`unresolved reference: ${reference}`);
  return current;
}

function resolveSchema(document, schema) {
  if (Array.isArray(schema)) return schema.map((entry) => resolveSchema(document, entry));
  if (schema === null || typeof schema !== "object") return schema;
  const record = asRecord(schema, "schema");
  if (typeof record.$ref === "string") return resolveSchema(document, resolveReference(document, record.$ref));
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, resolveSchema(document, value)]));
}

function schemaOverride(operationId, location, name, document, resolvedSchema) {
  if (location === "path" && name === "id" && operationId !== "getAttachmentById") {
    return { type: "string", pattern: "^[0-9]+$" };
  }
  if (location === "path" && name === "id" && operationId === "getAttachmentById") {
    return { type: "string", pattern: "^(att)?[0-9]+$" };
  }
  if (location === "query" && name === "sort" && operationId === "getPageDirectChildren") {
    return clone(resolveReference(document, "#/components/schemas/ContentSortOrder"));
  }
  if (location === "query" && name === "sort" && operationId === "getChildPages") {
    return clone(resolveReference(document, "#/components/schemas/ChildPageSortOrder"));
  }
  if (location === "query" && name === "sort" && ["getLabels", "getPageLabels", "getSpaceLabels", "getAttachmentLabels", "getBlogPostLabels"].includes(operationId)) {
    return clone(resolveReference(document, "#/components/schemas/LabelSortOrder"));
  }
  if (isInt64Array(resolvedSchema)) {
    return { ...resolvedSchema, items: { type: "string", pattern: "^[0-9]+$" } };
  }
  return resolvedSchema;
}

function isInt64Array(schema) {
  return schema.type === "array"
    && schema.items !== null
    && typeof schema.items === "object"
    && !Array.isArray(schema.items)
    && schema.items.type === "integer"
    && schema.items.format === "int64";
}

function oauthScopes(operation) {
  const scopes = new Set();
  for (const requirement of operation.security ?? []) {
    const record = asRecord(requirement, "security requirement");
    const declared = record.oAuthDefinitions;
    if (!Array.isArray(declared)) continue;
    for (const scope of declared) scopes.add(asString(scope, "OAuth scope"));
  }
  return [...scopes].sort();
}

function findOperation(document, operationId) {
  const paths = asRecord(document.paths, "paths");
  for (const [pathTemplate, pathItemValue] of Object.entries(paths)) {
    const pathItem = asRecord(pathItemValue, `path item ${pathTemplate}`);
    for (const [method, candidate] of Object.entries(pathItem)) {
      if (!["get", "post", "put", "delete"].includes(method)) continue;
      const operation = asRecord(candidate, `${method.toUpperCase()} ${pathTemplate}`);
      if (operation.operationId === operationId) return { method: method.toUpperCase(), operation, pathTemplate };
    }
  }
  throw new Error(`required operation is missing: ${operationId}`);
}

function requestBodyMetadata(document, operationId, operation) {
  if (operation.requestBody === undefined) return undefined;
  const sourceRequestBody = asRecord(operation.requestBody, `${operationId}.requestBody`);
  const resolvedRequestBody = resolveSchema(document, sourceRequestBody);
  const content = asRecord(asRecord(resolvedRequestBody, `${operationId}.requestBody`).content, `${operationId}.requestBody.content`);
  const json = asRecord(content["application/json"], `${operationId}.requestBody.content.application/json`);
  const sourceSchema = clone(asRecord(json.schema, `${operationId}.requestBody schema`));
  return {
    contentType: "application/json",
    required: resolvedRequestBody.required === true,
    sourceSchema,
    effectiveSchema: resolveSchema(document, sourceSchema),
  };
}

export function normalizeOpenApiDocument(document, source) {
  const root = asRecord(document, "OpenAPI document");
  const server = root.servers?.[0];
  const serverUrl = asString(asRecord(server, "servers[0]").url, "servers[0].url");
  const info = asRecord(root.info, "info");

  const operations = selectedOperations.map((operationId) => {
    const found = findOperation(root, operationId);
    const parameters = found.operation.parameters ?? [];
    if (!Array.isArray(parameters)) throw new Error(`${operationId}.parameters must be an array`);
    const requestBody = requestBodyMetadata(root, operationId, found.operation);
    return {
      operationName: `api.v2.${operationId}`,
      operationId,
      summary: asString(found.operation.summary, `${operationId}.summary`),
      method: found.method,
      pathTemplate: found.pathTemplate,
      scopes: oauthScopes(found.operation),
      deprecated: found.operation.deprecated === true,
      experimental: found.operation["x-experimental"] === true,
      parameters: parameters.map((parameterValue) => {
        const parameter = asRecord(parameterValue, `${operationId} parameter`);
        const location = asString(parameter.in, `${operationId} parameter location`);
        if (location !== "path" && location !== "query") throw new Error(`unsupported parameter location: ${location}`);
        const name = asString(parameter.name, `${operationId} parameter name`);
        const sourceSchema = clone(asRecord(parameter.schema, `${operationId} ${name} schema`));
        const resolvedSchema = resolveSchema(root, sourceSchema);
        return {
          location,
          name,
          required: parameter.required === true,
          sourceSchema,
          effectiveSchema: schemaOverride(operationId, location, name, root, resolvedSchema),
        };
      }),
      ...(requestBody === undefined ? {} : { requestBody }),
    };
  }).sort((left, right) => left.operationName.localeCompare(right.operationName, "en"));

  return {
    source: {
      url: source.url,
      retrievedAt: source.retrievedAt,
      openApiVersion: asString(root.openapi, "openapi"),
      infoVersion: asString(info.version, "info.version"),
      sha256: source.sha256,
      serverTemplate: serverUrl,
    },
    operations,
  };
}

export function renderGeneratedOperations(normalized) {
  const source = JSON.stringify(normalized.source, null, 2);
  const operations = JSON.stringify(normalized.operations, null, 2);
  return [
    "// Generated from the Confluence Cloud REST API v2 OpenAPI document.",
    "// Source provenance is exported below. Regenerate with npm run update:openapi.",
    "",
    "import type { ApiOperationMetadata, OpenApiSource } from \"../core/types.js\";",
    "",
    `export const confluenceV2OpenApiSource = ${source} as const satisfies OpenApiSource;`,
    "",
    `export const confluenceV2Operations = ${operations} as const satisfies readonly ApiOperationMetadata[];`,
    "",
  ].join("\n");
}

export async function run(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  const existing = options.check ? await readFile(options.output, "utf8") : undefined;
  const sourceText = options.input === undefined
    ? await (await fetch(DEFAULT_SOURCE_URL)).text()
    : await readFile(options.input, "utf8");
  const document = JSON.parse(sourceText);
  const retrievedAt = options.retrievedAt ?? (existing === undefined ? new Date().toISOString() : existingRetrievedAt(existing) ?? new Date().toISOString());
  const normalized = normalizeOpenApiDocument(document, {
    url: DEFAULT_SOURCE_URL,
    retrievedAt,
    sha256: createHash("sha256").update(sourceText).digest("hex"),
  });
  const expected = renderGeneratedOperations(normalized);

  if (options.check) {
    if (existing !== expected) {
      process.stderr.write(`OpenAPI generated metadata differs: ${options.output}\n`);
      return 1;
    }
    process.stdout.write(`OpenAPI generated metadata is current: ${options.output}\n`);
    return 0;
  }

  await writeFile(options.output, expected, "utf8");
  process.stdout.write(`Wrote ${options.output}\n`);
  return 0;
}

function existingRetrievedAt(generated) {
  const match = /^  "retrievedAt": "([^"\\]+)",$/mu.exec(generated);
  return match?.[1];
}

if (process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url) {
  try {
    process.exitCode = await run();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${usage()}\n`);
    process.exitCode = 2;
  }
}
