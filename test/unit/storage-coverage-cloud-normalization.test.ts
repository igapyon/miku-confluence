import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { convertStorageToMarkdown } from "../../src/core/markdown/storage-to-markdown.js";

const fixtureDirectory = resolve(process.cwd(), "test", "fixtures", "contracts", "storage-coverage-cloud-normalization");
const conversionOptions = {
  attachmentsByPageId: new Map(),
  pageId: "storage-coverage",
  pageIds: new Set(["storage-coverage"]),
};

describe("full Storage coverage Cloud normalization fixture", () => {
  it("converts the full Cloud-normalized body while retaining supported presentation and opaque structures", async () => {
    const submitted = await readFile(resolve(fixtureDirectory, "submitted.storage.xml"), "utf8");
    const normalized = await readFile(resolve(fixtureDirectory, "normalized.storage.xml"), "utf8");

    expect(submitted).toContain('<ac:task-list');
    expect(submitted).toContain('<table');
    expect(submitted).toContain('ac:name="status"');
    expect(submitted).toContain('ac:name="colour">Blue');
    expect(submitted).toContain('ac:name="colour">Green');
    expect(submitted).toContain('ac:name="colour">Yellow');
    expect(submitted).toContain('ac:name="colour">Red');
    expect(submitted).toContain('ac:name="colour">Grey');
    expect(submitted).toContain('ac:name="info"');
    expect(submitted).toContain('ac:name="note"');
    expect(submitted).toContain('ac:name="warning"');
    expect(submitted).toContain('ac:name="tip"');
    expect(normalized).toContain('data-font-size="small"');
    expect(normalized).not.toContain('data-font-size="large"');
    expect(normalized.match(/ac:name="status"/g)).toHaveLength(5);
    expect(normalized.match(/ac:name="(?:info|note|warning|tip)"/g)).toHaveLength(5);

    const result = convertStorageToMarkdown(normalized, conversionOptions);

    expect(result.markdown).toContain("# 1. 見出しと段落");
    expect(result.markdown).toContain("# 3. 文字サイズ・色・配置");
    expect(result.markdown).toContain("# 4. リスト");
    expect(result.markdown).toContain("# 5. タスクリスト");
    expect(result.markdown).toContain("# 6. 表");
    expect(result.markdown).toContain("# 8. マクロ");
    expect(result.markdown).toContain("# 9. 引用");
    const presentationAnnotations = result.annotations.filter((annotation) => annotation.presentation !== undefined);
    expect(presentationAnnotations).toHaveLength(36);
    expect(presentationAnnotations).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeName: "p", presentation: { "data-font-size": "small" } }),
      expect.objectContaining({ nodeName: "span", presentation: { color: "rgb(76,154,255)" } }),
      expect.objectContaining({ nodeName: "p", presentation: { "text-align": "justify" } }),
    ]));
    expect(result.opaqueBlocks.length).toBeGreaterThan(0);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "PRESENTATION_ATTRIBUTE_PRESERVED" }),
      expect.objectContaining({ code: "UNSUPPORTED_STORAGE_NODE" }),
    ]));
  });
});
