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
        PageSortOrder: { type: "string", enum: ["id"] },
        BlogPostSortOrder: { type: "string", enum: ["id"] },
        CustomContentSortOrder: { type: "string", enum: ["id"] },
        SpaceSortOrder: { type: "string", enum: ["id"] },
        LabelSortOrder: { type: "string", enum: ["name"] },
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
      "/attachments/{id}/labels": {
        get: {
          operationId: "getAttachmentLabels",
          summary: "attachment labels",
          security: [{ oAuthDefinitions: ["read:attachment:confluence"] }],
          parameters: [{ in: "query", name: "sort", schema: { type: "string", items: { $ref: "#/components/schemas/LabelSortOrder" } } }],
        },
      },
      "/pages/{id}/children": { get: { operationId: "getChildPages", summary: "deprecated children", security: readSecurity, deprecated: true, parameters: [] } },
      "/custom-content": {
        get: {
          operationId: "getCustomContentByType",
          summary: "custom content",
          security: [{ oAuthDefinitions: ["read:custom-content:confluence"] }],
          parameters: [
            { in: "query", name: "type", required: true, schema: { type: "string" } },
            { in: "query", name: "id", schema: { type: "array", items: { type: "integer", format: "int64" } } },
            { in: "query", name: "sort", schema: { $ref: "#/components/schemas/CustomContentSortOrder" } },
          ],
        },
      },
      "/custom-content/{id}": {
        get: {
          operationId: "getCustomContentById",
          summary: "custom content by id",
          security: [{ oAuthDefinitions: ["read:custom-content:confluence"] }],
          parameters: [{ in: "path", name: "id", required: true, schema: { type: "integer", format: "int64" } }],
        },
      },
      "/blogposts": {
        get: {
          operationId: "getBlogPosts",
          summary: "blog posts",
          security: readSecurity,
          parameters: [
            { in: "query", name: "id", schema: { type: "array", items: { type: "integer", format: "int64" } } },
            { in: "query", name: "sort", schema: { $ref: "#/components/schemas/BlogPostSortOrder" } },
          ],
        },
      },
      "/blogposts/{id}": {
        get: {
          operationId: "getBlogPostById",
          summary: "blog post",
          security: readSecurity,
          parameters: [{ in: "path", name: "id", required: true, schema: { type: "integer", format: "int64" } }],
        },
      },
      "/blogposts/{id}/labels": {
        get: {
          operationId: "getBlogPostLabels",
          summary: "blog post labels",
          security: readSecurity,
          parameters: [{ in: "query", name: "sort", schema: { type: "string", items: { $ref: "#/components/schemas/LabelSortOrder" } } }],
        },
      },
      "/pages": {
        get: {
          operationId: "getPages",
          summary: "pages",
          security: readSecurity,
          parameters: [
            { in: "query", name: "id", schema: { type: "array", items: { type: "integer", format: "int64" } } },
            { in: "query", name: "sort", schema: { $ref: "#/components/schemas/PageSortOrder" } },
          ],
        },
      },
      "/spaces": {
        get: {
          operationId: "getSpaces",
          summary: "spaces",
          security: [{ oAuthDefinitions: ["read:space:confluence"] }],
          parameters: [
            { in: "query", name: "ids", schema: { type: "array", items: { type: "integer", format: "int64" } } },
            { in: "query", name: "sort", schema: { $ref: "#/components/schemas/SpaceSortOrder" } },
          ],
        },
      },
      "/spaces/{id}": {
        get: {
          operationId: "getSpaceById",
          summary: "space",
          security: [{ oAuthDefinitions: ["read:space:confluence"] }],
          parameters: [{ in: "path", name: "id", required: true, schema: { type: "integer", format: "int64" } }],
        },
      },
      "/spaces/{id}/pages": {
        get: {
          operationId: "getPagesInSpace",
          summary: "space pages",
          security: readSecurity,
          parameters: [{ in: "path", name: "id", required: true, schema: { type: "integer", format: "int64" } }],
        },
      },
      "/labels": {
        get: {
          operationId: "getLabels",
          summary: "labels",
          security: [{ oAuthDefinitions: ["read:label:confluence"] }],
          parameters: [
            { in: "query", name: "label-id", schema: { type: "array", items: { type: "integer", format: "int64" } } },
            { in: "query", name: "sort", schema: { type: "string", items: { $ref: "#/components/schemas/LabelSortOrder" } } },
          ],
        },
      },
      "/labels/{id}/pages": {
        get: {
          operationId: "getLabelPages",
          summary: "label pages",
          security: readSecurity,
          parameters: [{ in: "path", name: "id", required: true, schema: { type: "integer", format: "int64" } }],
        },
      },
      "/labels/{id}/attachments": {
        get: {
          operationId: "getLabelAttachments",
          summary: "label attachments",
          security: [{ oAuthDefinitions: ["read:attachment:confluence"] }],
          parameters: [],
        },
      },
      "/labels/{id}/blogposts": {
        get: {
          operationId: "getLabelBlogPosts",
          summary: "label blog posts",
          security: readSecurity,
          parameters: [],
        },
      },
      "/pages/{id}/labels": {
        get: {
          operationId: "getPageLabels",
          summary: "page labels",
          security: readSecurity,
          parameters: [{ in: "query", name: "sort", schema: { type: "string", items: { $ref: "#/components/schemas/LabelSortOrder" } } }],
        },
      },
      "/spaces/{id}/labels": {
        get: {
          operationId: "getSpaceLabels",
          summary: "space labels",
          security: [{ oAuthDefinitions: ["read:space:confluence"] }],
          parameters: [{ in: "query", name: "sort", schema: { type: "string", items: { $ref: "#/components/schemas/LabelSortOrder" } } }],
        },
      },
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
    expect(original.operations.map((operation) => operation.operationName)).toContain("api.v2.getPageLabels");
    expect(original.operations.map((operation) => operation.operationName)).toContain("api.v2.getAttachmentLabels");
    expect(original.operations.map((operation) => operation.operationName)).toContain("api.v2.getBlogPosts");
    expect(original.operations.map((operation) => operation.operationName)).toContain("api.v2.getBlogPostLabels");
    expect(original.operations.map((operation) => operation.operationName)).toContain("api.v2.getCustomContentByType");
    expect(original.operations.find((operation) => operation.operationId === "getPageDirectChildren")?.parameters[0]?.effectiveSchema).toEqual({
      type: "string",
      enum: ["child-position"],
    });
    expect(original.operations.find((operation) => operation.operationId === "getPages")?.parameters[0]?.effectiveSchema).toEqual({
      type: "array",
      items: { type: "string", pattern: "^[0-9]+$" },
    });
    expect(original.operations.find((operation) => operation.operationId === "getLabels")?.parameters[0]?.effectiveSchema).toEqual({
      type: "array",
      items: { type: "string", pattern: "^[0-9]+$" },
    });
    expect(original.operations.find((operation) => operation.operationId === "getLabels")?.parameters[1]?.effectiveSchema).toEqual({
      type: "string",
      enum: ["name"],
    });
    expect(original.operations.find((operation) => operation.operationId === "getSpaceLabels")?.parameters[0]?.effectiveSchema).toEqual({
      type: "string",
      enum: ["name"],
    });
    expect(original.operations.find((operation) => operation.operationId === "getAttachmentLabels")?.parameters[0]?.effectiveSchema).toEqual({
      type: "string",
      enum: ["name"],
    });
    expect(original.operations.find((operation) => operation.operationId === "getBlogPostLabels")?.parameters[0]?.effectiveSchema).toEqual({
      type: "string",
      enum: ["name"],
    });
    expect(originalText).not.toBe(changedText);
  });
});
