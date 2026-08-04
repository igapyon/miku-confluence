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
  {
    operationName: "api.v2.getPages",
    input: { query: { id: ["100", "200"], "space-id": ["10"], limit: 2, "body-format": "storage" } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/pages?id=100&id=200&space-id=10&body-format=storage&limit=2",
  },
  {
    operationName: "api.v2.getSpaces",
    input: { query: { ids: ["10", "20"], status: "current", limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/spaces?ids=10&ids=20&status=current&limit=2",
  },
  {
    operationName: "api.v2.getSpaceById",
    input: { path: { id: "10" }, query: { "include-icon": true } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/spaces/10?include-icon=true",
  },
  {
    operationName: "api.v2.getPagesInSpace",
    input: { path: { id: "10" }, query: { depth: "root", status: ["current"], limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/spaces/10/pages?depth=root&status=current&limit=2",
  },
  {
    operationName: "api.v2.getLabels",
    input: { query: { "label-id": ["100", "200"], prefix: ["global"], sort: "name", limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/labels?label-id=100&label-id=200&prefix=global&sort=name&limit=2",
  },
  {
    operationName: "api.v2.getLabelPages",
    input: { path: { id: "100" }, query: { "space-id": ["10"], "body-format": "storage", limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/labels/100/pages?space-id=10&body-format=storage&limit=2",
  },
  {
    operationName: "api.v2.getPageLabels",
    input: { path: { id: "100" }, query: { prefix: "global", sort: "name", limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/pages/100/labels?prefix=global&sort=name&limit=2",
  },
  {
    operationName: "api.v2.getSpaceLabels",
    input: { path: { id: "10" }, query: { prefix: "team", sort: "-name", limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/spaces/10/labels?prefix=team&sort=-name&limit=2",
  },
  {
    operationName: "api.v2.getAttachmentLabels",
    input: { path: { id: "10" }, query: { prefix: "global", sort: "name", limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/attachments/10/labels?prefix=global&sort=name&limit=2",
  },
  {
    operationName: "api.v2.getLabelAttachments",
    input: { path: { id: "10" }, query: { sort: "-created-date", limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/labels/10/attachments?sort=-created-date&limit=2",
  },
  {
    operationName: "api.v2.getBlogPosts",
    input: { query: { id: ["100"], "space-id": ["10"], status: ["current"], "body-format": "storage", limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/blogposts?id=100&space-id=10&status=current&body-format=storage&limit=2",
  },
  {
    operationName: "api.v2.getBlogPostById",
    input: { path: { id: "100" }, query: { "body-format": "storage", "include-labels": false } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/blogposts/100?body-format=storage&include-labels=false",
  },
  {
    operationName: "api.v2.getBlogPostLabels",
    input: { path: { id: "100" }, query: { prefix: "global", sort: "name", limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/blogposts/100/labels?prefix=global&sort=name&limit=2",
  },
  {
    operationName: "api.v2.getLabelBlogPosts",
    input: { path: { id: "10" }, query: { "space-id": ["20"], "body-format": "storage", sort: "-created-date", limit: 2 } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/labels/10/blogposts?space-id=20&body-format=storage&sort=-created-date&limit=2",
  },
  {
    operationName: "api.v2.getCustomContentByType",
    input: { query: { type: "example:custom", id: ["100"], "space-id": ["10"], sort: "-created-date", limit: 2, "body-format": "storage" } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/custom-content?type=example%3Acustom&id=100&space-id=10&sort=-created-date&limit=2&body-format=storage",
  },
  {
    operationName: "api.v2.getCustomContentById",
    input: { path: { id: "100" }, query: { "body-format": "storage", "include-labels": false } },
    expectedUrl: "https://example.atlassian.net/wiki/api/v2/custom-content/100?body-format=storage&include-labels=false",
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
