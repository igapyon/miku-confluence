import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exportSnapshotAsMarkdown } from "../../src/adapters/filesystem/markdown-export.js";
import { prepareMarkdownUpdateFromSnapshot } from "../../src/adapters/filesystem/markdown-update-prepare.js";
import { inspectMarkdownUpdateApply } from "../../src/adapters/filesystem/markdown-update-apply.js";

const preservationProfile = "miku-confluence.markdown-preservation/v1" as const;

describe("page.prepare-markdown-update preserving profile", () => {
  it("reconstructs typed top-level text alignment and indentation as a local review candidate", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preserving-update-"));
    try {
      const snapshotDirectory = join(parent, "snapshot");
      const markdownDirectory = join(parent, "markdown");
      const outputDirectory = join(parent, "prepared");
      await writeSnapshot(snapshotDirectory, "<p style=\"margin-left: 30.0px; text-align: center;\">Styled</p><p>Other</p>");
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      await writeFile(pagePath, (await readFile(pagePath, "utf8")).replace("Styled", "Edited"), "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({
        snapshotDirectory,
        pageId: "100",
        workingMarkdownPath: pagePath,
        preservationProfile,
        outputDirectory,
      });

      expect(result).toMatchObject({ success: true, result: { action: "review", applyEligible: false, pageId: "100" } });
      const candidate = await readFile(join(outputDirectory, "artifacts", "candidate.storage.xml"), "utf8");
      expect(candidate).toContain('<p style="margin-left: 30px; text-align: center;">Edited</p>');
      const plan = JSON.parse(await readFile(join(outputDirectory, "update-plan.json"), "utf8"));
      expect(plan).toMatchObject({
        schemaVersion: "miku-confluence.markdown-preserving-update-plan/v1",
        assessment: { candidateGeneration: "complete", candidateEligible: true, applyAction: "review", applyEligible: false, blockerCount: 0 },
        safety: { requiredPermission: "READ", applyAvailable: false },
      });
      const ledger = JSON.parse(await readFile(join(outputDirectory, "artifacts", "preservation-ledger.json"), "utf8"));
      expect(ledger.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ attribute: "margin-left", disposition: "preserved-equivalent", blocking: false, targetStoragePath: "$.children[0]" }),
        expect.objectContaining({ attribute: "text-align", disposition: "preserved-equivalent", blocking: false, targetStoragePath: "$.children[0]" }),
      ]));
      const apply = await inspectMarkdownUpdateApply({ planDirectory: outputDirectory, expectedPlanDigest: plan.planDigest.value, attemptDirectory: join(parent, "attempt") });
      expect(apply).toMatchObject({ ok: false, diagnostic: { code: "INVALID_UPDATE_PLAN" } });
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("blocks a style containing an unreviewed declaration instead of copying only its known part", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preserving-style-"));
    try {
      const snapshotDirectory = join(parent, "snapshot");
      const markdownDirectory = join(parent, "markdown");
      const outputDirectory = join(parent, "prepared");
      await writeSnapshot(snapshotDirectory, "<p style=\"text-align: center; letter-spacing: 1px;\">Styled</p><p>Other</p>");
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      await writeFile(pagePath, (await readFile(pagePath, "utf8")).replace("Styled", "Edited"), "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory, pageId: "100", workingMarkdownPath: pagePath, preservationProfile, outputDirectory });

      expect(result).toMatchObject({ success: false, result: { action: "blocked", applyEligible: false } });
      expect(result.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: "PRESERVATION_ATTRIBUTE_UNSUPPORTED" })]));
      const ledger = JSON.parse(await readFile(join(outputDirectory, "artifacts", "preservation-ledger.json"), "utf8"));
      expect(ledger.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ attribute: "text-align", disposition: "unsupported", blocking: true }),
      ]));
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("retains the 229480 fixture byte-for-byte for a visible no-op without enabling apply", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preserving-noop-"));
    try {
      const snapshotDirectory = join(parent, "snapshot");
      const markdownDirectory = join(parent, "markdown");
      const outputDirectory = join(parent, "prepared");
      const storage = await readFile(join(process.cwd(), "test", "fixtures", "contracts", "conformance-page-229480", "page.storage.xml"), "utf8");
      await writeSnapshot(snapshotDirectory, storage, "タイトル行の確認");
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);

      const result = await prepareMarkdownUpdateFromSnapshot({
        snapshotDirectory,
        pageId: "100",
        workingMarkdownPath: join(markdownDirectory, "pages", "100", "page.md"),
        preservationProfile,
        outputDirectory,
      });

      expect(result).toMatchObject({ success: true, result: { action: "no-op", applyEligible: false } });
      expect(await readFile(join(outputDirectory, "artifacts", "candidate.storage.xml"), "utf8")).toBe(storage);
      const ledger = JSON.parse(await readFile(join(outputDirectory, "artifacts", "preservation-ledger.json"), "utf8"));
      expect(ledger.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ category: "opaqueIdentifier", disposition: "preserved-exact", blocking: false }),
        expect.objectContaining({ category: "presentation", disposition: "preserved-exact", blocking: false }),
      ]));
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("restores typed exact inline color and element-scoped font size when their source ranges remain unique", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preserving-inline-"));
    try {
      const snapshotDirectory = join(parent, "snapshot");
      const markdownDirectory = join(parent, "markdown");
      const outputDirectory = join(parent, "prepared");
      await writeSnapshot(snapshotDirectory, '<p data-font-size="small">Sized</p><p>Prefix <span style="color: rgb(76,154,255); background-color: #fdecf0;">Colored</span> suffix</p><p>Other</p>');
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      await writeFile(pagePath, (await readFile(pagePath, "utf8")).replace("Other", "Edited"), "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory, pageId: "100", workingMarkdownPath: pagePath, preservationProfile, outputDirectory });

      expect(result).toMatchObject({ success: true, result: { action: "review", applyEligible: false } });
      const candidate = await readFile(join(outputDirectory, "artifacts", "candidate.storage.xml"), "utf8");
      expect(candidate).toContain('<p data-font-size="small">Sized</p>');
      expect(candidate).toContain('<p>Prefix <span style="background-color: #fdecf0; color: rgb(76, 154, 255);">Colored</span> suffix</p>');
      expect(candidate).toContain("<p>Edited</p>");
      const sidecar = JSON.parse(await readFile(join(markdownDirectory, "pages", "100", "page.attributes.json"), "utf8"));
      expect(sidecar).toMatchObject({ schemaVersion: "miku-confluence.markdown-page-attributes/v4" });
      expect(sidecar.inlineRanges).toEqual(expect.arrayContaining([
        expect.objectContaining({ attribute: "data-font-size", sourceText: "Sized", sourceRange: { start: 0, end: 5 } }),
        expect.objectContaining({ attribute: "color", sourceText: "Colored", sourceRange: { start: 7, end: 14 } }),
        expect.objectContaining({ attribute: "background-color", sourceText: "Colored", sourceRange: { start: 7, end: 14 } }),
      ]));
      const ledger = JSON.parse(await readFile(join(outputDirectory, "artifacts", "preservation-ledger.json"), "utf8"));
      expect(ledger.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ attribute: "data-font-size", disposition: "preserved-equivalent", blocking: false }),
        expect.objectContaining({ attribute: "color", disposition: "preserved-equivalent", blocking: false }),
        expect.objectContaining({ attribute: "background-color", disposition: "preserved-equivalent", blocking: false }),
      ]));
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("blocks an edit that crosses an exact inline presentation boundary", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preserving-inline-lost-"));
    try {
      const snapshotDirectory = join(parent, "snapshot");
      const markdownDirectory = join(parent, "markdown");
      const outputDirectory = join(parent, "prepared");
      await writeSnapshot(snapshotDirectory, '<p>Prefix <span style="color: #4c9aff;">Colored</span> suffix</p><p>Other</p>');
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      await writeFile(pagePath, (await readFile(pagePath, "utf8")).replace("Colored", "Changed"), "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory, pageId: "100", workingMarkdownPath: pagePath, preservationProfile, outputDirectory });

      expect(result).toMatchObject({ success: false, result: { action: "blocked", applyEligible: false } });
      expect(result.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: "PRESERVATION_INLINE_MAPPING_LOST" })]));
      const ledger = JSON.parse(await readFile(join(outputDirectory, "artifacts", "preservation-ledger.json"), "utf8"));
      expect(ledger.items).toEqual(expect.arrayContaining([expect.objectContaining({ attribute: "color", disposition: "mapping-lost", blocking: true })]));
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("re-inserts an unchanged top-level macro from the sidecar while editing an ordinary block", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preserving-extension-"));
    try {
      const snapshotDirectory = join(parent, "snapshot");
      const markdownDirectory = join(parent, "markdown");
      const outputDirectory = join(parent, "prepared");
      const macro = '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Macro body</p></ac:rich-text-body></ac:structured-macro>';
      await writeSnapshot(snapshotDirectory, `${macro}<p>Other</p>`);
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      const markdown = await readFile(pagePath, "utf8");
      expect(markdown).toContain("```confluence-extension");
      expect(markdown).not.toContain("Macro body");
      await writeFile(pagePath, markdown.replace("Other", "Edited"), "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory, pageId: "100", workingMarkdownPath: pagePath, preservationProfile, outputDirectory });

      expect(result).toMatchObject({ success: true, result: { action: "review", applyEligible: false } });
      const candidate = await readFile(join(outputDirectory, "artifacts", "candidate.storage.xml"), "utf8");
      const sidecar = JSON.parse(await readFile(join(markdownDirectory, "pages", "100", "page.attributes.json"), "utf8"));
      expect(candidate).toBe(`${sidecar.extensions[0].storageFragment}<p>Edited</p>`);
      const ledger = JSON.parse(await readFile(join(outputDirectory, "artifacts", "preservation-ledger.json"), "utf8"));
      expect(ledger.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ category: "opaqueExtension", attribute: "structured-macro", disposition: "preserved-exact", blocking: false }),
      ]));
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("re-inserts an unchanged top-level complex table from the sidecar", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preserving-complex-table-"));
    try {
      const snapshotDirectory = join(parent, "snapshot");
      const markdownDirectory = join(parent, "markdown");
      const outputDirectory = join(parent, "prepared");
      await writeSnapshot(snapshotDirectory, "<table><tbody><tr><td>Cell</td></tr></tbody></table><p>Other</p>");
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      await writeFile(pagePath, (await readFile(pagePath, "utf8")).replace("Other", "Edited"), "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory, pageId: "100", workingMarkdownPath: pagePath, preservationProfile, outputDirectory });

      expect(result).toMatchObject({ success: true, result: { action: "review", applyEligible: false } });
      const sidecar = JSON.parse(await readFile(join(markdownDirectory, "pages", "100", "page.attributes.json"), "utf8"));
      expect(sidecar.extensions).toEqual([expect.objectContaining({ kind: "complex-table" })]);
      expect(await readFile(join(outputDirectory, "artifacts", "candidate.storage.xml"), "utf8")).toBe(`${sidecar.extensions[0].storageFragment}<p>Edited</p>`);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("records final candidate locations when several opaque extensions surround ordinary blocks", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preserving-extension-locations-"));
    try {
      const snapshotDirectory = join(parent, "snapshot");
      const markdownDirectory = join(parent, "markdown");
      const outputDirectory = join(parent, "prepared");
      const first = '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>First macro</p></ac:rich-text-body></ac:structured-macro>';
      const second = '<ac:structured-macro ac:name="note"><ac:rich-text-body><p>Second macro</p></ac:rich-text-body></ac:structured-macro>';
      await writeSnapshot(snapshotDirectory, `${first}<p>Middle</p>${second}<p>Other</p>`);
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      await writeFile(pagePath, (await readFile(pagePath, "utf8")).replace("Other", "Edited"), "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory, pageId: "100", workingMarkdownPath: pagePath, preservationProfile, outputDirectory });

      expect(result).toMatchObject({ success: true, result: { action: "review", applyEligible: false } });
      const sidecar = JSON.parse(await readFile(join(markdownDirectory, "pages", "100", "page.attributes.json"), "utf8"));
      expect(await readFile(join(outputDirectory, "artifacts", "candidate.storage.xml"), "utf8")).toBe(`${sidecar.extensions[0].storageFragment}<p>Middle</p>${sidecar.extensions[1].storageFragment}<p>Edited</p>`);
      const ledger = JSON.parse(await readFile(join(outputDirectory, "artifacts", "preservation-ledger.json"), "utf8"));
      expect(ledger.items.filter((item: { category?: string }) => item.category === "opaqueExtension").map((item: { targetStoragePath?: string }) => item.targetStoragePath)).toEqual(["$.children[0]", "$.children[2]"]);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("blocks a changed compact opaque extension payload", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preserving-extension-tamper-"));
    try {
      const snapshotDirectory = join(parent, "snapshot");
      const markdownDirectory = join(parent, "markdown");
      const outputDirectory = join(parent, "prepared");
      await writeSnapshot(snapshotDirectory, '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Macro body</p></ac:rich-text-body></ac:structured-macro><p>Other</p>');
      expect((await exportSnapshotAsMarkdown({ inputDirectory: snapshotDirectory, outputDirectory: markdownDirectory })).success).toBe(true);
      const pagePath = join(markdownDirectory, "pages", "100", "page.md");
      await writeFile(pagePath, (await readFile(pagePath, "utf8")).replace('label: "info"', 'label: "changed"'), "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory, pageId: "100", workingMarkdownPath: pagePath, preservationProfile, outputDirectory });

      expect(result).toMatchObject({ success: false, result: { action: "blocked", applyEligible: false } });
      expect(result.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: "PRESERVATION_EXTENSION_CHANGED" })]));
      const ledger = JSON.parse(await readFile(join(outputDirectory, "artifacts", "preservation-ledger.json"), "utf8"));
      expect(ledger.items).toEqual(expect.arrayContaining([expect.objectContaining({ category: "opaqueExtension", disposition: "mapping-lost", blocking: true })]));
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });
});

async function writeSnapshot(snapshotDirectory: string, storage: string, title = "Preservation page"): Promise<void> {
  await mkdir(join(snapshotDirectory, "pages", "100"), { recursive: true });
  await writeFile(join(snapshotDirectory, "export.json"), JSON.stringify({ schemaVersion: "miku-confluence.export/v1", complete: true, rootPageId: "100" }), "utf8");
  await writeFile(join(snapshotDirectory, "tree.json"), JSON.stringify({ schemaVersion: "miku-confluence.tree/v1", rootPageId: "100", nodes: [{ pageId: "100", artifactStatus: "written" }] }), "utf8");
  await writeFile(join(snapshotDirectory, "pages", "100", "page.api-v2.json"), JSON.stringify({ id: "100", status: "current", title, spaceId: "10", version: { number: 7 }, body: { storage: { value: storage } } }), "utf8");
  await writeFile(join(snapshotDirectory, "pages", "100", "body.storage.xml"), storage, "utf8");
}
