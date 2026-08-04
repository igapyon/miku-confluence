import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exportSnapshotAsMarkdown } from "../../src/adapters/filesystem/markdown-export.js";
import { inspectMarkdownPreservation } from "../../src/adapters/filesystem/markdown-preservation-inspect.js";
import { parseInspectMarkdownPreservationInput } from "../../src/core/workflows/inspect-markdown-preservation.js";

describe("page.inspect-markdown-preservation", () => {
  it("maps a uniquely edited block locally while retaining a presentation-attribute ledger", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preservation-"));
    const snapshotDirectory = join(parent, "snapshot");
    const markdownDirectory = join(parent, "markdown");
    const inspectionDirectory = join(parent, "inspection");
    try {
      await writeSnapshot(snapshotDirectory, "<p style=\"text-align: center\">Styled</p><p>Other</p>");
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      await writeFile(pagePath, (await readFile(pagePath, "utf8")).replace("Styled", "Edited"), "utf8");

      const result = await inspectMarkdownPreservation({
        snapshotDirectory,
        pageId: "100",
        workingMarkdownPath: pagePath,
        preservationProfile: "miku-confluence.markdown-preservation/v1",
        outputDirectory: inspectionDirectory,
      });

      expect(result).toMatchObject({
        success: true,
        operation: "page.inspect-markdown-preservation",
        result: { mappingEligible: true, writeEligible: false, blockerCount: 0, sourceBlockCount: 2, workingBlockCount: 2 },
      });
      const mapping = JSON.parse(await readFile(join(inspectionDirectory, "artifacts", "block-mapping.json"), "utf8"));
      expect(mapping.mappings).toEqual(expect.arrayContaining([
        expect.objectContaining({ state: "edited", rule: "unique-anchored-edit", sourceMarkdownPath: "$.blocks[0]", targetMarkdownPath: "$.blocks[0]" }),
        expect.objectContaining({ state: "unchanged", sourceMarkdownPath: "$.blocks[1]", targetMarkdownPath: "$.blocks[1]" }),
      ]));
      const ledger = JSON.parse(await readFile(join(inspectionDirectory, "artifacts", "preservation-ledger.json"), "utf8"));
      expect(ledger.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ category: "presentation", attribute: "text-align", disposition: "mapped-pending-rescue", blocking: false }),
      ]));
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("treats a changed duplicate sibling as ambiguous instead of guessing its source block", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preservation-ambiguous-"));
    const snapshotDirectory = join(parent, "snapshot");
    const markdownDirectory = join(parent, "markdown");
    const inspectionDirectory = join(parent, "inspection");
    try {
      await writeSnapshot(snapshotDirectory, "<p>Repeated</p><p>Repeated</p>");
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      await writeFile(pagePath, (await readFile(pagePath, "utf8")).replace("Repeated", "Changed"), "utf8");

      const result = await inspectMarkdownPreservation({
        snapshotDirectory,
        pageId: "100",
        workingMarkdownPath: pagePath,
        preservationProfile: "miku-confluence.markdown-preservation/v1",
        outputDirectory: inspectionDirectory,
      });

      expect(result).toMatchObject({ success: false, result: { mappingEligible: false, blockerCount: 2 } });
      expect(result.diagnostics).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "PRESERVATION_BLOCK_MAPPING_AMBIGUOUS" }),
      ]));
      const mapping = JSON.parse(await readFile(join(inspectionDirectory, "artifacts", "block-mapping.json"), "utf8"));
      expect(mapping.mappings.filter((item: { state: string }) => item.state === "ambiguous")).toHaveLength(2);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("rejects a sidecar whose bytes no longer match its front matter digest before creating output", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preservation-stale-"));
    const snapshotDirectory = join(parent, "snapshot");
    const markdownDirectory = join(parent, "markdown");
    const inspectionDirectory = join(parent, "inspection");
    try {
      await writeSnapshot(snapshotDirectory, "<p>Body</p>");
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      const sidecarPath = join(markdownDirectory, "pages", "100", "page.attributes.json");
      await writeFile(sidecarPath, `${await readFile(sidecarPath, "utf8")} `, "utf8");

      const result = await inspectMarkdownPreservation({
        snapshotDirectory,
        pageId: "100",
        workingMarkdownPath: pagePath,
        preservationProfile: "miku-confluence.markdown-preservation/v1",
        outputDirectory: inspectionDirectory,
      });

      expect(result).toMatchObject({ success: false, diagnostics: [expect.objectContaining({ code: "PRESERVATION_SIDECAR_DIGEST_MISMATCH" })] });
      await expect(readFile(join(inspectionDirectory, "preservation-inspection.json"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("uses the sanitized 229480 fixture locally and keeps opaque identifiers as explicit unverified blockers", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preservation-conformance-"));
    const snapshotDirectory = join(parent, "snapshot");
    const markdownDirectory = join(parent, "markdown");
    const inspectionDirectory = join(parent, "inspection");
    try {
      const storage = await readFile(join(process.cwd(), "test", "fixtures", "contracts", "conformance-page-229480", "page.storage.xml"), "utf8");
      await writeSnapshot(snapshotDirectory, storage, "タイトル行の確認");
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const result = await inspectMarkdownPreservation({
        snapshotDirectory,
        pageId: "100",
        workingMarkdownPath: join(markdownDirectory, "pages", "100", "page.md"),
        preservationProfile: "miku-confluence.markdown-preservation/v1",
        outputDirectory: inspectionDirectory,
      });

      expect(result).toMatchObject({ success: false, result: { writeEligible: false, mappingEligible: false } });
      expect(result.diagnostics).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "PRESERVATION_IDENTIFIER_UNVERIFIED" }),
      ]));
      const mapping = JSON.parse(await readFile(join(inspectionDirectory, "artifacts", "block-mapping.json"), "utf8"));
      expect(mapping.mappings.length).toBeGreaterThan(0);
      expect(mapping.mappings.every((item: { state: string }) => item.state === "unchanged")).toBe(true);
      const ledger = JSON.parse(await readFile(join(inspectionDirectory, "artifacts", "preservation-ledger.json"), "utf8"));
      expect(ledger.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ category: "opaqueIdentifier", disposition: "server-managed-pending", blocking: true }),
        expect.objectContaining({ category: "presentation", disposition: "mapped-pending-rescue", blocking: false }),
      ]));
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("requires the explicit preservation profile at the operation boundary", () => {
    expect(parseInspectMarkdownPreservationInput({
      snapshotDirectory: "snapshot",
      pageId: "100",
      workingMarkdownPath: "markdown/page.md",
      preservationProfile: "miku-confluence.markdown-preservation/v1",
      outputDirectory: "inspection",
    })).toMatchObject({ ok: true });
    expect(parseInspectMarkdownPreservationInput({
      snapshotDirectory: "snapshot",
      pageId: "100",
      workingMarkdownPath: "markdown/page.md",
      preservationProfile: "other",
      outputDirectory: "inspection",
    })).toMatchObject({ ok: false, diagnostic: { code: "INVALID_INPUT", path: "$.preservationProfile" } });
  });
});

async function writeSnapshot(snapshotDirectory: string, storage: string, title = "Preservation page"): Promise<void> {
  await mkdir(join(snapshotDirectory, "pages", "100"), { recursive: true });
  await writeFile(join(snapshotDirectory, "export.json"), JSON.stringify({ schemaVersion: "miku-confluence.export/v1", complete: true, rootPageId: "100" }), "utf8");
  await writeFile(join(snapshotDirectory, "tree.json"), JSON.stringify({ schemaVersion: "miku-confluence.tree/v1", rootPageId: "100", nodes: [{ pageId: "100", artifactStatus: "written" }] }), "utf8");
  await writeFile(join(snapshotDirectory, "pages", "100", "page.api-v2.json"), JSON.stringify({ id: "100", status: "current", title, spaceId: "10", version: { number: 7 }, body: { storage: { value: storage } } }), "utf8");
  await writeFile(join(snapshotDirectory, "pages", "100", "body.storage.xml"), storage, "utf8");
}
