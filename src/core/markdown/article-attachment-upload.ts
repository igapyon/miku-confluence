import {
  articleAttachmentTransportContractVersion,
  articleImageMediaTypeForFilename,
  plannedArticleImageStorageReference,
  type ArticleAttachmentManifestEntry,
} from "./article-attachment-contract.js";
import { sha256 } from "./markdown-storage-profile.js";

export interface PreparedArticleAttachmentUploadRequest {
  readonly body: FormData;
  readonly headers: Readonly<Record<"accept" | "x-atlassian-token", string>>;
  readonly method: "POST";
  readonly relativePath: string;
  readonly requestContractVersion: typeof articleAttachmentTransportContractVersion;
}

export interface ArticleAttachmentUploadTransport {
  submit(request: PreparedArticleAttachmentUploadRequest): Promise<unknown>;
}

export type ArticleAttachmentUploadPreparation =
  | { readonly ok: true; readonly value: PreparedArticleAttachmentUploadRequest }
  | { readonly ok: false; readonly problem: { readonly code: "ARTICLE_ATTACHMENT_CONTRACT_INVALID" | "ARTICLE_ATTACHMENT_SOURCE_MISMATCH"; readonly message: string } };

/**
 * Assemble exactly one multipart request. This primitive is intentionally not
 * registered as an operation; guarded article apply owns permission checks,
 * duplicate preflight, attempt artifacts, and postcondition reads.
 */
export function prepareArticleAttachmentUploadRequest(
  pageId: string,
  entry: ArticleAttachmentManifestEntry,
  bytes: Uint8Array,
): ArticleAttachmentUploadPreparation {
  if (!/^[0-9]+$/u.test(pageId) || !validEntry(entry)) {
    return { ok: false, problem: { code: "ARTICLE_ATTACHMENT_CONTRACT_INVALID", message: "The attachment upload request must use a valid reviewed manifest entry and decimal page ID." } };
  }
  if (bytes.length !== entry.byteLength || sha256(bytes) !== entry.sha256) {
    return { ok: false, problem: { code: "ARTICLE_ATTACHMENT_SOURCE_MISMATCH", message: "The attachment bytes do not match the reviewed manifest entry." } };
  }
  const body = new FormData();
  body.set("file", new Blob([bytes], { type: entry.mediaType }), entry.attachmentFilename);
  body.set("minorEdit", "false");
  return {
    ok: true,
    value: {
      requestContractVersion: articleAttachmentTransportContractVersion,
      method: "POST",
      relativePath: `/wiki/rest/api/content/${encodeURIComponent(pageId)}/child/attachment`,
      headers: { accept: "application/json", "x-atlassian-token": "nocheck" },
      body,
    },
  };
}

/** The caller gets one delegation only; failures are deliberately not retried. */
export async function submitArticleAttachmentOnce(
  transport: ArticleAttachmentUploadTransport,
  request: PreparedArticleAttachmentUploadRequest,
): Promise<unknown> {
  return transport.submit(request);
}

function validEntry(entry: ArticleAttachmentManifestEntry): boolean {
  return entry.attachmentFilename.length > 0
    && articleImageMediaTypeForFilename(entry.attachmentFilename) === entry.mediaType
    && /^[a-f0-9]{64}$/u.test(entry.sha256)
    && Number.isSafeInteger(entry.byteLength)
    && entry.byteLength >= 0
    && entry.plannedStorageReference === plannedArticleImageStorageReference(entry.attachmentFilename)
    && entry.sourceLocations.length > 0;
}
