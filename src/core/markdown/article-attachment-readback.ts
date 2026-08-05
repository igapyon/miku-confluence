import type { ArticleAttachmentManifestEntry } from "./article-attachment-contract.js";

export interface ArticleAttachmentRemoteRecord {
  readonly id: string;
  readonly mediaType: string;
  readonly title: string;
}

export interface ArticleAttachmentPreflight {
  readonly existingAttachmentIds: readonly string[];
  readonly pageId: string;
}

export type ArticleAttachmentReadbackResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: { readonly code: "ARTICLE_ATTACHMENT_DUPLICATE" | "ARTICLE_ATTACHMENT_READBACK_INVALID" | "ARTICLE_ATTACHMENT_READBACK_MISMATCH"; readonly message: string } };

/**
 * Validate the minimal v2 attachment-list shape used by guarded article apply.
 * Only current attachment records are accepted as a preflight baseline.
 */
export function preflightArticleAttachment(
  pageId: string,
  entry: ArticleAttachmentManifestEntry,
  responseBody: unknown,
): ArticleAttachmentReadbackResult<ArticleAttachmentPreflight> {
  if (!decimalId(pageId)) return invalid("The attachment preflight requires a decimal page ID.");
  const records = attachmentRecords(responseBody);
  if (records.ok === false) return records;
  const duplicate = records.value.filter((record) => record.title === entry.attachmentFilename);
  if (duplicate.length > 0) {
    return { ok: false, problem: { code: "ARTICLE_ATTACHMENT_DUPLICATE", message: "The target page already has an attachment with the reviewed filename." } };
  }
  return { ok: true, value: { pageId, existingAttachmentIds: records.value.map((record) => record.id) } };
}

/**
 * The post-upload list must contain exactly one new current record with the
 * reviewed filename and media type. A list-only check never assumes an upload
 * response body is authoritative.
 */
export function verifyArticleAttachmentReadback(
  preflight: ArticleAttachmentPreflight,
  entry: ArticleAttachmentManifestEntry,
  responseBody: unknown,
): ArticleAttachmentReadbackResult<ArticleAttachmentRemoteRecord> {
  const records = attachmentRecords(responseBody);
  if (records.ok === false) return records;
  const known = new Set(preflight.existingAttachmentIds);
  const matches = records.value.filter((record) => !known.has(record.id) && record.title === entry.attachmentFilename && record.mediaType === entry.mediaType);
  if (matches.length !== 1) {
    return { ok: false, problem: { code: "ARTICLE_ATTACHMENT_READBACK_MISMATCH", message: "The post-upload attachment list did not contain exactly one new reviewed attachment." } };
  }
  return { ok: true, value: matches[0]! };
}

function attachmentRecords(value: unknown): ArticleAttachmentReadbackResult<readonly ArticleAttachmentRemoteRecord[]> {
  if (!record(value) || !Array.isArray(value.results)) return invalid("The v2 attachment list response is missing results.");
  const records: ArticleAttachmentRemoteRecord[] = [];
  for (const item of value.results) {
    if (!record(item) || !decimalId(item.id) || typeof item.title !== "string" || item.title.length === 0 || typeof item.mediaType !== "string" || item.mediaType.length === 0 || (item.status !== undefined && item.status !== "current")) {
      return invalid("The v2 attachment list response contains an invalid or non-current attachment record.");
    }
    records.push({ id: item.id, title: item.title, mediaType: item.mediaType });
  }
  return { ok: true, value: records };
}

function invalid(message: string): ArticleAttachmentReadbackResult<never> {
  return { ok: false, problem: { code: "ARTICLE_ATTACHMENT_READBACK_INVALID", message } };
}

function decimalId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]+$/u.test(value);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
