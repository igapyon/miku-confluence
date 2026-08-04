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
      const tree = "{\n  \"schemaVersion\": \"miku-confluence.tree/v1\",\n  \"rootPageId\": \"100\",\n  \"nodes\": [\n    { \"pageId\": \"100\", \"artifactStatus\": \"written\" },\n    { \"pageId\": \"200\", \"artifactStatus\": \"written\" }\n  ]\n}\n";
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
      expect(await readFile(join(outputDirectory, "pages", "100", "page.md"), "utf8")).toBe(
        "# Root\n\n[Child](../200/page.md)\n\n![diagram.png](attachments/att300/content.png)\n",
      );
      expect(await readFile(join(outputDirectory, "pages", "100", "attachments", "att300", "content.png"), "utf8")).toBe("png-bytes");
      const manifest = JSON.parse(await readFile(join(outputDirectory, "markdown-export.json"), "utf8")) as { source: { rootPageId: string } };
      expect(manifest.source.rootPageId).toBe("100");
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
