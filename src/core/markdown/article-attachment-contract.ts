import type { OpenApiSource } from "../types.js";

export const articleAttachmentManifestVersion = "miku-confluence.article-attachment-manifest/v2" as const;
export const articleAttachmentTransportContractVersion = "miku-confluence.article-attachment-transport/v1" as const;

export const articleAttachmentMaximumBytes = 10 * 1024 * 1024;
export const articleAttachmentMaximumCount = 16;
export const articleAttachmentMaximumTotalBytes = 25 * 1024 * 1024;

export type ArticleImageMediaType = "image/gif" | "image/jpeg" | "image/png" | "image/webp";

export interface ArticleAttachmentManifestEntry {
  readonly attachmentFilename: string;
  readonly byteLength: number;
  readonly mediaType: ArticleImageMediaType;
  readonly normalizedRelativePath: string;
  readonly plannedStorageReference: string;
  readonly sha256: string;
  readonly sourceLocations: readonly string[];
}

export interface ArticleAttachmentTransportContract {
  readonly apiEvidence: {
    readonly attachmentCreateDocumentationUrl: string;
    readonly attachmentCreateOpenApiUrl: string;
    readonly v2AttachmentWriteOperations: readonly string[];
    readonly v2Source: Pick<OpenApiSource, "sha256" | "url">;
  };
  readonly duplicatePolicy: "remote-preflight-reject-existing-filename";
  readonly postcondition: "v2-getPageAttachments-requires-exact-filename-media-type-and-new-attachment-id";
  readonly request: {
    readonly formParts: readonly ["file", "minorEdit"];
    readonly header: { readonly name: "x-atlassian-token"; readonly value: "nocheck" };
    readonly method: "POST";
    readonly pathTemplate: "/wiki/rest/api/content/{pageId}/child/attachment";
    readonly payload: "multipart/form-data";
  };
  readonly requiredPermission: "UPDATE";
  readonly safeguards: {
    readonly applyAvailable: false;
    readonly automaticRollback: false;
    readonly automaticRetry: false;
    readonly remotePreflightRequired: true;
  };
  readonly schemaVersion: typeof articleAttachmentTransportContractVersion;
  readonly status: "reviewed-v1-create-v2-readback" | "review-required-v2-write-operation-present";
}

interface V2OperationShape {
  readonly method: string;
  readonly operationName: string;
  readonly pathTemplate: string;
}

/**
 * Freeze the deliberately narrow bridge between the official v1 multipart
 * create endpoint and the repository's v2 attachment read-back metadata.
 * It never makes a request and refuses to silently adopt a future v2 writer.
 */
export function createArticleAttachmentTransportContract(
  v2Source: OpenApiSource,
  v2Operations: readonly V2OperationShape[],
): ArticleAttachmentTransportContract {
  const v2AttachmentWriteOperations = v2Operations
    .filter((operation) => operation.pathTemplate.includes("attachment") && (operation.method === "POST" || operation.method === "PUT"))
    .map((operation) => operation.operationName)
    .sort();
  return {
    schemaVersion: articleAttachmentTransportContractVersion,
    status: v2AttachmentWriteOperations.length === 0 ? "reviewed-v1-create-v2-readback" : "review-required-v2-write-operation-present",
    apiEvidence: {
      attachmentCreateDocumentationUrl: "https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content---attachments/",
      attachmentCreateOpenApiUrl: "https://dac-static.atlassian.com/cloud/confluence/swagger.v3.json",
      v2Source: { sha256: v2Source.sha256, url: v2Source.url },
      v2AttachmentWriteOperations,
    },
    request: {
      method: "POST",
      pathTemplate: "/wiki/rest/api/content/{pageId}/child/attachment",
      payload: "multipart/form-data",
      header: { name: "x-atlassian-token", value: "nocheck" },
      formParts: ["file", "minorEdit"],
    },
    requiredPermission: "UPDATE",
    duplicatePolicy: "remote-preflight-reject-existing-filename",
    postcondition: "v2-getPageAttachments-requires-exact-filename-media-type-and-new-attachment-id",
    safeguards: {
      applyAvailable: false,
      automaticRetry: false,
      automaticRollback: false,
      remotePreflightRequired: true,
    },
  };
}

export function articleImageMediaTypeForFilename(filename: string): ArticleImageMediaType | undefined {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return undefined;
  switch (filename.slice(dot + 1).toLowerCase()) {
    case "gif": return "image/gif";
    case "jpeg":
    case "jpg": return "image/jpeg";
    case "png": return "image/png";
    case "webp": return "image/webp";
    default: return undefined;
  }
}

export function plannedArticleImageStorageReference(attachmentFilename: string): string {
  return `<ac:image><ri:attachment ri:filename="${escapeXmlAttribute(attachmentFilename)}" /></ac:image>`;
}

function escapeXmlAttribute(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&apos;");
}
