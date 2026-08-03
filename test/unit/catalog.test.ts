import { describe, expect, it } from "vitest";
import { confluenceV2OpenApiSource } from "../../src/generated/confluence-v2-operations.js";
import { describeOperation, listOperations } from "../../src/product.js";

describe("operation catalog", () => {
  it("lists reviewed API and workflow entries in deterministic order", () => {
    const result = listOperations();
    const names = result.operations.map((entry) => entry.name);

    expect(result.schemaVersion).toBe(1);
    expect(names).toEqual([
      "api.v2.getAttachmentById",
      "api.v2.getChildPages",
      "api.v2.getPageAttachments",
      "api.v2.getPageById",
      "api.v2.getPageDirectChildren",
      "page.export-subtree",
    ]);
    expect(result.operations.filter((entry) => entry.kind === "api" && entry.name !== "api.v2.getChildPages").every((entry) => entry.executable)).toBe(true);
    expect(result.operations.find((entry) => entry.name === "page.export-subtree")?.executable).toBe(true);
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
      retrievedAt: "2026-08-03T13:38:49Z",
      sha256: "c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5",
      serverTemplate: "https://{your-domain}/wiki/api/v2",
    });
  });
});
