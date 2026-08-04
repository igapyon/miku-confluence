import { parse } from "lossless-json";
import type { ConfluenceAccessContext } from "./access-context.js";
import type { PreparedApiRequest } from "./request-builder.js";
import type { ApiExecutionEnvelope, ApiResponseEnvelope, Diagnostic, OperationPolicy } from "../../core/types.js";

export type FetchLike = (input: URL | string, init?: RequestInit) => Promise<Response>;

export interface HttpExecutionDependencies {
  readonly fetch: FetchLike;
  readonly requestTimeoutMs?: number;
}

const defaultRequestTimeoutMs = 30000;
const maximumRequestTimeoutMs = 300000;

export async function executePreparedApiRequest(
  context: ConfluenceAccessContext,
  prepared: PreparedApiRequest,
  policy: OperationPolicy,
  dependencies: HttpExecutionDependencies,
): Promise<ApiExecutionEnvelope> {
  const timeout = normalizeTimeout(dependencies.requestTimeoutMs);
  if (timeout === undefined) return failure(prepared, [{
    severity: "error",
    code: "INVALID_INPUT",
    message: "requestTimeoutMs must be an integer between 1 and 300000.",
    path: "$.requestTimeoutMs",
  }]);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await dependencies.fetch(prepared.url, {
      method: prepared.method,
      headers: {
        accept: "application/json",
        ...(prepared.contentType === undefined ? {} : { "content-type": prepared.contentType }),
        authorization: context.authorization,
      },
      ...(prepared.body === undefined ? {} : { body: prepared.body }),
      redirect: "manual",
      signal: controller.signal,
    });
    const headers = safeResponseHeaders(response.headers, policy.safeResponseHeaders);
    const responseBody = await parseResponseBody(response);
    if (responseBody.ok === false) {
      return failure(prepared, [{
        severity: "error",
        code: "INVALID_API_RESPONSE",
        message: "Confluence API returned malformed JSON.",
        operation: prepared.operation.operationName,
        httpStatus: response.status,
        retryable: false,
      }], { status: response.status, headers, body: null });
    }

    const normalizedResponse: ApiResponseEnvelope = {
      status: response.status,
      headers,
      body: responseBody.value,
    };
    if (response.ok) return success(prepared, normalizedResponse);
    return failure(prepared, [httpFailureDiagnostic(prepared.operation.operationName, response.status)], normalizedResponse);
  } catch {
    if (controller.signal.aborted) {
      return failure(prepared, [{
        severity: "error",
        code: "TIMEOUT",
        message: "Confluence API request timed out.",
        operation: prepared.operation.operationName,
        retryable: true,
      }]);
    }
    return failure(prepared, [{
      severity: "error",
      code: "NETWORK_ERROR",
      message: "Confluence API request could not be completed.",
      operation: prepared.operation.operationName,
      retryable: true,
    }]);
  } finally {
    clearTimeout(timer);
  }
}

function normalizeTimeout(value: number | undefined): number | undefined {
  if (value === undefined) return defaultRequestTimeoutMs;
  if (!Number.isInteger(value) || value < 1 || value > maximumRequestTimeoutMs) return undefined;
  return value;
}

async function parseResponseBody(response: Response): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }> {
  if (response.status === 204) return { ok: true, value: null };
  const text = await response.text();
  if (text.length === 0) return { ok: true, value: null };
  try {
    return { ok: true, value: parse(text) };
  } catch {
    return { ok: false };
  }
}

function safeResponseHeaders(headers: Headers, allowlist: readonly string[]): Readonly<Record<string, string>> {
  const normalized: Record<string, string> = {};
  for (const rawName of allowlist) {
    const value = headers.get(rawName);
    if (value === null) continue;
    const outputName = safeHeaderName(rawName);
    if (outputName !== undefined) normalized[outputName] = value;
  }
  return normalized;
}

function safeHeaderName(rawName: string): string | undefined {
  switch (rawName.toLowerCase()) {
    case "link": return "link";
    case "retry-after": return "retryAfter";
    case "x-request-id": return "requestId";
    case "atl-traceid": return "atlTraceId";
    default: return undefined;
  }
}

function success(prepared: PreparedApiRequest, response: ApiResponseEnvelope): ApiExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation: prepared.operation.operationName,
    kind: "api",
    success: true,
    api: apiMetadata(prepared),
    response,
    diagnostics: [],
  };
}

function failure(prepared: PreparedApiRequest, diagnostics: readonly Diagnostic[], response?: ApiResponseEnvelope): ApiExecutionEnvelope {
  const base = {
    schemaVersion: 1 as const,
    operation: prepared.operation.operationName,
    kind: "api" as const,
    success: false,
    api: apiMetadata(prepared),
    diagnostics,
  };
  return response === undefined ? base : { ...base, response };
}

function apiMetadata(prepared: PreparedApiRequest): ApiExecutionEnvelope["api"] {
  return {
    version: "v2",
    operationId: prepared.operation.operationId,
    method: prepared.method,
    pathTemplate: prepared.operation.pathTemplate,
  };
}

function httpFailureDiagnostic(operation: string, status: number): Diagnostic {
  if (status === 401) {
    return {
      severity: "error",
      code: "AUTHENTICATION_ERROR",
      message: "Confluence API authentication failed.",
      operation,
      httpStatus: status,
      retryable: false,
    };
  }
  if (status === 403) {
    return {
      severity: "error",
      code: "ACCESS_PERMISSION_REQUIRED",
      message: "Confluence API permission was denied.",
      operation,
      httpStatus: status,
      retryable: false,
    };
  }
  return {
    severity: "error",
    code: "HTTP_ERROR",
    message: "Confluence API request failed.",
    operation,
    httpStatus: status,
    retryable: status === 429 || status >= 500,
  };
}
