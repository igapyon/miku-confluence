import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FetchLike } from "../../src/adapters/confluence-v2/http-client.js";
import { prepareArticleConfluenceCreate } from "../../src/adapters/filesystem/article-import-prepare.js";
import { runApplyArticleConfluenceCreateWorkflow } from "../../src/product.js";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const storage = '<p>Before.</p><ac:image><ri:attachment ri:filename="diagram.png" /></ac:image><p>After.</p>';
const environment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
  MIKU_CONFLUENCE_ALLOWED_PERMISSIONS: "CREATE,UPDATE",
};

describe("public guarded article create workflow", () => {
  it("requires CREATE+UPDATE and explicit confirmation before reading a plan or configuration", async () => {
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      throw new Error("must not fetch");
    };
    const input = {
      planDirectory: "missing-plan",
      expectedPlanDigest: "a".repeat(64),
      attemptDirectory: "missing-attempt",
      articleMarkdownPath: "article.md",
    };

    const missingUpdate = await runApplyArticleConfluenceCreateWorkflow({
      input,
      dryRun: false,
      confirmDestructive: true,
      callPermissions: new Set(["CREATE"]),
      environment: {},
      fetch,
    });
    const missingConfirmation = await runApplyArticleConfluenceCreateWorkflow({
      input,
      dryRun: false,
      callPermissions: new Set(["CREATE", "UPDATE"]),
      environment: {},
      fetch,
    });

    expect(missingUpdate).toMatchObject({ success: false, diagnostics: [{ code: "PERMISSION_REQUIRED" }] });
    expect(missingConfirmation).toMatchObject({ success: false, diagnostics: [{ code: "CONFIRMATION_REQUIRED" }] });
    expect(calls).toBe(0);
  });

  it("does not inspect a plan or read configuration during a dual-permission dry run", async () => {
    let calls = 0;
    const result = await runApplyArticleConfluenceCreateWorkflow({
      input: {
        planDirectory: "missing-plan",
        expectedPlanDigest: "a".repeat(64),
        attemptDirectory: "missing-attempt",
        articleMarkdownPath: "article.md",
      },
      dryRun: true,
      callPermissions: new Set(["CREATE", "UPDATE"]),
      environment: {},
      fetch: async () => { calls += 1; throw new Error("dry run must not fetch"); },
    });

    expect(result).toMatchObject({ success: true, dryRun: true, plan: { planDirectory: "missing-plan", outputDirectory: "missing-attempt" } });
    expect(calls).toBe(0);
  });

  it("requires UPDATE in the configured local permission set before remote work", async () => {
    const fixture = await preparedArticle();
    let calls = 0;
    try {
      const result = await runApplyArticleConfluenceCreateWorkflow({
        input: fixture.input,
        dryRun: false,
        confirmDestructive: true,
        callPermissions: new Set(["CREATE", "UPDATE"]),
        environment: { ...environment, MIKU_CONFLUENCE_ALLOWED_PERMISSIONS: "CREATE" },
        fetch: async () => { calls += 1; throw new Error("permission failure must not fetch"); },
      });

      expect(result).toMatchObject({ success: false, diagnostics: [{ code: "PERMISSION_REQUIRED" }] });
      expect(calls).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });

  it("sends reviewed v2/v1 requests once each and verifies page plus multipart attachment read-back", async () => {
    const fixture = await preparedArticle();
    const calls: Array<{ readonly init: RequestInit | undefined; readonly url: string }> = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url: String(url), init });
      switch (calls.length) {
        case 1: return new Response('{"id":"30"}', { status: 200 });
        case 2: return pageResponse();
        case 3: return attachmentList([]);
        case 4: return new Response("", { status: 200 });
        case 5: return attachmentList([{ id: "99", title: "diagram.png", mediaType: "image/png", status: "current" }]);
        case 6: return pageResponse();
        default: throw new Error("unexpected extra request");
      }
    };
    try {
      const result = await apply(fixture, fetch);

      expect(result).toMatchObject({ success: true, result: { outcome: "created", pageId: "30", requestCount: 6, planDigest: fixture.digest } });
      expect(calls.map((call) => [call.init?.method, call.url])).toEqual([
        ["POST", "https://example.atlassian.net/wiki/api/v2/pages"],
        ["GET", "https://example.atlassian.net/wiki/api/v2/pages/30?body-format=storage"],
        ["GET", "https://example.atlassian.net/wiki/api/v2/pages/30/attachments?status=current"],
        ["POST", "https://example.atlassian.net/wiki/rest/api/content/30/child/attachment"],
        ["GET", "https://example.atlassian.net/wiki/api/v2/pages/30/attachments?status=current"],
        ["GET", "https://example.atlassian.net/wiki/api/v2/pages/30?body-format=storage"],
      ]);
      const upload = calls[3]?.init;
      expect(upload?.redirect).toBe("manual");
      expect(upload?.headers).toMatchObject({ accept: "application/json", authorization: expect.stringMatching(/^Basic /u), "x-atlassian-token": "nocheck" });
      expect(upload?.headers).not.toHaveProperty("content-type");
      expect(upload?.body).toBeInstanceOf(FormData);
      const form = upload?.body as FormData;
      expect(form.get("minorEdit")).toBe("false");
      expect(form.get("file")).toMatchObject({ name: "diagram.png", type: "image/png", size: png.length });
      expect(await readFile(join(fixture.attempt, "artifacts", "accepted.storage.xml"), "utf8")).toBe(storage);
      expect(JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"))).toMatchObject({ outcome: "created", requestCount: 6, pageId: "30" });
    } finally {
      await fixture.cleanup();
    }
  });

  it("records a partial attempt when the one v1 upload is rejected and does not retry", async () => {
    const fixture = await preparedArticle();
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      if (calls === 1) return new Response('{"id":"30"}', { status: 200 });
      if (calls === 2) return pageResponse();
      if (calls === 3) return attachmentList([]);
      if (calls === 4) return new Response('{"message":"forbidden"}', { status: 403 });
      throw new Error("upload failure must not retry or continue");
    };
    try {
      const result = await apply(fixture, fetch);

      expect(result).toMatchObject({ success: false, result: { outcome: "partial", pageId: "30", requestCount: 4 }, diagnostics: [{ code: "ARTICLE_ATTACHMENT_UPLOAD_FAILED" }, { code: "ACCESS_PERMISSION_REQUIRED", httpStatus: 403 }] });
      expect(calls).toBe(4);
      expect(JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"))).toMatchObject({ outcome: "partial", requestCount: 4, postcondition: { verified: false } });
    } finally {
      await fixture.cleanup();
    }
  });
});

async function preparedArticle() {
  const parent = await mkdtemp(join(tmpdir(), "miku-confluence-article-public-"));
  const article = join(parent, "article.md");
  const image = join(parent, "diagram.png");
  const plan = join(parent, "plan");
  const attempt = join(parent, "attempt");
  await writeFile(image, png);
  await writeFile(article, "---\ntitle: Image article\n---\nBefore.\n\n![Diagram](diagram.png)\n\nAfter.\n", "utf8");
  const prepared = await prepareArticleConfluenceCreate({ spaceId: "456", parentPageId: "123", articleMarkdownPath: article, outputDirectory: plan });
  if (prepared.success !== true || prepared.result === undefined) throw new Error("could not prepare article plan");
  return {
    attempt,
    article,
    cleanup: () => rm(parent, { recursive: true, force: true }),
    digest: prepared.result.planDigest,
    input: { planDirectory: plan, expectedPlanDigest: prepared.result.planDigest, attemptDirectory: attempt, articleMarkdownPath: article },
  };
}

function apply(fixture: Awaited<ReturnType<typeof preparedArticle>>, fetch: FetchLike) {
  return runApplyArticleConfluenceCreateWorkflow({
    input: fixture.input,
    dryRun: false,
    confirmDestructive: true,
    callPermissions: new Set(["CREATE", "UPDATE"]),
    environment,
    fetch,
  });
}

function pageResponse(): Response {
  return new Response(JSON.stringify({ id: "30", status: "current", title: "Image article", body: { storage: { value: storage } } }), { status: 200 });
}

function attachmentList(results: readonly unknown[]): Response {
  return new Response(JSON.stringify({ results }), { status: 200 });
}
