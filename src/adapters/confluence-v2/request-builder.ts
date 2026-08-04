import type { ConfluenceAccessContext } from "./access-context.js";
import type { ApiOperationMetadata, Diagnostic, JsonObject, JsonValue } from "../../core/types.js";

export interface PreparedRelativeApiRequest {
  readonly body?: string;
  readonly contentType?: "application/json";
  readonly method: ApiOperationMetadata["method"];
  readonly operation: ApiOperationMetadata;
  readonly queryParameterNames: readonly string[];
  readonly relativePath: string;
}

export interface PreparedApiRequest extends PreparedRelativeApiRequest {
  readonly url: URL;
}

export interface RequestPreparationFailure {
  readonly diagnostics: readonly Diagnostic[];
  readonly ok: false;
}

export interface RequestPreparationSuccess {
  readonly ok: true;
  readonly value: PreparedApiRequest;
}

export type RequestPreparationResult = RequestPreparationFailure | RequestPreparationSuccess;

export interface RelativeRequestPreparationSuccess {
  readonly ok: true;
  readonly value: PreparedRelativeApiRequest;
}

export type RelativeRequestPreparationResult = RequestPreparationFailure | RelativeRequestPreparationSuccess;

export function prepareApiRequest(
  context: ConfluenceAccessContext,
  operation: ApiOperationMetadata,
  input: unknown,
): RequestPreparationResult {
  const relative = prepareRelativeApiRequest(operation, input);
  if (relative.ok === false) return relative;

  const url = new URL(relative.value.relativePath, context.apiBaseUrl.origin);
  return {
    ok: true,
    value: {
      ...relative.value,
      url,
    },
  };
}

export function prepareRelativeApiRequest(operation: ApiOperationMetadata, input: unknown): RelativeRequestPreparationResult {
  const inputValidation = validateApiInput(operation, input);
  if (inputValidation.ok === false) return inputValidation;

  const values = inputValidation.value;
  const pathValues = values.path ?? {};
  const queryValues = values.query ?? {};
  let path = operation.pathTemplate;
  for (const parameter of operation.parameters.filter((candidate) => candidate.location === "path")) {
    const rawValue = pathValues[parameter.name];
    if (rawValue === undefined) continue;
    path = path.replace(`{${parameter.name}}`, encodeURIComponent(stringifyScalar(rawValue)));
  }

  const url = new URL("https://miku-confluence.invalid");
  url.pathname = `/wiki/api/v2${path}`;
  const queryParameterNames: string[] = [];
  for (const parameter of operation.parameters.filter((candidate) => candidate.location === "query")) {
    const rawValue = queryValues[parameter.name];
    if (rawValue === undefined) continue;
    queryParameterNames.push(parameter.name);
    if (Array.isArray(rawValue)) {
      for (const item of rawValue) url.searchParams.append(parameter.name, stringifyScalar(item));
      continue;
    }
    url.searchParams.append(parameter.name, stringifyScalar(rawValue));
  }

  const requestBody = values.body === undefined
    ? {}
    : { body: JSON.stringify(values.body), contentType: operation.requestBody!.contentType };
  return {
    ok: true,
    value: {
      ...requestBody,
      operation,
      method: operation.method,
      relativePath: `${url.pathname}${url.search}`,
      queryParameterNames,
    },
  };
}

interface ValidatedInput {
  readonly body?: JsonValue;
  readonly path?: Readonly<Record<string, JsonValue>>;
  readonly query?: Readonly<Record<string, JsonValue>>;
}

interface InputValidationFailure {
  readonly diagnostics: readonly Diagnostic[];
  readonly ok: false;
}

interface InputValidationSuccess {
  readonly ok: true;
  readonly value: ValidatedInput;
}

type InputValidationResult = InputValidationFailure | InputValidationSuccess;

function validateApiInput(operation: ApiOperationMetadata, input: unknown): InputValidationResult {
  if (!isRecord(input)) return invalidInput("$", "must be a JSON object");
  const allowedLocations = new Set<string>(operation.parameters.map((parameter) => parameter.location));
  if (operation.requestBody !== undefined) allowedLocations.add("body");
  for (const key of Object.keys(input)) {
    if (!allowedLocations.has(key)) return invalidInput(`$.${key}`, "is not allowed for this operation");
  }

  const validated: {
    body?: JsonValue;
    path?: Readonly<Record<string, JsonValue>>;
    query?: Readonly<Record<string, JsonValue>>;
  } = {};
  for (const location of ["path", "query"] as const) {
    const parameters = operation.parameters.filter((parameter) => parameter.location === location);
    if (parameters.length === 0) continue;
    const rawLocation = input[location];
    if (rawLocation === undefined) {
      if (parameters.some((parameter) => parameter.required)) return invalidInput(`$.${location}`, "is required");
      continue;
    }
    if (!isRecord(rawLocation)) return invalidInput(`$.${location}`, "must be an object");
    const allowedNames = new Set(parameters.map((parameter) => parameter.name));
    for (const key of Object.keys(rawLocation)) {
      if (!allowedNames.has(key)) return invalidInput(`$.${location}.${key}`, "is not an OpenAPI parameter for this operation");
    }

    const locationValues: Record<string, JsonValue> = {};
    for (const parameter of parameters) {
      const value = rawLocation[parameter.name];
      if (value === undefined) {
        if (parameter.required) return invalidInput(`$.${location}.${parameter.name}`, "is required");
        continue;
      }
      if (!isJsonValue(value)) return invalidInput(`$.${location}.${parameter.name}`, "must be JSON data");
      const problem = validateSchema(value, parameter.effectiveSchema, `$.${location}.${parameter.name}`);
      if (problem !== undefined) return problem;
      locationValues[parameter.name] = value;
    }
    validated[location] = locationValues;
  }

  if (operation.requestBody !== undefined) {
    const body = input.body;
    if (body === undefined) {
      if (operation.requestBody.required) return invalidInput("$.body", "is required");
    } else {
      if (!isJsonValue(body)) return invalidInput("$.body", "must be JSON data");
      const problem = validateSchema(body, operation.requestBody.effectiveSchema, "$.body");
      if (problem !== undefined) return problem;
      validated.body = body;
    }
  }

  return { ok: true, value: validated };
}

function validateSchema(value: unknown, schema: JsonObject, path: string): InputValidationFailure | undefined {
  if (value === null && schema.nullable === true) return undefined;
  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.some((candidate) => isJsonObject(candidate) && validateSchema(value, candidate, path) === undefined);
    if (matches) return undefined;
    return invalidInput(path, "does not match any supported request-body form");
  }
  const expectedType = schema.type;
  if (expectedType === "string" && typeof value !== "string") return invalidInput(path, "must be a string");
  if (expectedType === "boolean" && typeof value !== "boolean") return invalidInput(path, "must be a boolean");
  if (expectedType === "integer" && (!Number.isInteger(value) || typeof value !== "number")) return invalidInput(path, "must be an integer");
  if (expectedType === "array" && !Array.isArray(value)) return invalidInput(path, "must be an array");

  if (typeof value === "string" && typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value)) {
    return invalidInput(path, "does not match the required pattern");
  }
  if (typeof value === "number" && typeof schema.minimum === "number" && value < schema.minimum) return invalidInput(path, "is below the minimum");
  if (typeof value === "number" && typeof schema.maximum === "number" && value > schema.maximum) return invalidInput(path, "is above the maximum");
  if (Array.isArray(schema.enum) && !schema.enum.some((candidate) => candidate === value)) return invalidInput(path, "is not an allowed value");
  if (Array.isArray(value) && typeof schema.maxItems === "number" && value.length > schema.maxItems) {
    return invalidInput(path, "has too many items");
  }
  if (Array.isArray(value) && typeof schema.minItems === "number" && value.length < schema.minItems) {
    return invalidInput(path, "has too few items");
  }

  if (Array.isArray(value) && isJsonObject(schema.items)) {
    for (let index = 0; index < value.length; index += 1) {
      const problem = validateSchema(value[index], schema.items, `${path}[${index}]`);
      if (problem !== undefined) return problem;
    }
  }
  if (isRecord(value)) {
    const properties = isJsonObject(schema.properties) ? schema.properties : undefined;
    const required = Array.isArray(schema.required) ? schema.required.filter((name): name is string => typeof name === "string") : [];
    for (const name of required) {
      if (!(name in value)) return invalidInput(`${path}.${name}`, "is required");
    }
    if (schema.additionalProperties === false && properties !== undefined) {
      for (const name of Object.keys(value)) {
        if (!(name in properties)) return invalidInput(`${path}.${name}`, "is not allowed");
      }
    }
    if (properties !== undefined) {
      for (const [name, child] of Object.entries(properties)) {
        if (!(name in value) || !isJsonObject(child)) continue;
        const problem = validateSchema(value[name], child, `${path}.${name}`);
        if (problem !== undefined) return problem;
      }
    }
  }
  return undefined;
}

function invalidInput(path: string, reason: string): InputValidationFailure {
  return {
    ok: false,
    diagnostics: [{
      severity: "error",
      code: "INVALID_INPUT",
      message: `Operation input ${reason}.`,
      path,
    }],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return value !== undefined && value !== null && typeof value === "object" && !Array.isArray(value);
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item));
  if (!isRecord(value)) return false;
  return Object.values(value).every((item) => isJsonValue(item));
}

function stringifyScalar(value: JsonValue): string {
  if (typeof value === "string") return value;
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  throw new Error("Validated API parameter was not a scalar.");
}
