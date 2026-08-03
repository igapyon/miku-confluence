import { describe, expect, it } from "vitest";
import { collectCursorPages, nextPageUrl } from "../../../src/adapters/confluence-v2/pagination.js";
import type { CursorPage } from "../../../src/adapters/confluence-v2/pagination.js";

const apiBaseUrl = new URL("https://example.atlassian.net/wiki/api/v2");
const collectionPath = "/wiki/api/v2/pages/123/direct-children";

function page(current: string, headers: Record<string, string> = {}, body: unknown = {}): CursorPage {
  return {
    currentUrl: new URL(current),
    response: { status: 200, headers, body },
  };
}

describe("cursor pagination", () => {
  it("accepts a same-origin next Link and a matching _links.next value", () => {
    const first = page(
      `https://example.atlassian.net${collectionPath}?limit=250`,
      { link: `</wiki/api/v2/pages/123/direct-children?cursor=next>; rel="next"` },
      { _links: { next: `/wiki/api/v2/pages/123/direct-children?cursor=next` } },
    );

    const result = nextPageUrl(first, { apiBaseUrl, collectionPath });

    expect(result.ok).toBe(true);
    if (result.ok === false) return;
    expect(result.value?.toString()).toBe(`https://example.atlassian.net${collectionPath}?cursor=next`);
  });

  it("rejects cross-origin, conflicting, and wrong-collection next links", () => {
    const crossOrigin = nextPageUrl(page(
      `https://example.atlassian.net${collectionPath}`,
      { link: "<https://attacker.invalid/wiki/api/v2/pages/123/direct-children?cursor=next>; rel=next" },
    ), { apiBaseUrl, collectionPath });
    const conflicting = nextPageUrl(page(
      `https://example.atlassian.net${collectionPath}`,
      { link: `</wiki/api/v2/pages/123/direct-children?cursor=one>; rel=next` },
      { _links: { next: `/wiki/api/v2/pages/123/direct-children?cursor=two` } },
    ), { apiBaseUrl, collectionPath });
    const wrongCollection = nextPageUrl(page(
      `https://example.atlassian.net${collectionPath}`,
      { link: "</wiki/api/v2/pages/123/attachments?cursor=next>; rel=next" },
    ), { apiBaseUrl, collectionPath });

    expect(crossOrigin.ok).toBe(false);
    expect(conflicting.ok).toBe(false);
    expect(wrongCollection.ok).toBe(false);
    if (crossOrigin.ok === true) return;
    expect(crossOrigin.diagnostic.code).toBe("INVALID_PAGINATION_LINK");
  });

  it("iterates only supplied safe next URLs and stops at collection completion", async () => {
    const first = page(
      `https://example.atlassian.net${collectionPath}`,
      { link: `</wiki/api/v2/pages/123/direct-children?cursor=next>; rel=next` },
    );
    let requested = "";
    const result = await collectCursorPages(first, async (next) => {
      requested = next.toString();
      return page(next.toString());
    }, { apiBaseUrl, collectionPath, maxCollectionPages: 10 });

    expect(result.complete).toBe(true);
    expect(result.pages).toHaveLength(2);
    expect(requested).toBe(`https://example.atlassian.net${collectionPath}?cursor=next`);
  });

  it("records cycles and limits without fetching an unsafe third page", async () => {
    const first = page(
      `https://example.atlassian.net${collectionPath}`,
      { link: `</wiki/api/v2/pages/123/direct-children?cursor=loop>; rel=next` },
    );
    let calls = 0;
    const cycle = await collectCursorPages(first, async (next) => {
      calls += 1;
      return page(next.toString(), { link: `</wiki/api/v2/pages/123/direct-children?cursor=loop>; rel=next` });
    }, { apiBaseUrl, collectionPath, maxCollectionPages: 10 });
    const limited = await collectCursorPages(first, async () => {
      calls += 1;
      return page(`https://example.atlassian.net${collectionPath}`);
    }, { apiBaseUrl, collectionPath, maxCollectionPages: 1 });

    expect(cycle.complete).toBe(false);
    if (cycle.complete === true) return;
    expect(cycle.diagnostics[0]?.code).toBe("PAGINATION_CYCLE");
    expect(limited.complete).toBe(false);
    if (limited.complete === true) return;
    expect(limited.diagnostics[0]?.code).toBe("LIMIT_EXCEEDED");
    expect(calls).toBe(1);
  });
});
