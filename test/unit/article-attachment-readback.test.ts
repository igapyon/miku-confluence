import { describe, expect, it } from "vitest";
import type { ArticleAttachmentManifestEntry } from "../../src/core/markdown/article-attachment-contract.js";
import { preflightArticleAttachment, verifyArticleAttachmentReadback } from "../../src/core/markdown/article-attachment-readback.js";

const entry: ArticleAttachmentManifestEntry = {
  attachmentFilename: "diagram.png",
  normalizedRelativePath: "images/diagram.png",
  mediaType: "image/png",
  byteLength: 8,
  sha256: "a".repeat(64),
  plannedStorageReference: '<ac:image><ri:attachment ri:filename="diagram.png" /></ac:image>',
  sourceLocations: ["$.body.images[0]"],
};

describe("article attachment v2 read-back contract", () => {
  it("rejects a same-filename current attachment before upload", () => {
    expect(preflightArticleAttachment("123", entry, { results: [{ id: "456", title: "diagram.png", mediaType: "image/png", status: "current" }] })).toMatchObject({ ok: false, problem: { code: "ARTICLE_ATTACHMENT_DUPLICATE" } });
  });

  it("records an empty preflight and accepts exactly one new matching attachment", () => {
    const preflight = preflightArticleAttachment("123", entry, { results: [] });
    if (preflight.ok === false) throw new Error(preflight.problem.message);

    expect(verifyArticleAttachmentReadback(preflight.value, entry, { results: [{ id: "456", title: "diagram.png", mediaType: "image/png", status: "current" }] })).toMatchObject({ ok: true, value: { id: "456", title: "diagram.png", mediaType: "image/png" } });
  });

  it.each([
    ["wrong media type", [{ id: "456", title: "diagram.png", mediaType: "image/jpeg", status: "current" }]],
    ["two matching uploads", [{ id: "456", title: "diagram.png", mediaType: "image/png", status: "current" }, { id: "457", title: "diagram.png", mediaType: "image/png", status: "current" }]],
  ])("rejects %s after upload", (_label, results) => {
    const preflight = preflightArticleAttachment("123", entry, { results: [] });
    if (preflight.ok === false) throw new Error(preflight.problem.message);
    expect(verifyArticleAttachmentReadback(preflight.value, entry, { results })).toMatchObject({ ok: false, problem: { code: "ARTICLE_ATTACHMENT_READBACK_MISMATCH" } });
  });

  it("fails closed on malformed or non-current list data", () => {
    expect(preflightArticleAttachment("123", entry, { results: [{ id: "att456", title: "diagram.png", mediaType: "image/png" }] })).toMatchObject({ ok: false, problem: { code: "ARTICLE_ATTACHMENT_READBACK_INVALID" } });
    expect(preflightArticleAttachment("123", entry, { results: [{ id: "456", title: "old.png", mediaType: "image/png", status: "archived" }] })).toMatchObject({ ok: false, problem: { code: "ARTICLE_ATTACHMENT_READBACK_INVALID" } });
  });
});
