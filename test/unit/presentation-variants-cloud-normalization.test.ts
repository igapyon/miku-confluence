import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { convertStorageToMarkdown } from "../../src/core/markdown/storage-to-markdown.js";

const fixtureDirectory = resolve(process.cwd(), "test", "fixtures", "contracts", "presentation-variants-cloud-normalization");
const conversionOptions = {
  attachmentsByPageId: new Map(),
  pageId: "presentation-variants",
  pageIds: new Set(["presentation-variants"]),
};

describe("presentation variants Cloud normalization fixture", () => {
  it("retains the observed server-normalized attributes in the Markdown sidecar model", async () => {
    const submitted = await readFile(resolve(fixtureDirectory, "submitted.storage.xml"), "utf8");
    const normalized = await readFile(resolve(fixtureDirectory, "normalized.storage.xml"), "utf8");

    expect(submitted).toContain('data-font-size="large"');
    expect(normalized).toContain('data-font-size="small"');
    expect(normalized).not.toContain('data-font-size="large"');
    expect(normalized).toContain("font-size: 10.0px");

    const result = convertStorageToMarkdown(normalized, conversionOptions);

    expect(result.markdown).toContain("# 3. 文字サイズ・色・配置");
    expect(result.annotations).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeName: "p", presentation: { "data-font-size": "small" } }),
      expect.objectContaining({ nodeName: "span", presentation: { "font-size": "10.0px" } }),
      expect.objectContaining({ nodeName: "span", presentation: { color: "rgb(23,43,77)" } }),
      expect.objectContaining({ nodeName: "span", presentation: { "background-color": "rgb(253,208,236)" } }),
      expect.objectContaining({ nodeName: "span", presentation: { color: "rgb(7,71,166)", "background-color": "rgb(222,235,255)" } }),
      expect.objectContaining({ nodeName: "p", presentation: { "text-align": "justify" } }),
      expect.objectContaining({ nodeName: "p", presentation: { "margin-left": "120.0px" } }),
      expect.objectContaining({ nodeName: "p", presentation: { "margin-left": "60.0px", "text-align": "center" } }),
    ]));
    expect(result.annotations).toHaveLength(36);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "PRESENTATION_ATTRIBUTE_PRESERVED" }),
    ]));
  });
});
