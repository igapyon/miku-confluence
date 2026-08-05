import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { inspectArticleAttachmentManifest, prepareArticleImageCandidateMarkdown, renderArticleImageCandidateStorage } from "../../src/adapters/filesystem/article-attachment-manifest.js";
import { createArticleAttachmentTransportContract, type ArticleAttachmentManifestEntry } from "../../src/core/markdown/article-attachment-contract.js";
import { prepareArticleAttachmentUploadRequest, submitArticleAttachmentOnce } from "../../src/core/markdown/article-attachment-upload.js";
import { parseArticleImportDocument } from "../../src/core/markdown/article-import-profile.js";
import { sha256 } from "../../src/core/markdown/markdown-storage-profile.js";
import { confluenceV2OpenApiSource, confluenceV2Operations } from "../../src/generated/confluence-v2-operations.js";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

describe("article attachment transport contract", () => {
  it("pins the official v1 create route while requiring v2 attachment read-back", () => {
    const contract = createArticleAttachmentTransportContract(confluenceV2OpenApiSource, confluenceV2Operations);

    expect(contract).toMatchObject({
      schemaVersion: "miku-confluence.article-attachment-transport/v1",
      status: "reviewed-v1-create-v2-readback",
      apiEvidence: { v2AttachmentWriteOperations: [] },
      request: {
        method: "POST",
        pathTemplate: "/wiki/rest/api/content/{pageId}/child/attachment",
        payload: "multipart/form-data",
        header: { name: "x-atlassian-token", value: "nocheck" },
        formParts: ["file", "minorEdit"],
      },
      requiredPermission: "UPDATE",
      duplicatePolicy: "remote-preflight-reject-existing-filename",
      safeguards: { applyAvailable: false, automaticRetry: false, automaticRollback: false, remotePreflightRequired: true },
    });
  });

  it("resolves supported image bytes under the article directory into a digest-bound manifest", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-article-attachment-"));
    const articlePath = join(directory, "article.md");
    try {
      await mkdir(join(directory, "images"));
      await writeFile(join(directory, "images", "diagram.png"), png);
      await writeFile(articlePath, "---\ntitle: Image\n---\n![A diagram](images/diagram.png)\n![Again](images/diagram.png)\n", "utf8");

      const inspected = await inspectArticleAttachmentManifest(articlePath, await readFile(articlePath, "utf8"));

      expect(inspected.problems).toEqual([]);
      expect(inspected.manifest).toMatchObject({
        schemaVersion: "miku-confluence.article-attachment-manifest/v2",
        sourceImageCount: 2,
        entries: [{
          attachmentFilename: "diagram.png",
          normalizedRelativePath: "images/diagram.png",
          mediaType: "image/png",
          byteLength: png.length,
          sha256: sha256(png),
          plannedStorageReference: '<ac:image><ri:attachment ri:filename="diagram.png" /></ac:image>',
          sourceLocations: ["$.body.images[0]", "$.body.images[1]"],
        }],
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects traversal and symbolic links before reading image bytes", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-article-attachment-unsafe-"));
    const articlePath = join(directory, "article.md");
    const outsidePath = join(directory, "outside.png");
    try {
      await mkdir(join(directory, "images"));
      await writeFile(outsidePath, png);
      await symlink(outsidePath, join(directory, "images", "linked.png"));
      await writeFile(articlePath, "---\ntitle: Image\n---\n![Traversal](../outside.png)\n![Link](images/linked.png)\n", "utf8");

      const inspected = await inspectArticleAttachmentManifest(articlePath, await readFile(articlePath, "utf8"));

      expect(inspected.problems.map((item) => item.code)).toEqual(["ARTICLE_ATTACHMENT_PATH_UNSAFE", "ARTICLE_ATTACHMENT_PATH_UNSAFE"]);
      expect(inspected.manifest.entries).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("replaces only generated standalone image paragraphs with their reviewed Storage references", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-article-attachment-candidate-"));
    const articlePath = join(directory, "article.md");
    const article = "---\ntitle: Image\n---\nBefore.\n\n![A diagram](diagram.png)\n\nAfter.\n";
    try {
      await writeFile(join(directory, "diagram.png"), png);
      await writeFile(articlePath, article, "utf8");
      const inspected = await inspectArticleAttachmentManifest(articlePath, article);
      if (inspected.problems.length > 0) throw new Error(inspected.problems[0]?.message);
      const prepared = prepareArticleImageCandidateMarkdown(article, inspected.manifest.entries, sha256(new TextEncoder().encode(article)));
      if (prepared.ok === false) throw new Error(prepared.problems[0]?.message);
      const parsed = parseArticleImportDocument(prepared.value.articleMarkdown, sha256(new TextEncoder().encode(article)));
      if (parsed.ok === false) throw new Error(parsed.problem.message);
      const rendered = renderArticleImageCandidateStorage(parsed.value.candidateStorage, prepared.value.substitutions);

      expect(rendered).toMatchObject({ ok: true, value: '<p>Before.</p><ac:image><ri:attachment ri:filename="diagram.png" /></ac:image><p>After.</p>' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("keeps image-like fenced-code and inline text out of attachment discovery", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-article-attachment-syntax-"));
    const articlePath = join(directory, "article.md");
    try {
      await writeFile(join(directory, "diagram.png"), png);
      const fenced = "---\ntitle: Code\n---\n```text\n![not an image](missing.png)\n```\n";
      await writeFile(articlePath, fenced, "utf8");
      await expect(inspectArticleAttachmentManifest(articlePath, fenced)).resolves.toMatchObject({ manifest: { sourceImageCount: 0, entries: [] }, problems: [] });

      const inline = "---\ntitle: Image\n---\nBefore ![A diagram](diagram.png) after.\n";
      const inspected = await inspectArticleAttachmentManifest(articlePath, inline);
      expect(inspected).toMatchObject({ manifest: { sourceImageCount: 0, entries: [] }, problems: [] });
      expect(parseArticleImportDocument(inline)).toMatchObject({ ok: false, problem: { code: "ARTICLE_CONTENT_UNSUPPORTED" } });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("builds one verified multipart request and delegates exactly once to a fake transport", async () => {
    const entry: ArticleAttachmentManifestEntry = {
      attachmentFilename: "diagram.png",
      normalizedRelativePath: "images/diagram.png",
      mediaType: "image/png",
      byteLength: png.length,
      sha256: sha256(png),
      plannedStorageReference: '<ac:image><ri:attachment ri:filename="diagram.png" /></ac:image>',
      sourceLocations: ["$.body.images[0]"],
    };
    const prepared = prepareArticleAttachmentUploadRequest("123", entry, png);
    if (prepared.ok === false) throw new Error(prepared.problem.message);

    expect(prepared.value).toMatchObject({
      method: "POST",
      relativePath: "/wiki/rest/api/content/123/child/attachment",
      headers: { accept: "application/json", "x-atlassian-token": "nocheck" },
    });
    expect(prepared.value.body.get("minorEdit")).toBe("false");
    const file = prepared.value.body.get("file");
    expect(file).toBeInstanceOf(Blob);
    if (!(file instanceof Blob)) throw new Error("missing file Blob");
    expect(file.type).toBe("image/png");
    expect((file as Blob & { name?: string }).name).toBe("diagram.png");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(png);

    let calls = 0;
    await expect(submitArticleAttachmentOnce({
      async submit() {
        calls += 1;
        throw new Error("fake transport failure");
      },
    }, prepared.value)).rejects.toThrow("fake transport failure");
    expect(calls).toBe(1);
  });
});
