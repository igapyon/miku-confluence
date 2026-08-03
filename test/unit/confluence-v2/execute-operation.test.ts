import { describe, expect, it } from "vitest";
import { createConfluenceAccessContext } from "../../../src/adapters/confluence-v2/access-context.js";
import { executeApiOperation } from "../../../src/adapters/confluence-v2/execute-operation.js";
import type { FetchLike } from "../../../src/adapters/confluence-v2/http-client.js";
import { stringifyJson } from "../../../src/core/json.js";
import { operationPolicies } from "../../../src/core/operation-policy.js";
import { confluenceV2Operations } from "../../../src/generated/confluence-v2-operations.js";

const environment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
};

const contextResult = createConfluenceAccessContext(environment);
if (contextResult.ok === false) throw new Error("test context must be valid");
const operation = confluenceV2Operations.find((candidate) => candidate.operationId === "getPageById");
if (operation === undefined) throw new Error("page operation must be generated");
const policy = operationPolicies[operation.operationName];
if (policy === undefined) throw new Error("page policy must be registered");

describe("API operation executor", () => {
  it("uses a single injected request, allowlisted headers, and lossless response JSON", async () => {
    let requestedUrl = "";
    let requestedInit: RequestInit | undefined;
    const fetch: FetchLike = async (input, init) => {
      requestedUrl = String(input);
      requestedInit = init;
      return new Response('{"id":9007199254740993,"unknownField":{"preserved":true}}', {
        status: 200,
        headers: {
          link: "</wiki/api/v2/pages?cursor=next>; rel=next",
          "retry-after": "5",
          "x-request-id": "request-123",
          "atl-traceid": "trace-456",
          "set-cookie": "secret-cookie",
        },
      });
    };

    const result = await executeApiOperation(contextResult.value, operation, policy, {
      path: { id: "123" },
      query: { "body-format": "storage" },
    }, { fetch });

    expect(result.success).toBe(true);
    expect(requestedUrl).toBe("https://example.atlassian.net/wiki/api/v2/pages/123?body-format=storage");
    expect(requestedInit?.redirect).toBe("manual");
    expect((requestedInit?.headers as Record<string, string>).accept).toBe("application/json");
    expect((requestedInit?.headers as Record<string, string>).authorization).toBe(contextResult.value.authorization);
    expect(result.response?.headers).toEqual({
      link: "</wiki/api/v2/pages?cursor=next>; rel=next",
      retryAfter: "5",
      requestId: "request-123",
      atlTraceId: "trace-456",
    });

    const serialized = stringifyJson(result);
    expect(serialized).toContain("9007199254740993");
    expect(serialized).not.toContain('"9007199254740993"');
    expect(serialized).not.toContain("secret-cookie");
    expect(serialized).not.toContain(environment.MIKU_CONFLUENCE_EMAIL);
    expect(serialized).not.toContain(environment.MIKU_CONFLUENCE_API_TOKEN);
    expect(serialized).not.toContain(contextResult.value.authorization);
  });

  it("normalizes HTTP, malformed response, and network failures without raw error text", async () => {
    const unauthorized: FetchLike = async () => new Response('{"message":"not authorized"}', { status: 401 });
    const malformed: FetchLike = async () => new Response("{canary-api-token-value", { status: 200 });
    const network: FetchLike = async () => {
      throw new Error(`network failure ${environment.MIKU_CONFLUENCE_API_TOKEN}`);
    };

    const input = { path: { id: "123" } };
    const unauthorizedResult = await executeApiOperation(contextResult.value, operation, policy, input, { fetch: unauthorized });
    const malformedResult = await executeApiOperation(contextResult.value, operation, policy, input, { fetch: malformed });
    const networkResult = await executeApiOperation(contextResult.value, operation, policy, input, { fetch: network });

    expect(unauthorizedResult.diagnostics[0]).toMatchObject({ code: "AUTHENTICATION_ERROR", httpStatus: 401 });
    expect(malformedResult.diagnostics[0]?.code).toBe("INVALID_API_RESPONSE");
    expect(networkResult.diagnostics[0]?.code).toBe("NETWORK_ERROR");
    expect(stringifyJson(malformedResult)).not.toContain(environment.MIKU_CONFLUENCE_API_TOKEN);
    expect(stringifyJson(networkResult)).not.toContain(environment.MIKU_CONFLUENCE_API_TOKEN);
  });

  it("normalizes aborted requests as timeouts", async () => {
    const delayedFetch: FetchLike = async (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("ignored canary-api-token-value")));
    });

    const result = await executeApiOperation(contextResult.value, operation, policy, { path: { id: "123" } }, {
      fetch: delayedFetch,
      requestTimeoutMs: 1,
    });

    expect(result.success).toBe(false);
    expect(result.diagnostics[0]?.code).toBe("TIMEOUT");
    expect(stringifyJson(result)).not.toContain(environment.MIKU_CONFLUENCE_API_TOKEN);
  });

  it("enforces the configured permission boundary before invoking fetch", async () => {
    let fetchCalls = 0;
    const forbiddenPolicy = { ...policy, requiredPermission: "UPDATE" as const };
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      return new Response("{}", { status: 200 });
    };

    const result = await executeApiOperation(contextResult.value, operation, forbiddenPolicy, { path: { id: "123" } }, { fetch });

    expect(result.success).toBe(false);
    expect(result.diagnostics[0]?.code).toBe("PERMISSION_REQUIRED");
    expect(fetchCalls).toBe(0);
  });
});
