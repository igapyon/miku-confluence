import { describe, expect, it } from "vitest";
import { normalizeOpenApiDocument, renderGeneratedOperations } from "../../scripts/update-confluence-openapi.mjs";

function sourceDocument(): Record<string, unknown> {
  const readSecurity = [{ oAuthDefinitions: ["read:page:confluence"] }];
  return {
    openapi: "3.0.3",
    info: { version: "2.0.0" },
    servers: [{ url: "https://{your-domain}/wiki/api/v2" }],
    components: {
      schemas: {
        ContentSortOrder: { type: "string", enum: ["child-position"] },
        ChildPageSortOrder: { type: "string", enum: ["child-position"] },
      },
    },
    paths: {
      "/pages/{id}": { get: { operationId: "getPageById", summary: "page", security: readSecurity, parameters: [] } },
      "/pages/{id}/direct-children": {
        get: {
          operationId: "getPageDirectChildren",
          summary: "children",
          security: [{ oAuthDefinitions: ["read:hierarchical-content:confluence"] }],
          parameters: [{ in: "query", name: "sort", schema: { type: "string", items: { $ref: "#/components/schemas/ContentSortOrder" } } }],
        },
      },
      "/pages/{id}/attachments": { get: { operationId: "getPageAttachments", summary: "attachments", security: [{ oAuthDefinitions: ["read:attachment:confluence"] }], parameters: [] } },
      "/attachments/{id}": { get: { operationId: "getAttachmentById", summary: "attachment", security: [{ oAuthDefinitions: ["read:attachment:confluence"] }], parameters: [] } },
      "/pages/{id}/children": { get: { operationId: "getChildPages", summary: "deprecated children", security: readSecurity, deprecated: true, parameters: [] } },
    },
  };
}

describe("OpenAPI generator", () => {
  it("normalizes the selected operations and makes source changes visible in generated output", () => {
    const source = { url: "https://example.invalid/openapi.json", retrievedAt: "2026-08-03T13:38:49Z", sha256: "a".repeat(64) };
    const original = normalizeOpenApiDocument(sourceDocument(), source);
    const originalText = renderGeneratedOperations(original);

    const changedDocument = sourceDocument();
    ((changedDocument.paths as Record<string, { get: { summary: string } }>)["/pages/{id}"].get.summary) = "changed page";
    const changedText = renderGeneratedOperations(normalizeOpenApiDocument(changedDocument, source));

    expect(original.operations.map((operation) => operation.operationName)).toContain("api.v2.getPageDirectChildren");
    expect(original.operations.find((operation) => operation.operationId === "getPageDirectChildren")?.parameters[0]?.effectiveSchema).toEqual({
      type: "string",
      enum: ["child-position"],
    });
    expect(originalText).not.toBe(changedText);
  });
});
