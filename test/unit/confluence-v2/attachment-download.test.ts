import { describe, expect, it } from "vitest";
import { createConfluenceAccessContext } from "../../../src/adapters/confluence-v2/access-context.js";
import { createAttachmentDownloader } from "../../../src/adapters/confluence-v2/attachment-download.js";
import type { FetchLike } from "../../../src/adapters/confluence-v2/http-client.js";

const environment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
};

async function collect(stream: AsyncIterable<Uint8Array>): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return new TextDecoder().decode(Buffer.concat(chunks));
}

describe("attachment download transport", () => {
  it("uses authorization only on the Confluence origin and streams a cross-origin redirect", async () => {
    const context = createConfluenceAccessContext(environment);
    if (context.ok === false) throw new Error("test context unavailable");
    const calls: Array<{ headers: HeadersInit | undefined; url: string }> = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url: String(url), headers: init?.headers });
      if (calls.length === 1) {
        expect(init?.redirect).toBe("manual");
        return new Response(null, { status: 302, headers: { location: "https://downloads.example.test/file?signed=secret" } });
      }
      return new Response(new Uint8Array([104, 105]), { status: 200 });
    };
    const result = await createAttachmentDownloader(context.value, { fetch }).download("/download/attachment", 1000);

    expect(result.ok).toBe(true);
    if (result.ok) expect(await collect(result.body)).toBe("hi");
    expect(calls.map((call) => call.url)).toEqual([
      "https://example.atlassian.net/download/attachment",
      "https://downloads.example.test/file?signed=secret",
    ]);
    expect((calls[0]?.headers as Record<string, string>).authorization).toContain("Basic ");
    expect((calls[1]?.headers as Record<string, string>).authorization).toBeUndefined();
    expect(JSON.stringify(calls)).not.toContain(environment.MIKU_CONFLUENCE_API_TOKEN);
  });

  it("rejects a caller-supplied cross-origin initial link without fetching", async () => {
    const context = createConfluenceAccessContext(environment);
    if (context.ok === false) throw new Error("test context unavailable");
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      return new Response("unexpected", { status: 200 });
    };
    const result = await createAttachmentDownloader(context.value, { fetch }).download("https://attacker.example.test/file", 1000);

    expect(result).toMatchObject({ ok: false, diagnostic: { code: "INVALID_ATTACHMENT_DOWNLOAD_LINK" } });
    expect(calls).toBe(0);
  });
});
