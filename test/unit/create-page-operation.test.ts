import { describe, expect, it } from "vitest";
import type { FetchLike } from "../../src/adapters/confluence-v2/http-client.js";
import { stringifyJson } from "../../src/core/json.js";
import { runApiOperation } from "../../src/product.js";

const candidateStorage = "<p>New candidate body must not be printed in a dry-run.</p>";
const input = {
  body: {
    spaceId: "456",
    parentId: "123",
    status: "current",
    title: "New page",
    body: { representation: "storage", value: candidateStorage },
  },
};
const environment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
  MIKU_CONFLUENCE_ALLOWED_PERMISSIONS: "CREATE",
};

describe("api.v2.createPage", () => {
  it("dry-runs a validated POST without configuration, fetch, or candidate disclosure", async () => {
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      throw new Error("dry-run must not fetch");
    };
    const result = await runApiOperation({ operationName: "api.v2.createPage", input, dryRun: true, callPermissions: new Set(["CREATE"]), environment: {}, fetch });

    expect(result).toMatchObject({ success: true, dryRun: true, request: { method: "POST", relativePath: "/wiki/api/v2/pages", requestBody: { contentType: "application/json", schemaValidated: true } } });
    expect(fetchCalls).toBe(0);
    expect(stringifyJson(result)).not.toContain(candidateStorage);
  });

  it("requires CREATE and confirmation before configuration and sends one POST", async () => {
    let calls = 0;
    let request: RequestInit | undefined;
    const fetch: FetchLike = async (url, init) => {
      calls += 1;
      request = init;
      expect(String(url)).toBe("https://example.atlassian.net/wiki/api/v2/pages");
      return new Response('{"id":"789"}', { status: 200 });
    };
    const denied = await runApiOperation({ operationName: "api.v2.createPage", input, dryRun: false, callPermissions: new Set(["UPDATE"]), environment: {}, fetch });
    const unconfirmed = await runApiOperation({ operationName: "api.v2.createPage", input, dryRun: false, callPermissions: new Set(["CREATE"]), environment: {}, fetch });
    const result = await runApiOperation({ operationName: "api.v2.createPage", input, dryRun: false, confirmDestructive: true, callPermissions: new Set(["CREATE"]), environment, fetch });

    expect(denied).toMatchObject({ success: false, diagnostics: [{ code: "PERMISSION_REQUIRED" }] });
    expect(unconfirmed).toMatchObject({ success: false, diagnostics: [{ code: "CONFIRMATION_REQUIRED" }] });
    expect(result.success).toBe(true);
    expect(calls).toBe(1);
    expect(request?.method).toBe("POST");
    expect((request?.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(request?.body).toBe(JSON.stringify(input.body));
  });

  it.each([
    [400, "HTTP_ERROR", false],
    [401, "AUTHENTICATION_ERROR", false],
    [404, "HTTP_ERROR", false],
    [413, "HTTP_ERROR", false],
    [429, "HTTP_ERROR", true],
    [503, "HTTP_ERROR", true],
  ] as const)("normalizes HTTP %s without retrying", async (status, code, retryable) => {
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      return new Response("{}", { status });
    };
    const result = await runApiOperation({ operationName: "api.v2.createPage", input, dryRun: false, confirmDestructive: true, callPermissions: new Set(["CREATE"]), environment, fetch });

    expect(result).toMatchObject({ success: false, diagnostics: [{ code, httpStatus: status, retryable }] });
    expect(calls).toBe(1);
  });
});
