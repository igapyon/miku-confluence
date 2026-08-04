import { describe, expect, it } from "vitest";
import { convertStorageToMarkdown } from "../../src/core/markdown/storage-to-markdown.js";

describe("storage-to-Markdown conversion", () => {
  it("converts common storage markup and ID-based Confluence references", () => {
    const result = convertStorageToMarkdown(
      "<p>Hello <strong>world</strong> and <em>friends</em>.</p><ul><li>one</li><li>two</li></ul><p><ac:link><ri:page ri:content-id=\"200\"/><ac:link-body>Child</ac:link-body></ac:link></p><ac:image><ri:attachment ri:filename=\"diagram.png\"/></ac:image>",
      {
        pageId: "100",
        pageIds: new Set(["100", "200"]),
        attachmentsByPageId: new Map([
          ["100", new Map([["diagram.png", { attachmentId: "att300", contentPath: "content.png" }]])],
        ]),
      },
    );

    expect(result.markdown).toBe(
      "Hello **world** and *friends*.\n\n- one\n- two\n\n[Child](../200/page.md)\n\n![diagram.png](attachments/att300/content.png)\n",
    );
    expect(result.diagnostics).toEqual([]);
  });

  it("keeps unsupported storage nodes visible and diagnoses unresolved references", () => {
    const result = convertStorageToMarkdown(
      "<ac:structured-macro ac:name=\"toc\"><ac:parameter ac:name=\"minLevel\">2</ac:parameter></ac:structured-macro><p><ac:link><ri:page ri:content-id=\"999\"/></ac:link></p>",
      { pageId: "100", pageIds: new Set(["100"]), attachmentsByPageId: new Map() },
    );

    expect(result.markdown).toContain("```confluence-extension");
    expect(result.markdown).toContain('kind: "structured-macro"');
    expect(result.opaqueBlocks).toEqual([
      expect.objectContaining({ kind: "structured-macro", label: "toc", storagePath: "$.children[0]" }),
    ]);
    expect(result.markdown).toContain("[999](confluence-page:999)");
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "UNSUPPORTED_STORAGE_NODE",
      "UNRESOLVED_PAGE_REFERENCE",
    ]);
  });

  it("prioritizes an attachment reference over its owning-page reference", () => {
    const result = convertStorageToMarkdown(
      "<p><ac:link><ri:attachment ri:filename=\"shared.pdf\"><ri:page ri:content-id=\"200\"/></ri:attachment><ac:link-body>PDF</ac:link-body></ac:link></p>",
      {
        pageId: "100",
        pageIds: new Set(["100", "200"]),
        attachmentsByPageId: new Map([
          ["200", new Map([["shared.pdf", { attachmentId: "att400", contentPath: "content.pdf" }]])],
        ]),
      },
    );

    expect(result.markdown).toBe("[PDF](../200/attachments/att400/content.pdf)\n");
    expect(result.diagnostics).toEqual([]);
  });
});
