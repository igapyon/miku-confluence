import { describe, expect, it } from "vitest";
import type { FetchLike } from "../../src/adapters/confluence-v2/http-client.js";
import { stringifyJson } from "../../src/core/json.js";
import { runApiOperation } from "../../src/product.js";

const candidateStorage = "<p>Candidate body must not be printed in a dry-run.</p>";
const input = {
  path: { id: "123" },
  body: {
    id: "123",
    status: "current",
    title: "Updated page",
    body: { representation: "storage", value: candidateStorage },
    version: { number: 2, message: "Reviewed update" },
  },
};
const updateEnvironment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
  MIKU_CONFLUENCE_ALLOWED_PERMISSIONS: "UPDATE",
};

describe("api.v2.updatePage", () => {
  it("dry-runs a validated PUT without configuration, fetch, or candidate body disclosure", async () => {
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      throw new Error("dry-run must not invoke fetch");
    };

    const result = await runApiOperation({
      operationName: "api.v2.updatePage",
      input,
      dryRun: true,
      callPermissions: new Set(["UPDATE"]),
      environment: {},
      fetch,
    });

    expect(result).toMatchObject({
      success: true,
      dryRun: true,
      request: {
        method: "PUT",
        pathTemplate: "/pages/{id}",
        relativePath: "/wiki/api/v2/pages/123",
        requestBody: { contentType: "application/json", schemaValidated: true },
      },
    });
    expect(fetchCalls).toBe(0);
    expect(stringifyJson(result)).not.toContain(candidateStorage);
  });

  it("stops missing UPDATE permission or confirmation before configuration and fetch", async () => {
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      return new Response("{}", { status: 200 });
    };
    const noPermission = await runApiOperation({
      operationName: "api.v2.updatePage",
      input,
      dryRun: false,
      callPermissions: new Set(["READ"]),
      environment: {},
      fetch,
    });
    const noConfirmation = await runApiOperation({
      operationName: "api.v2.updatePage",
      input,
      dryRun: false,
      callPermissions: new Set(["UPDATE"]),
      environment: {},
      fetch,
    });
    const configuredPermissionDenied = await runApiOperation({
      operationName: "api.v2.updatePage",
      input,
      dryRun: false,
      confirmDestructive: true,
      callPermissions: new Set(["UPDATE"]),
      environment: {},
      fetch,
    });

    expect(noPermission).toMatchObject({ success: false, diagnostics: [{ code: "PERMISSION_REQUIRED" }] });
    expect(noConfirmation).toMatchObject({ success: false, diagnostics: [{ code: "CONFIRMATION_REQUIRED" }] });
    expect(configuredPermissionDenied).toMatchObject({ success: false, diagnostics: [{ code: "PERMISSION_REQUIRED" }] });
    expect(fetchCalls).toBe(0);
  });

  it("sends exactly one confirmed PUT with JSON content type through injected fetch", async () => {
    let calls = 0;
    let request: RequestInit | undefined;
    const fetch: FetchLike = async (url, init) => {
      calls += 1;
      request = init;
      expect(String(url)).toBe("https://example.atlassian.net/wiki/api/v2/pages/123");
      return new Response('{"id":"123","version":{"number":2}}', { status: 200 });
    };

    const result = await runApiOperation({
      operationName: "api.v2.updatePage",
      input,
      dryRun: false,
      confirmDestructive: true,
      callPermissions: new Set(["UPDATE"]),
      environment: updateEnvironment,
      fetch,
    });

    expect(result.success).toBe(true);
    expect(calls).toBe(1);
    expect(request?.method).toBe("PUT");
    expect((request?.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(request?.body).toBe(JSON.stringify(input.body));
    expect(stringifyJson(result)).not.toContain(updateEnvironment.MIKU_CONFLUENCE_API_TOKEN);
  });

  it.each([
    [400, "HTTP_ERROR", false],
    [401, "AUTHENTICATION_ERROR", false],
    [403, "ACCESS_PERMISSION_REQUIRED", false],
    [404, "HTTP_ERROR", false],
    [409, "HTTP_ERROR", false],
    [429, "HTTP_ERROR", true],
    [503, "HTTP_ERROR", true],
  ] as const)("normalizes HTTP %s without retrying", async (status, code, retryable) => {
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      return new Response('{"message":"candidate body must remain diagnostic-free"}', { status });
    };

    const result = await runApiOperation({
      operationName: "api.v2.updatePage",
      input,
      dryRun: false,
      confirmDestructive: true,
      callPermissions: new Set(["UPDATE"]),
      environment: updateEnvironment,
      fetch,
    });

    expect(result).toMatchObject({ success: false, diagnostics: [{ code, httpStatus: status, retryable }] });
    expect(calls).toBe(1);
  });

  it("normalizes a timeout and an unknown response failure without retrying", async () => {
    let timeoutCalls = 0;
    const timeoutFetch: FetchLike = async (_url, request) => new Promise<Response>((_resolve, reject) => {
      timeoutCalls += 1;
      request?.signal?.addEventListener("abort", () => reject(new Error("canary-api-token-value")));
    });
    let networkCalls = 0;
    const networkFetch: FetchLike = async () => {
      networkCalls += 1;
      throw new Error("canary-api-token-value");
    };

    const timeout = await runApiOperation({
      operationName: "api.v2.updatePage",
      input,
      dryRun: false,
      confirmDestructive: true,
      callPermissions: new Set(["UPDATE"]),
      environment: updateEnvironment,
      fetch: timeoutFetch,
      requestTimeoutMs: 1,
    });
    const network = await runApiOperation({
      operationName: "api.v2.updatePage",
      input,
      dryRun: false,
      confirmDestructive: true,
      callPermissions: new Set(["UPDATE"]),
      environment: updateEnvironment,
      fetch: networkFetch,
    });

    expect(timeout).toMatchObject({ success: false, diagnostics: [{ code: "TIMEOUT", retryable: true }] });
    expect(network).toMatchObject({ success: false, diagnostics: [{ code: "NETWORK_ERROR", retryable: true }] });
    expect(timeoutCalls).toBe(1);
    expect(networkCalls).toBe(1);
    expect(stringifyJson(timeout)).not.toContain(updateEnvironment.MIKU_CONFLUENCE_API_TOKEN);
    expect(stringifyJson(network)).not.toContain(updateEnvironment.MIKU_CONFLUENCE_API_TOKEN);
  });
});
