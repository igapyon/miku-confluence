import type { ArticleAttachmentManifestEntry } from "../../core/markdown/article-attachment-contract.js";
import { prepareArticleAttachmentUploadRequest, type PreparedArticleAttachmentUploadRequest } from "../../core/markdown/article-attachment-upload.js";
import { preflightArticleAttachment, verifyArticleAttachmentReadback } from "../../core/markdown/article-attachment-readback.js";
import type { ApiExecutionEnvelope, Diagnostic } from "../../core/types.js";

export interface ArticleCreateOrchestrationPlan {
  readonly attachments: readonly { readonly bytes: Uint8Array; readonly entry: ArticleAttachmentManifestEntry }[];
  readonly candidateStorage: string;
  readonly parentPageId: string;
  readonly spaceId: string;
  readonly title: string;
}

export interface ArticleCreateOrchestrationPort {
  createPage(input: unknown): Promise<ApiExecutionEnvelope>;
  getPageAttachments(pageId: string): Promise<ApiExecutionEnvelope>;
  getPageById(pageId: string): Promise<ApiExecutionEnvelope>;
  uploadAttachment(request: PreparedArticleAttachmentUploadRequest): Promise<{ readonly diagnostics: readonly Diagnostic[]; readonly success: boolean }>;
}

export interface ArticleCreateOrchestrationResult {
  readonly createdPageId?: string;
  readonly diagnostics: readonly Diagnostic[];
  readonly outcome: "created" | "partial" | "unresolved";
  readonly requestCount: number;
  readonly uploadedAttachments: readonly { readonly attachmentId: string; readonly attachmentFilename: string }[];
}

/**
 * Execute the one-shot remote sequence after a later apply boundary has
 * verified an immutable article plan. It owns no filesystem or permission
 * checks, performs no retry or rollback, and is deliberately fake-port ready.
 */
export async function orchestrateArticleCreate(
  plan: ArticleCreateOrchestrationPlan,
  port: ArticleCreateOrchestrationPort,
): Promise<ArticleCreateOrchestrationResult> {
  let requestCount = 0;
  const uploadedAttachments: Array<{ readonly attachmentId: string; readonly attachmentFilename: string }> = [];
  const created = await port.createPage({
    body: {
      spaceId: plan.spaceId,
      parentId: plan.parentPageId,
      status: "current",
      title: plan.title,
      body: { representation: "storage", value: plan.candidateStorage },
    },
  });
  requestCount += 1;
  if (!created.success) return unresolved(requestCount, [], apiDiagnostics("ARTICLE_CREATE_REQUEST_FAILED", "The page create request did not return success and was not retried.", created.diagnostics));
  const pageId = createdPageId(created);
  if (pageId === undefined) return unresolved(requestCount, [], [error("ARTICLE_CREATE_RESPONSE_INVALID", "The successful page create response did not contain a decimal page ID.")]);

  const initialPage = await port.getPageById(pageId);
  requestCount += 1;
  const initialVerification = verifyPage(initialPage, pageId, plan);
  if (initialVerification !== undefined) return partial(requestCount, pageId, uploadedAttachments, [initialVerification]);

  for (const attachment of plan.attachments) {
    const before = await port.getPageAttachments(pageId);
    requestCount += 1;
    if (!before.success) return partial(requestCount, pageId, uploadedAttachments, apiDiagnostics("ARTICLE_ATTACHMENT_PREFLIGHT_FAILED", "The page attachment preflight failed and was not retried.", before.diagnostics));
    const preflight = preflightArticleAttachment(pageId, attachment.entry, before.response?.body);
    if (preflight.ok === false) return partial(requestCount, pageId, uploadedAttachments, [error(preflight.problem.code, preflight.problem.message)]);

    const request = prepareArticleAttachmentUploadRequest(pageId, attachment.entry, attachment.bytes);
    if (request.ok === false) return partial(requestCount, pageId, uploadedAttachments, [error(request.problem.code, request.problem.message)]);
    const uploaded = await port.uploadAttachment(request.value);
    requestCount += 1;
    if (!uploaded.success) return partial(requestCount, pageId, uploadedAttachments, apiDiagnostics("ARTICLE_ATTACHMENT_UPLOAD_FAILED", "The attachment upload did not return success and was not retried.", uploaded.diagnostics));

    const after = await port.getPageAttachments(pageId);
    requestCount += 1;
    if (!after.success) return partial(requestCount, pageId, uploadedAttachments, apiDiagnostics("ARTICLE_ATTACHMENT_READBACK_FAILED", "The post-upload attachment read-back failed and was not retried.", after.diagnostics));
    const verified = verifyArticleAttachmentReadback(preflight.value, attachment.entry, after.response?.body);
    if (verified.ok === false) return partial(requestCount, pageId, uploadedAttachments, [error(verified.problem.code, verified.problem.message)]);
    uploadedAttachments.push({ attachmentId: verified.value.id, attachmentFilename: attachment.entry.attachmentFilename });
  }

  const finalPage = await port.getPageById(pageId);
  requestCount += 1;
  const finalVerification = verifyPage(finalPage, pageId, plan);
  if (finalVerification !== undefined) return partial(requestCount, pageId, uploadedAttachments, [finalVerification]);
  return { outcome: "created", createdPageId: pageId, requestCount, uploadedAttachments, diagnostics: [info("ARTICLE_POSTCONDITION_VERIFIED", "The created page and every reviewed attachment passed read-back verification.", pageId)] };
}

function verifyPage(envelope: ApiExecutionEnvelope, pageId: string, plan: ArticleCreateOrchestrationPlan): Diagnostic | undefined {
  if (!envelope.success) return error("ARTICLE_PAGE_READBACK_FAILED", "The created page could not be re-read.", pageId);
  const body = envelope.response?.body;
  if (!record(body) || body.id !== pageId || body.title !== plan.title || body.status !== "current" || !record(body.body) || !record(body.body.storage) || body.body.storage.value !== plan.candidateStorage) {
    return error("ARTICLE_PAGE_READBACK_MISMATCH", "The page read-back did not preserve the reviewed title, current status, and candidate Storage exactly.", pageId);
  }
  return undefined;
}

function createdPageId(envelope: ApiExecutionEnvelope): string | undefined {
  const body = envelope.response?.body;
  return record(body) && decimalId(body.id) ? body.id : undefined;
}

function partial(requestCount: number, pageId: string, uploadedAttachments: readonly { readonly attachmentId: string; readonly attachmentFilename: string }[], diagnostics: readonly Diagnostic[]): ArticleCreateOrchestrationResult {
  return { outcome: "partial", createdPageId: pageId, requestCount, uploadedAttachments, diagnostics };
}

function unresolved(requestCount: number, uploadedAttachments: readonly { readonly attachmentId: string; readonly attachmentFilename: string }[], diagnostics: readonly Diagnostic[]): ArticleCreateOrchestrationResult {
  return { outcome: "unresolved", requestCount, uploadedAttachments, diagnostics };
}

function apiDiagnostics(code: string, message: string, diagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
  return [error(code, message), ...diagnostics];
}

function error(code: string, message: string, pageId?: string): Diagnostic {
  return { severity: "error", code, message, ...(pageId === undefined ? {} : { pageId }) };
}

function info(code: string, message: string, pageId: string): Diagnostic {
  return { severity: "info", code, message, pageId };
}

function decimalId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]+$/u.test(value);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
