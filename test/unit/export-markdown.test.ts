import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exportSnapshotAsMarkdown } from "../../src/adapters/filesystem/markdown-export.js";

describe("snapshot.export-markdown", () => {
  it("converts a finalized snapshot offline, copies attachment binaries, and preserves the tree bytes", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-markdown-"));
    const snapshotDirectory = join(parent, "snapshot");
    const outputDirectory = join(parent, "markdown");
    try {
      const tree = "{\n  \"schemaVersion\": \"miku-confluence.tree/v1\",\n  \"rootPageId\": \"100\",\n  \"nodes\": [\n    { \"pageId\": \"100\", \"traversalParentPageId\": null, \"artifactStatus\": \"written\" },\n    { \"pageId\": \"200\", \"traversalParentPageId\": \"100\", \"artifactStatus\": \"written\" }\n  ]\n}\n";
      await mkdir(join(snapshotDirectory, "pages", "100", "attachments", "att300"), { recursive: true });
      await mkdir(join(snapshotDirectory, "pages", "200"), { recursive: true });
      await writeFile(join(snapshotDirectory, "export.json"), JSON.stringify({ schemaVersion: "miku-confluence.export/v1", complete: true, rootPageId: "100" }), "utf8");
      await writeFile(join(snapshotDirectory, "tree.json"), tree, "utf8");
      const rootStorage = "<p><ac:link><ri:page ri:content-id=\"200\"/><ac:link-body>Child</ac:link-body></ac:link></p><ac:image><ri:attachment ri:filename=\"diagram.png\"/></ac:image>";
      await writeFile(join(snapshotDirectory, "pages", "100", "page.api-v2.json"), JSON.stringify({ id: "100", title: "Root", spaceId: "10", body: { storage: { value: rootStorage } } }), "utf8");
      await writeFile(join(snapshotDirectory, "pages", "100", "body.storage.xml"), rootStorage, "utf8");
      await writeFile(join(snapshotDirectory, "pages", "100", "attachments", "att300", "content.json"), JSON.stringify({ attachmentId: "att300", originalFileName: "diagram.png", contentPath: "content.png" }), "utf8");
      await writeFile(join(snapshotDirectory, "pages", "100", "attachments", "att300", "content.png"), "png-bytes", "utf8");
      const childStorage = "<p>Child body</p>";
      await writeFile(join(snapshotDirectory, "pages", "200", "page.api-v2.json"), JSON.stringify({ id: "200", title: "Child", body: { storage: { value: childStorage } } }), "utf8");
      await writeFile(join(snapshotDirectory, "pages", "200", "body.storage.xml"), childStorage, "utf8");

      const result = await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory });

      expect(result).toMatchObject({
        success: true,
        operation: "snapshot.export-markdown",
        result: { complete: true, counts: { pagesConverted: 2, attachmentsCopied: 1 } },
      });
      expect(await readFile(join(outputDirectory, "tree.json"), "utf8")).toBe(tree);
      expect(await readFile(join(outputDirectory, "index.md"), "utf8")).toBe(
        "# Confluence export: Root\n\nGenerated navigation. Page contents are stored below pages/<pageId>/page.md.\n\n- [Root](pages/100/page.md)\n  - [Child](pages/200/page.md)\n",
      );
      const markdown = await readFile(join(outputDirectory, "pages", "100", "page.md"), "utf8");
      expect(markdown).toContain("mikuConfluence:");
      expect(markdown).toContain('pageId: "100"');
      expect(markdown).toContain("# Root\n\n[Child](../200/page.md)\n\n![diagram.png](attachments/att300/content.png)\n");
      const attributeText = await readFile(join(outputDirectory, "pages", "100", "page.attributes.json"), "utf8");
      const attributes = JSON.parse(attributeText);
      expect(attributes).toMatchObject({
        schemaVersion: "miku-confluence.markdown-page-attributes/v4",
        pageId: "100",
        source: { mappingProfile: "miku-confluence.markdown-block-map/v1" },
        annotations: [],
      });
      expect(attributes.blocks).toHaveLength(2);
      expect(attributes.inlineRanges).toEqual([]);
      expect(attributes.extensions).toEqual([]);
      expect(attributes.source.markdownBodySha256).toBe(createHash("sha256").update(markdown.slice(markdown.indexOf("# Root\n\n") + "# Root\n\n".length), "utf8").digest("hex"));
      expect(markdown).toContain(createHash("sha256").update(attributeText, "utf8").digest("hex"));
      expect(await readFile(join(outputDirectory, "pages", "100", "attachments", "att300", "content.png"), "utf8")).toBe("png-bytes");
      const manifest = JSON.parse(await readFile(join(outputDirectory, "markdown-export.json"), "utf8")) as { source: { rootPageId: string } };
      expect(manifest.source.rootPageId).toBe("100");
      expect(manifest).toMatchObject({ paths: { index: "index.md", tree: "tree.json", pages: "pages" } });
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("preserves page identity and presentation attributes in front matter and a read-only sidecar", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-markdown-conformance-"));
    const snapshotDirectory = join(parent, "snapshot");
    const outputDirectory = join(parent, "markdown");
    const storage = await readFile(join(process.cwd(), "test", "fixtures", "contracts", "conformance-page-229480", "page.storage.xml"), "utf8");
    try {
      await mkdir(join(snapshotDirectory, "pages", "229480"), { recursive: true });
      await writeFile(join(snapshotDirectory, "export.json"), JSON.stringify({ schemaVersion: "miku-confluence.export/v1", complete: true, rootPageId: "229480" }), "utf8");
      await writeFile(join(snapshotDirectory, "tree.json"), JSON.stringify({ schemaVersion: "miku-confluence.tree/v1", rootPageId: "229480", nodes: [{ pageId: "229480", artifactStatus: "written" }] }), "utf8");
      await writeFile(join(snapshotDirectory, "pages", "229480", "page.api-v2.json"), JSON.stringify({ id: "229480", title: "タイトル行の確認", spaceId: "229378", version: { number: 7 }, body: { storage: { value: storage } } }), "utf8");
      await writeFile(join(snapshotDirectory, "pages", "229480", "body.storage.xml"), storage, "utf8");

      const result = await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory });

      expect(result).toMatchObject({ success: true, result: { counts: { pagesConverted: 1 } } });
      expect(result.result?.counts.attributesPreserved).toBeGreaterThan(0);
      expect(result.diagnostics).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "PRESENTATION_ATTRIBUTE_PRESERVED", path: expect.stringMatching(/^\$/u) }),
      ]));
      const markdown = await readFile(join(outputDirectory, "pages", "229480", "page.md"), "utf8");
      expect(markdown).toContain('pageId: "229480"');
      expect(markdown).toContain("spaceId: \"229378\"");
      expect(markdown).toContain("version: 7");
      expect(markdown).toContain("# タイトル行の確認");
      const attributes = JSON.parse(await readFile(join(outputDirectory, "pages", "229480", "page.attributes.json"), "utf8"));
      expect(attributes).toMatchObject({
        schemaVersion: "miku-confluence.markdown-page-attributes/v4",
        pageId: "229480",
        source: { version: 7, mappingProfile: "miku-confluence.markdown-block-map/v1" },
      });
      expect(attributes.blocks.length).toBeGreaterThan(0);
      expect(attributes.inlineRanges).toEqual(expect.arrayContaining([
        expect.objectContaining({ attribute: "data-font-size", sourceText: "小さいテキスト", sourceTextOccurrenceCount: 1 }),
        expect.objectContaining({ attribute: "color", sourceText: "色付きテキスト", sourceTextOccurrenceCount: 1 }),
      ]));
      expect(attributes.extensions).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: "complex-table", storagePath: expect.stringMatching(/^\$\.children\[/u) }),
        expect.objectContaining({ kind: "structured-macro", label: "status", storageFragmentSha256: expect.stringMatching(/^[a-f0-9]{64}$/u) }),
      ]));
      expect(attributes.annotations).toEqual(expect.arrayContaining([
        expect.objectContaining({ blockKey: expect.stringMatching(/^b-[a-f0-9]{64}$/u), nodeName: "p", opaqueIdentifiers: { "local-id": "small-text" }, presentation: { "data-font-size": "small" } }),
        expect.objectContaining({ nodeName: "p", presentation: { "margin-left": "30.0px", "text-align": "center" } }),
        expect.objectContaining({ nodeName: "span", presentation: { color: "rgb(76,154,255)", "background-color": "rgb(253,208,236)" } }),
        expect.objectContaining({ nodeName: "ac:structured-macro", opaqueIdentifiers: { "ac:macro-id": "status-macro" } }),
      ]));
      expect(markdown).toContain("confluence-extension");
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("refuses incomplete or unsafe snapshots without creating output", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-markdown-invalid-"));
    const snapshotDirectory = join(parent, "snapshot");
    const outputDirectory = join(parent, "markdown");
    try {
      await mkdir(snapshotDirectory);
      await writeFile(join(snapshotDirectory, "export.json"), JSON.stringify({ schemaVersion: "miku-confluence.export/v1", complete: false, rootPageId: "100" }), "utf8");
      const result = await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory });
      expect(result).toMatchObject({ success: false, diagnostics: [{ code: "INVALID_SNAPSHOT" }] });
      await expect(readFile(outputDirectory, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });
});
