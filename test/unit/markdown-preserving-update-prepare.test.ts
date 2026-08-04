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
});

async function writeSnapshot(snapshotDirectory: string, storage: string, title = "Preservation page"): Promise<void> {
  await mkdir(join(snapshotDirectory, "pages", "100"), { recursive: true });
  await writeFile(join(snapshotDirectory, "export.json"), JSON.stringify({ schemaVersion: "miku-confluence.export/v1", complete: true, rootPageId: "100" }), "utf8");
  await writeFile(join(snapshotDirectory, "tree.json"), JSON.stringify({ schemaVersion: "miku-confluence.tree/v1", rootPageId: "100", nodes: [{ pageId: "100", artifactStatus: "written" }] }), "utf8");
  await writeFile(join(snapshotDirectory, "pages", "100", "page.api-v2.json"), JSON.stringify({ id: "100", status: "current", title, spaceId: "10", version: { number: 7 }, body: { storage: { value: storage } } }), "utf8");
  await writeFile(join(snapshotDirectory, "pages", "100", "body.storage.xml"), storage, "utf8");
}
