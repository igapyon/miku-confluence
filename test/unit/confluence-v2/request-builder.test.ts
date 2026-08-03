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
});
