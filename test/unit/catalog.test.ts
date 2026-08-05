import { describe, expect, it } from "vitest";
import { confluenceV2OpenApiSource } from "../../src/generated/confluence-v2-operations.js";
import { describeOperation, listOperations } from "../../src/product.js";

describe("operation catalog", () => {
  it("lists reviewed API and workflow entries in deterministic order", () => {
    const result = listOperations();
    const names = result.operations.map((entry) => entry.name);

    expect(result.schemaVersion).toBe(1);
    expect(names).toEqual([
      "api.v2.createPage",
      "api.v2.getAttachmentById",
      "api.v2.getAttachmentLabels",
      "api.v2.getBlogPostById",
      "api.v2.getBlogPostLabels",
      "api.v2.getBlogPosts",
      "api.v2.getChildPages",
      "api.v2.getCustomContentById",
      "api.v2.getCustomContentByType",
      "api.v2.getLabelAttachments",
      "api.v2.getLabelBlogPosts",
      "api.v2.getLabelPages",
      "api.v2.getLabels",
      "api.v2.getPageAttachments",
      "api.v2.getPageById",
      "api.v2.getPageDirectChildren",
      "api.v2.getPageLabels",
      "api.v2.getPages",
      "api.v2.getPagesInSpace",
      "api.v2.getSpaceById",
      "api.v2.getSpaceLabels",
      "api.v2.getSpaces",
      "api.v2.updatePage",
      "article.apply-confluence-create",
      "article.prepare-confluence-create",
      "page.apply-markdown-create",
      "page.apply-markdown-update",
      "page.export-subtree",
      "page.inspect-markdown-preservation",
      "page.prepare-markdown-create",
      "page.prepare-markdown-update",
      "snapshot.apply-import",
      "snapshot.export-markdown",
      "snapshot.prepare-import",
    ]);
    expect(result.operations.filter((entry) => entry.kind === "api" && entry.name !== "api.v2.getChildPages").every((entry) => entry.executable)).toBe(true);
    expect(result.operations.find((entry) => entry.name === "page.export-subtree")?.executable).toBe(true);
    expect(result.operations.find((entry) => entry.name === "article.prepare-confluence-create")).toMatchObject({
      executable: true,
      mutationClass: "read",
      requiredPermission: "READ",
      requiresConfirmation: false,
    });
    expect(result.operations.find((entry) => entry.name === "article.apply-confluence-create")).toMatchObject({
      executable: true,
      mutationClass: "create",
      requiredPermission: "CREATE",
      requiresConfirmation: true,
    });
    expect(result.operations.find((entry) => entry.name === "page.prepare-markdown-update")?.executable).toBe(true);
    expect(result.operations.find((entry) => entry.name === "page.inspect-markdown-preservation")).toMatchObject({
      executable: true,
      mutationClass: "read",
      requiredPermission: "READ",
      requiresConfirmation: false,
    });
    expect(result.operations.find((entry) => entry.name === "page.prepare-markdown-create")?.executable).toBe(true);
    expect(result.operations.find((entry) => entry.name === "page.apply-markdown-create")).toMatchObject({
      executable: true,
      mutationClass: "create",
      requiredPermission: "CREATE",
      requiresConfirmation: true,
    });
    expect(result.operations.find((entry) => entry.name === "page.apply-markdown-update")).toMatchObject({
      executable: true,
      mutationClass: "update",
      requiredPermission: "UPDATE",
      requiresConfirmation: true,
    });
    expect(result.operations.find((entry) => entry.name === "snapshot.export-markdown")?.executable).toBe(true);
    expect(result.operations.find((entry) => entry.name === "snapshot.prepare-import")).toMatchObject({
      executable: true,
      mutationClass: "read",
      requiredPermission: "READ",
      requiresConfirmation: false,
    });
    expect(result.operations.find((entry) => entry.name === "snapshot.apply-import")).toMatchObject({
      executable: true,
      mutationClass: "create",
      requiredPermission: "CREATE",
      requiresConfirmation: true,
    });
    expect(result.operations.find((entry) => entry.name === "api.v2.updatePage")).toMatchObject({
      executable: true,
      mutationClass: "update",
      requiredPermission: "UPDATE",
      requiresConfirmation: true,
    });
    expect(result.operations.find((entry) => entry.name === "api.v2.createPage")).toMatchObject({
      executable: true,
      mutationClass: "create",
      requiredPermission: "CREATE",
      requiresConfirmation: true,
    });
    expect(result.operations.find((entry) => entry.name === "api.v2.getChildPages")?.coverage).toBe("excluded");
  });

  it("keeps source and local ID schemas visible in an API description", () => {
    const operation = describeOperation("api.v2.getPageById");

    expect(operation?.kind).toBe("api");
    expect(operation?.coverage).toBe("implemented");
    expect(operation?.api).toMatchObject({
      operationId: "getPageById",
      method: "GET",
      pathTemplate: "/pages/{id}",
      scopes: ["read:page:confluence"],
      deprecated: false,
      experimental: false,
    });

    const inputSchema = operation?.inputSchema as { properties?: { path?: { properties?: { id?: unknown } } } };
    expect(inputSchema.properties?.path?.properties?.id).toEqual({ type: "string", pattern: "^[0-9]+$" });
    expect(operation?.sourceParameters?.find((parameter) => parameter.name === "id")?.sourceSchema).toEqual({
      format: "int64",
      type: "integer",
    });
  });

  it("pins the checked official OpenAPI provenance", () => {
    expect(confluenceV2OpenApiSource).toMatchObject({
      infoVersion: "2.0.0",
      openApiVersion: "3.0.3",
      retrievedAt: "2026-08-04T00:14:54.111Z",
      sha256: "c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5",
      serverTemplate: "https://{your-domain}/wiki/api/v2",
    });
  });
});
