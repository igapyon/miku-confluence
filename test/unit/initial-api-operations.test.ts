import { describe, expect, it } from "vitest";
import type { FetchLike } from "../../src/adapters/confluence-v2/http-client.js";
import { runApiOperation } from "../../src/product.js";

const environment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
};

const cases = [
  {
    operationName: "api.v2.getPageById",
    input: { path: { id: "100" }, query: { "body-format": "storage" } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/pages/100?body-format=storage",
  },
  {
    operationName: "api.v2.getPageDirectChildren",
    input: { path: { id: "100" }, query: { limit: 250, sort: "child-position" } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/pages/100/direct-children?limit=250&sort=child-position",
  },
  {
    operationName: "api.v2.getPageAttachments",
    input: { path: { id: "100" }, query: { status: ["current"], limit: 250, sort: "created-date" } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/pages/100/attachments?sort=created-date&status=current&limit=250",
  },
  {
    operationName: "api.v2.getAttachmentById",
    input: { path: { id: "att200" } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/attachments/att200",
  },
] as const;

describe("initial API v2 operations", () => {
  it.each(cases)("executes $operationName as exactly one faithful request", async ({ operationName, input, expectedUrl }) => {
    let calls = 0;
    const fetch: FetchLike = async (url) => {
      calls += 1;
      expect(String(url)).toBe(expectedUrl);
      return new Response("{}", { status: 200 });
    };

    const result = await runApiOperation({
      operationName,
      input,
      dryRun: false,
      callPermissions: new Set(["READ"]),
      environment,
      fetch,
    });

    expect(result.success).toBe(true);
    expect(calls).toBe(1);
  });
});
