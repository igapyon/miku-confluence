import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { prepareArticleConfluenceCreate } from "../../src/adapters/filesystem/article-import-prepare.js";
import { canonicalJson, sha256 } from "../../src/core/markdown/markdown-storage-profile.js";
import { parsePrepareArticleConfluenceCreateInput, prepareArticleConfluenceCreateDryRun } from "../../src/core/workflows/prepare-article-confluence-create.js";

describe("article prepare Confluence create workflow", () => {
  it("writes a digest-bound guarded-apply plan without changing the article", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-article-import-"));
    const articlePath = join(directory, "article.md");
    const outputDirectory = join(directory, "plan");
    const article = "---\ntitle: \"Article [literal] and `inline code`\"\nauthor: Mikuku\n---\n## Introduction\n\nA **reviewable** article.\n";
    try {
      await writeFile(articlePath, article, "utf8");
      const result = await prepareArticleConfluenceCreate({ spaceId: "456", parentPageId: "123", articleMarkdownPath: articlePath, outputDirectory });

      expect(result).toMatchObject({ success: true, result: { action: "prepared", applyEligible: true, outputDirectory, title: "Article [literal] and `inline code`" } });
      const plan = JSON.parse(await readFile(join(outputDirectory, "article-create-plan.json"), "utf8"));
      expect(plan).toMatchObject({
        schemaVersion: "miku-confluence.article-create-plan/v1",
        profileVersion: "miku-confluence.markdown-article-import/v1",
        target: { spaceId: "456", parentPageId: "123", status: "current", title: "Article [literal] and `inline code`" },
        source: { metadata: { author: "Mikuku" } },
        assessment: { action: "prepared", applyEligible: true, blockerCount: 0 },
        safety: { mutation: "create-with-attachments", automaticRetry: false, automaticRollback: false, confirmation: "plan-digest", requiredPermissions: ["CREATE", "UPDATE"], surface: "unregistered-fake-port-only" },
      });
      expect(plan.planDigest.value).toMatch(/^[a-f0-9]{64}$/u);
      expect(plan.planDigest).toMatchObject({ algorithm: "sha256", canonicalization: "RFC8785" });
      const { planDigest: _planDigest, ...coveredPlan } = plan;
      expect(sha256(canonicalJson(coveredPlan))).toBe(plan.planDigest.value);
      for (const artifact of Object.values(plan.artifacts) as Array<{ path: string; sha256: string }>) {
        expect(sha256(await readFile(join(outputDirectory, artifact.path)))).toBe(artifact.sha256);
      }
      expect(await readFile(join(outputDirectory, "artifacts", "article.md"))).toEqual(await readFile(articlePath));
      expect(await readFile(join(outputDirectory, "artifacts", "candidate.storage.xml"), "utf8")).toContain("<h2>Introduction</h2><p>A <strong>reviewable</strong> article.</p>");
      expect(JSON.parse(await readFile(join(outputDirectory, "artifacts", "task-list-candidates.json"), "utf8"))).toMatchObject({ entries: [], evidenceScope: "tenant-specific-task-list-identifiers-only" });
      expect(JSON.parse(await readFile(join(outputDirectory, "artifacts", "attachment-manifest.json"), "utf8"))).toMatchObject({ schemaVersion: "miku-confluence.article-attachment-manifest/v2", entries: [] });
      expect(JSON.parse(await readFile(join(outputDirectory, "artifacts", "attachment-transport-contract.json"), "utf8"))).toMatchObject({ status: "reviewed-v1-create-v2-readback", safeguards: { applyAvailable: false, automaticRetry: false } });
      expect(JSON.parse(await readFile(join(outputDirectory, "artifacts", "diagnostics.json"), "utf8"))).toMatchObject({ applyEligible: true, items: [expect.objectContaining({ code: "ARTICLE_GUARDED_APPLY_READY" })] });
      expect(await readFile(articlePath, "utf8")).toBe(article);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("writes a blocked plan for unsupported language-bearing fenced code", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-article-import-blocked-"));
    const articlePath = join(directory, "article.md");
    const outputDirectory = join(directory, "plan");
    try {
      await writeFile(articlePath, "---\ntitle: Code example\n---\n```ts\nconst answer = 42;\n```\n", "utf8");
      const result = await prepareArticleConfluenceCreate({ spaceId: "456", parentPageId: "123", articleMarkdownPath: articlePath, outputDirectory });

      expect(result).toMatchObject({ success: false, result: { action: "blocked", applyEligible: false, outputDirectory }, diagnostics: [expect.objectContaining({ code: "ARTICLE_CONTENT_UNSUPPORTED" })] });
      const plan = JSON.parse(await readFile(join(outputDirectory, "article-create-plan.json"), "utf8"));
      expect(plan.assessment).toMatchObject({ action: "blocked", applyEligible: false, blockerCount: 1 });
      expect(plan.artifacts).not.toHaveProperty("candidateStorage");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("writes a local task-list candidate but keeps it outside guarded apply", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-article-import-tasks-"));
    const articlePath = join(directory, "article.md");
    const outputDirectory = join(directory, "plan");
    try {
      await writeFile(articlePath, "---\ntitle: Task article\n---\n- [ ] First task\n- [x] Finished task\n", "utf8");
      const result = await prepareArticleConfluenceCreate({ spaceId: "456", parentPageId: "123", articleMarkdownPath: articlePath, outputDirectory });

      expect(result).toMatchObject({ success: false, result: { action: "blocked", applyEligible: false }, diagnostics: [expect.objectContaining({ code: "ARTICLE_TASK_LIST_APPLY_UNAVAILABLE" })] });
      const candidates = JSON.parse(await readFile(join(outputDirectory, "artifacts", "task-list-candidates.json"), "utf8"));
      expect(candidates).toMatchObject({
        evidenceScope: "tenant-specific-task-list-identifiers-only",
        entries: [{ tasks: [{ status: "incomplete" }, { status: "complete" }] }],
      });
      expect(await readFile(join(outputDirectory, "artifacts", "candidate.storage.xml"), "utf8")).toContain("<ac:task-list");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("records a safe image manifest and positioned Storage candidate for guarded fake-port apply", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-article-import-image-"));
    const articlePath = join(directory, "article.md");
    const imagePath = join(directory, "diagram.png");
    const outputDirectory = join(directory, "plan");
    try {
      await writeFile(imagePath, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      await writeFile(articlePath, "---\ntitle: Image article\n---\n![Diagram](diagram.png)\n", "utf8");
      const result = await prepareArticleConfluenceCreate({ spaceId: "456", parentPageId: "123", articleMarkdownPath: articlePath, outputDirectory });

      expect(result).toMatchObject({ success: true, result: { action: "prepared", applyEligible: true }, diagnostics: [expect.objectContaining({ code: "ARTICLE_GUARDED_APPLY_READY" })] });
      const plan = JSON.parse(await readFile(join(outputDirectory, "article-create-plan.json"), "utf8"));
      expect(plan.artifacts).toHaveProperty("candidateStorage");
      expect(await readFile(join(outputDirectory, "artifacts", "candidate.storage.xml"), "utf8")).toBe('<ac:image><ri:attachment ri:filename="diagram.png" /></ac:image>');
      expect(JSON.parse(await readFile(join(outputDirectory, "artifacts", "attachment-manifest.json"), "utf8"))).toMatchObject({
        sourceImageCount: 1,
        entries: [{ attachmentFilename: "diagram.png", mediaType: "image/png", plannedStorageReference: '<ac:image><ri:attachment ri:filename="diagram.png" /></ac:image>' }],
      });
      expect(JSON.parse(await readFile(join(outputDirectory, "artifacts", "image-candidates.json"), "utf8"))).toMatchObject({
        entries: [{ attachmentFilename: "diagram.png", sourceLocation: "$.body.images[0]" }],
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("validates input and reports a no-network dry run", () => {
    expect(parsePrepareArticleConfluenceCreateInput({ spaceId: "456", parentPageId: "123", articleMarkdownPath: "article.md", outputDirectory: "output", unexpected: true })).toMatchObject({ ok: false });
    const parsed = parsePrepareArticleConfluenceCreateInput({ spaceId: "456", parentPageId: "123", articleMarkdownPath: "article.md", outputDirectory: "output" });
    if (parsed.ok === false) throw new Error(parsed.diagnostic.message);
    expect(prepareArticleConfluenceCreateDryRun(parsed.value)).toMatchObject({ success: true, dryRun: true, plan: { outputDirectory: "output" } });
  });

  it("rejects an invalid UTF-8 source instead of replacing its bytes", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-article-import-invalid-utf8-"));
    const articlePath = join(directory, "article.md");
    const outputDirectory = join(directory, "plan");
    try {
      await writeFile(articlePath, new Uint8Array([0xff, 0xfe]));
      const result = await prepareArticleConfluenceCreate({ spaceId: "456", parentPageId: "123", articleMarkdownPath: articlePath, outputDirectory });

      expect(result).toMatchObject({ success: false, diagnostics: [expect.objectContaining({ code: "INVALID_INPUT", path: "$.articleMarkdownPath" })] });
      await expect(readFile(join(outputDirectory, "article-create-plan.json"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
