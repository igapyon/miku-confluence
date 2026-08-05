import { describe, expect, it } from "vitest";
import { orchestrateArticleCreate, type ArticleCreateOrchestrationPort } from "../../src/adapters/filesystem/article-create-orchestration.js";
import type { ArticleAttachmentManifestEntry } from "../../src/core/markdown/article-attachment-contract.js";
import { sha256 } from "../../src/core/markdown/markdown-storage-profile.js";
import type { ApiExecutionEnvelope } from "../../src/core/types.js";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const storage = '<ac:image><ri:attachment ri:filename="diagram.png" /></ac:image>';
const entry: ArticleAttachmentManifestEntry = { attachmentFilename: "diagram.png", normalizedRelativePath: "diagram.png", mediaType: "image/png", byteLength: png.length, sha256: sha256(png), plannedStorageReference: storage, sourceLocations: ["$.body.images[0]"] };
const plan = { spaceId: "10", parentPageId: "20", title: "Article", candidateStorage: storage, attachments: [{ entry, bytes: png }] };

describe("article create fake orchestration", () => {
  it("creates, preflights, uploads once, reads back, and verifies the page", async () => {
    const calls: string[] = [];
    let attachmentReads = 0;
    const port: ArticleCreateOrchestrationPort = {
      createPage: async (input) => { calls.push("POST-page"); expect(input).toMatchObject({ body: { spaceId: "10", parentId: "20", title: "Article", body: { value: storage } } }); return pageCreate(); },
      getPageById: async () => { calls.push("GET-page"); return pageGet(); },
      getPageAttachments: async () => { calls.push("GET-attachments"); attachmentReads += 1; return attachmentList(attachmentReads === 1 ? [] : [{ id: "99", title: "diagram.png", mediaType: "image/png", status: "current" }]); },
      uploadAttachment: async (request) => { calls.push("POST-attachment"); expect(request.relativePath).toBe("/wiki/rest/api/content/30/child/attachment"); return { success: true, diagnostics: [] }; },
    };

    await expect(orchestrateArticleCreate(plan, port)).resolves.toMatchObject({ outcome: "created", createdPageId: "30", requestCount: 6, uploadedAttachments: [{ attachmentId: "99", attachmentFilename: "diagram.png" }], diagnostics: [{ code: "ARTICLE_POSTCONDITION_VERIFIED" }] });
    expect(calls).toEqual(["POST-page", "GET-page", "GET-attachments", "POST-attachment", "GET-attachments", "GET-page"]);
  });

  it("stops as partial without retrying after a duplicate preflight", async () => {
    let uploadCalls = 0;
    const port: ArticleCreateOrchestrationPort = {
      createPage: async () => pageCreate(),
      getPageById: async () => pageGet(),
      getPageAttachments: async () => attachmentList([{ id: "98", title: "diagram.png", mediaType: "image/png", status: "current" }]),
      uploadAttachment: async () => { uploadCalls += 1; return { success: true, diagnostics: [] }; },
    };

    await expect(orchestrateArticleCreate(plan, port)).resolves.toMatchObject({ outcome: "partial", createdPageId: "30", requestCount: 3, diagnostics: [{ code: "ARTICLE_ATTACHMENT_DUPLICATE" }] });
    expect(uploadCalls).toBe(0);
  });

  it("records partial progress without retrying when upload read-back diverges", async () => {
    let attachmentReads = 0;
    const port: ArticleCreateOrchestrationPort = {
      createPage: async () => pageCreate(),
      getPageById: async () => pageGet(),
      getPageAttachments: async () => { attachmentReads += 1; return attachmentList(attachmentReads === 1 ? [] : [{ id: "99", title: "diagram.png", mediaType: "image/jpeg", status: "current" }]); },
      uploadAttachment: async () => ({ success: true, diagnostics: [] }),
    };

    await expect(orchestrateArticleCreate(plan, port)).resolves.toMatchObject({ outcome: "partial", createdPageId: "30", requestCount: 5, uploadedAttachments: [], diagnostics: [{ code: "ARTICLE_ATTACHMENT_READBACK_MISMATCH" }] });
  });
});

function pageCreate(): ApiExecutionEnvelope {
  return { schemaVersion: 1, kind: "api", operation: "api.v2.createPage", api: { version: "v2", operationId: "createPage", method: "POST", pathTemplate: "/pages" }, success: true, response: { status: 200, headers: {}, body: { id: "30" } }, diagnostics: [] };
}

function pageGet(): ApiExecutionEnvelope {
  return { schemaVersion: 1, kind: "api", operation: "api.v2.getPageById", api: { version: "v2", operationId: "getPageById", method: "GET", pathTemplate: "/pages/{id}" }, success: true, response: { status: 200, headers: {}, body: { id: "30", title: "Article", status: "current", body: { storage: { value: storage } } } }, diagnostics: [] };
}

function attachmentList(results: unknown[]): ApiExecutionEnvelope {
  return { schemaVersion: 1, kind: "api", operation: "api.v2.getPageAttachments", api: { version: "v2", operationId: "getPageAttachments", method: "GET", pathTemplate: "/pages/{id}/attachments" }, success: true, response: { status: 200, headers: {}, body: { results } }, diagnostics: [] };
}
