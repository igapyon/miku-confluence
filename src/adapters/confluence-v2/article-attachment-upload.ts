import type { ConfluenceAccessContext } from "./access-context.js";
import type { FetchLike } from "./http-client.js";
import type { PreparedArticleAttachmentUploadRequest } from "../../core/markdown/article-attachment-upload.js";
import type { Diagnostic } from "../../core/types.js";

export interface ArticleAttachmentUploadDependencies {
  readonly fetch: FetchLike;
  readonly requestTimeoutMs?: number;
}

export interface ArticleAttachmentUploadResult {
  readonly diagnostics: readonly Diagnostic[];
  readonly success: boolean;
}

const defaultRequestTimeoutMs = 30000;
const maximumRequestTimeoutMs = 300000;

/**
 * Send exactly one reviewed v1 multipart create request. This adapter is only
 * reachable from the article apply workflow; it never retries or follows
 * redirects, and deliberately leaves Content-Type unset so fetch supplies its
 * FormData boundary.
 */
export async function uploadArticleAttachment(
  context: ConfluenceAccessContext,
  request: PreparedArticleAttachmentUploadRequest,
  dependencies: ArticleAttachmentUploadDependencies,
): Promise<ArticleAttachmentUploadResult> {
  if (!context.allowedPermissions.has("UPDATE")) return failure("PERMISSION_REQUIRED", "The configured local permission set does not allow article attachment upload.");
  const timeout = normalizeTimeout(dependencies.requestTimeoutMs);
  if (timeout === undefined) return failure("INVALID_INPUT", "requestTimeoutMs must be an integer between 1 and 300000.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await dependencies.fetch(new URL(request.relativePath, context.apiBaseUrl), {
      method: request.method,
      headers: { ...request.headers, authorization: context.authorization },
      body: request.body,
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.ok) return { success: true, diagnostics: [] };
    return failure(statusCode(response.status), statusMessage(response.status), response.status);
  } catch {
    if (controller.signal.aborted) return failure("TIMEOUT", "The article attachment upload timed out.", undefined, true);
    return failure("NETWORK_ERROR", "The article attachment upload could not be completed.", undefined, true);
  } finally {
    clearTimeout(timer);
  }
}

function normalizeTimeout(value: number | undefined): number | undefined {
  if (value === undefined) return defaultRequestTimeoutMs;
  return Number.isInteger(value) && value >= 1 && value <= maximumRequestTimeoutMs ? value : undefined;
}

function statusCode(status: number): "ACCESS_PERMISSION_REQUIRED" | "ARTICLE_ATTACHMENT_UPLOAD_HTTP_ERROR" | "AUTHENTICATION_ERROR" {
  if (status === 401) return "AUTHENTICATION_ERROR";
  if (status === 403) return "ACCESS_PERMISSION_REQUIRED";
  return "ARTICLE_ATTACHMENT_UPLOAD_HTTP_ERROR";
}

function statusMessage(status: number): string {
  if (status === 401) return "Confluence API authentication failed during article attachment upload.";
  if (status === 403) return "Confluence API permission was denied during article attachment upload.";
  return "Confluence API rejected the article attachment upload.";
}

function failure(code: string, message: string, httpStatus?: number, retryable = false): ArticleAttachmentUploadResult {
  return { success: false, diagnostics: [{ severity: "error", code, message, operation: "article.apply-confluence-create", ...(httpStatus === undefined ? {} : { httpStatus }), retryable }] };
}
