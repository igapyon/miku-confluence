import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyInspectedArticleCreate, inspectArticleCreateApply } from "../../src/adapters/filesystem/article-create-apply.js";
import type { ArticleCreateOrchestrationPort } from "../../src/adapters/filesystem/article-create-orchestration.js";
import { prepareArticleConfluenceCreate } from "../../src/adapters/filesystem/article-import-prepare.js";
import type { ApiExecutionEnvelope } from "../../src/core/types.js";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const storage = '<p>Before.</p><ac:image><ri:attachment ri:filename="diagram.png" /></ac:image><p>After.</p>';

describe("guarded article create apply", () => {
  it("re-verifies the immutable article plan and atomically records a verified image create attempt", async () => {
    const fixture = await preparedArticle();
    const calls: string[] = [];
    let attachmentReads = 0;
    const port: ArticleCreateOrchestrationPort = {
      createPage: async (input) => { calls.push("POST-page"); expect(input).toMatchObject({ body: { spaceId: "456", parentId: "123", title: "Image article", body: { representation: "storage", value: storage } } }); return pageCreate(); },
      getPageById: async () => { calls.push("GET-page"); return pageGet(); },
      getPageAttachments: async () => { calls.push("GET-attachments"); attachmentReads += 1; return attachmentList(attachmentReads === 1 ? [] : [{ id: "99", title: "diagram.png", mediaType: "image/png", status: "current" }]); },
      uploadAttachment: async (request) => { calls.push("POST-attachment"); expect(request.relativePath).toBe("/wiki/rest/api/content/30/child/attachment"); return { success: true, diagnostics: [] }; },
    };
    try {
      const inspection = await inspectArticleCreateApply({ planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt, articleMarkdownPath: fixture.article });
      if (inspection.ok === false) throw new Error(inspection.diagnostic.message);
      const result = await applyInspectedArticleCreate(inspection.value, port);

      expect(result).toMatchObject({ success: true, result: { outcome: "created", pageId: "30", requestCount: 6, planDigest: fixture.digest } });
      expect(calls).toEqual(["POST-page", "GET-page", "GET-attachments", "POST-attachment", "GET-attachments", "GET-page"]);
      expect(await readFile(join(fixture.attempt, "artifacts", "accepted.storage.xml"), "utf8")).toBe(storage);
      expect(JSON.parse(await readFile(join(fixture.attempt, "artifacts", "postcondition.json"), "utf8"))).toMatchObject({ verified: true, page: { id: "30", title: "Image article", status: "current" }, attachments: [{ attachmentId: "99", attachmentFilename: "diagram.png" }] });
      expect(JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"))).toMatchObject({ outcome: "created", requestCount: 6, pageId: "30", plan: { digest: fixture.digest, attachments: { expectedCount: 1, manifestSha256: expect.stringMatching(/^[a-f0-9]{64}$/u), transportContractSha256: expect.stringMatching(/^[a-f0-9]{64}$/u) } } });
    } finally {
      await fixture.cleanup();
    }
  });

  it("records an atomic partial attempt and does not upload after duplicate preflight", async () => {
    const fixture = await preparedArticle();
    let uploads = 0;
    const port: ArticleCreateOrchestrationPort = {
      createPage: async () => pageCreate(),
      getPageById: async () => pageGet(),
      getPageAttachments: async () => attachmentList([{ id: "98", title: "diagram.png", mediaType: "image/png", status: "current" }]),
      uploadAttachment: async () => { uploads += 1; return { success: true, diagnostics: [] }; },
    };
    try {
      const inspection = await inspectArticleCreateApply({ planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt, articleMarkdownPath: fixture.article });
      if (inspection.ok === false) throw new Error(inspection.diagnostic.message);
      const result = await applyInspectedArticleCreate(inspection.value, port);

      expect(result).toMatchObject({ success: false, result: { outcome: "partial", pageId: "30", requestCount: 3 } });
      expect(uploads).toBe(0);
      expect(JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"))).toMatchObject({ outcome: "partial", pageId: "30", requestCount: 3, uploadedAttachments: [], postcondition: { verified: false } });
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects changed attachment bytes before creating an attempt directory or calling a port", async () => {
    const fixture = await preparedArticle();
    try {
      await writeFile(fixture.image, new Uint8Array([...png, 0x00]));
      const inspection = await inspectArticleCreateApply({ planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt, articleMarkdownPath: fixture.article });

      expect(inspection).toMatchObject({ ok: false, diagnostic: { code: "PLAN_ARTIFACT_MISMATCH" } });
      await expect(readFile(join(fixture.attempt, "attempt.json"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a tampered transport contract artifact before remote work", async () => {
    const fixture = await preparedArticle();
    try {
      await writeFile(join(fixture.plan, "artifacts", "attachment-transport-contract.json"), "{}\n", "utf8");
      const inspection = await inspectArticleCreateApply({ planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt, articleMarkdownPath: fixture.article });

      expect(inspection).toMatchObject({ ok: false, diagnostic: { code: "PLAN_ARTIFACT_MISMATCH" } });
    } finally {
      await fixture.cleanup();
    }
  });
});

async function preparedArticle() {
  const parent = await mkdtemp(join(tmpdir(), "miku-confluence-article-apply-"));
  const article = join(parent, "article.md");
  const image = join(parent, "diagram.png");
  const plan = join(parent, "plan");
  const attempt = join(parent, "attempt");
  await writeFile(image, png);
  await writeFile(article, "---\ntitle: Image article\n---\nBefore.\n\n![Diagram](diagram.png)\n\nAfter.\n", "utf8");
  const prepared = await prepareArticleConfluenceCreate({ spaceId: "456", parentPageId: "123", articleMarkdownPath: article, outputDirectory: plan });
  if (prepared.success !== true || prepared.result === undefined) throw new Error("could not prepare article plan");
  return { article, attempt, cleanup: () => rm(parent, { recursive: true, force: true }), digest: prepared.result.planDigest, image, plan };
}

function pageCreate(): ApiExecutionEnvelope {
  return { schemaVersion: 1, kind: "api", operation: "api.v2.createPage", api: { version: "v2", operationId: "createPage", method: "POST", pathTemplate: "/pages" }, success: true, response: { status: 200, headers: {}, body: { id: "30" } }, diagnostics: [] };
}

function pageGet(): ApiExecutionEnvelope {
  return { schemaVersion: 1, kind: "api", operation: "api.v2.getPageById", api: { version: "v2", operationId: "getPageById", method: "GET", pathTemplate: "/pages/{id}" }, success: true, response: { status: 200, headers: {}, body: { id: "30", title: "Image article", status: "current", body: { storage: { value: storage } } } }, diagnostics: [] };
}

function attachmentList(results: unknown[]): ApiExecutionEnvelope {
  return { schemaVersion: 1, kind: "api", operation: "api.v2.getPageAttachments", api: { version: "v2", operationId: "getPageAttachments", method: "GET", pathTemplate: "/pages/{id}/attachments" }, success: true, response: { status: 200, headers: {}, body: { results } }, diagnostics: [] };
}
