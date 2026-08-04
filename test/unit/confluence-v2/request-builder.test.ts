import { describe, expect, it } from "vitest";
import { createConfluenceAccessContext } from "../../../src/adapters/confluence-v2/access-context.js";
import { prepareApiRequest } from "../../../src/adapters/confluence-v2/request-builder.js";
import { confluenceV2Operations } from "../../../src/generated/confluence-v2-operations.js";

const contextResult = createConfluenceAccessContext({
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net/",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
});

if (contextResult.ok === false) throw new Error("test context must be valid");
const pageOperation = confluenceV2Operations.find((operation) => operation.operationId === "getPageById");
if (pageOperation === undefined) throw new Error("page operation must be generated");
const pagesOperation = confluenceV2Operations.find((operation) => operation.operationId === "getPages");
if (pagesOperation === undefined) throw new Error("pages operation must be generated");
const labelPagesOperation = confluenceV2Operations.find((operation) => operation.operationId === "getLabelPages");
if (labelPagesOperation === undefined) throw new Error("label pages operation must be generated");
const updatePageOperation = confluenceV2Operations.find((operation) => operation.operationId === "updatePage");
if (updatePageOperation === undefined) throw new Error("update page operation must be generated");
const createPageOperation = confluenceV2Operations.find((operation) => operation.operationId === "createPage");
if (createPageOperation === undefined) throw new Error("create page operation must be generated");

describe("API request preparation", () => {
  it("uses the registered path template and repeated query encoding", () => {
    const result = prepareApiRequest(contextResult.value, pageOperation, {
      path: { id: "123456789" },
      query: {
        "body-format": "storage",
        status: ["current", "archived"],
        "include-version": false,
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok === false) return;
    expect(result.value.url.origin).toBe("https://example.atlassian.net");
    expect(result.value.url.pathname).toBe("/wiki/api/v2/pages/123456789");
    expect(result.value.url.searchParams.getAll("status")).toEqual(["current", "archived"]);
    expect(result.value.url.searchParams.get("body-format")).toBe("storage");
    expect(result.value.url.searchParams.get("include-version")).toBe("false");
    expect(result.value.relativePath).toContain("/wiki/api/v2/pages/123456789?");
  });

  it("rejects arbitrary locations, unknown parameters, and unsafe page identifiers", () => {
    const unknownParameter = prepareApiRequest(contextResult.value, pageOperation, {
      path: { id: "123" },
      query: { arbitrary: "value" },
    });
    const unsafeId = prepareApiRequest(contextResult.value, pageOperation, {
      path: { id: "123/../../other" },
    });
    const arbitraryHeader = prepareApiRequest(contextResult.value, pageOperation, {
      path: { id: "123" },
      headers: { authorization: "other" },
    });

    expect(unknownParameter.ok).toBe(false);
    expect(unsafeId.ok).toBe(false);
    expect(arbitraryHeader.ok).toBe(false);
    if (unsafeId.ok === true) return;
    expect(unsafeId.diagnostics[0]).toMatchObject({ code: "INVALID_INPUT", path: "$.path.id" });
  });

  it("keeps OpenAPI int64 filter arrays as decimal strings and enforces their item limit", () => {
    const preciseIds = prepareApiRequest(contextResult.value, pagesOperation, {
      query: { id: ["9007199254740993", "9007199254740995"] },
    });
    const tooManyIds = prepareApiRequest(contextResult.value, pagesOperation, {
      query: { id: Array.from({ length: 251 }, () => "100") },
    });

    expect(preciseIds.ok).toBe(true);
    if (preciseIds.ok === true) {
      expect(preciseIds.value.url.searchParams.getAll("id")).toEqual(["9007199254740993", "9007199254740995"]);
    }
    expect(tooManyIds.ok).toBe(false);
    if (tooManyIds.ok === false) expect(tooManyIds.diagnostics[0]).toMatchObject({ code: "INVALID_INPUT", path: "$.query.id" });
  });

  it("validates label-page int64 filters and maximum array length", () => {
    const preciseSpaceIds = prepareApiRequest(contextResult.value, labelPagesOperation, {
      path: { id: "10" },
      query: { "space-id": ["9007199254740993"], sort: "title" },
    });
    const tooManySpaceIds = prepareApiRequest(contextResult.value, labelPagesOperation, {
      path: { id: "10" },
      query: { "space-id": Array.from({ length: 101 }, () => "100") },
    });

    expect(preciseSpaceIds.ok).toBe(true);
    if (preciseSpaceIds.ok === true) {
      expect(preciseSpaceIds.value.url.searchParams.get("space-id")).toBe("9007199254740993");
    }
    expect(tooManySpaceIds.ok).toBe(false);
    if (tooManySpaceIds.ok === false) expect(tooManySpaceIds.diagnostics[0]).toMatchObject({ code: "INVALID_INPUT", path: "$.query.space-id" });
  });

  it("serializes the registered JSON request body without allowing arbitrary headers", () => {
    const body = {
      id: "123",
      status: "current",
      title: "Updated page",
      body: { representation: "storage", value: "<p>Candidate body</p>" },
      version: { number: 2 },
    };
    const result = prepareApiRequest(contextResult.value, updatePageOperation, { path: { id: "123" }, body });
    const missingRequired = prepareApiRequest(contextResult.value, updatePageOperation, {
      path: { id: "123" },
      body: { id: "123", status: "current", body: { representation: "storage", value: "<p>Candidate body</p>" }, version: { number: 2 } },
    });

    expect(result.ok).toBe(true);
    if (result.ok === true) {
      expect(result.value.url.toString()).toBe("https://example.atlassian.net/wiki/api/v2/pages/123");
      expect(result.value.contentType).toBe("application/json");
      expect(result.value.body).toBe(JSON.stringify(body));
    }
    expect(missingRequired).toMatchObject({ ok: false, diagnostics: [{ code: "INVALID_INPUT", path: "$.body.title" }] });
  });

  it("serializes the official create body and honors the reviewed parent ID", () => {
    const body = {
      spaceId: "456",
      parentId: "123",
      status: "current",
      title: "Created page",
      body: { representation: "storage", value: "<p>Candidate body</p>" },
    };
    const result = prepareApiRequest(contextResult.value, createPageOperation, { body });
    const missingSpace = prepareApiRequest(contextResult.value, createPageOperation, { body: { title: "Created page" } });

    expect(result.ok).toBe(true);
    if (result.ok === true) {
      expect(result.value.url.toString()).toBe("https://example.atlassian.net/wiki/api/v2/pages");
      expect(result.value.method).toBe("POST");
      expect(result.value.contentType).toBe("application/json");
      expect(result.value.body).toBe(JSON.stringify(body));
    }
    expect(missingSpace).toMatchObject({ ok: false, diagnostics: [{ code: "INVALID_INPUT", path: "$.body.spaceId" }] });
  });
});
