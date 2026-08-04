import { createHash } from "node:crypto";
import { lstat, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { prepareMarkdownUpdateFromSnapshot } from "../../src/adapters/filesystem/markdown-update-prepare.js";

const fixtureDirectory = resolve(process.cwd(), "test/fixtures/contracts/markdown-update");
const openApiSha256 = "c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5";

describe("page.prepare-markdown-update", () => {
  it("prepares a deterministic offline update plan without altering the working Markdown", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-prepare-update-"));
    try {
      const snapshot = join(parent, "snapshot");
      const working = join(parent, "working.md");
      const firstOutput = join(parent, "first-plan");
      const secondOutput = join(parent, "second-plan");
      const workingText = await readFixture("eligible-update/artifacts/working.md");
      await writeSnapshot(snapshot, "100", "Example page", "<p>Original paragraph.</p>");
      await writeFile(working, workingText, "utf8");

      const first = await prepareMarkdownUpdateFromSnapshot({
        snapshotDirectory: snapshot,
        pageId: "100",
        workingMarkdownPath: working,
        outputDirectory: firstOutput,
      });
      const second = await prepareMarkdownUpdateFromSnapshot({
        snapshotDirectory: snapshot,
        pageId: "100",
        workingMarkdownPath: working,
        outputDirectory: secondOutput,
      });

      expect(first).toMatchObject({
        success: true,
        operation: "page.prepare-markdown-update",
        result: { pageId: "100", action: "update", applyEligible: true, outputDirectory: firstOutput },
      });
      expect(second).toMatchObject({ success: true, result: { action: "update", outputDirectory: secondOutput } });
      expect(await readFile(working, "utf8")).toBe(workingText);

      const firstPlanText = await readFile(join(firstOutput, "update-plan.json"), "utf8");
      const secondPlanText = await readFile(join(secondOutput, "update-plan.json"), "utf8");
      expect(firstPlanText).toBe(secondPlanText);
      const plan = JSON.parse(firstPlanText);
      expect(plan).toMatchObject({
        assessment: { applyAction: "update", applyEligible: true, blockerCount: 0 },
        request: { operation: "api.v2.updatePage", pageId: "100", nextVersion: 2 },
      });
      expect(plan.artifacts.workingMarkdown.sha256).toBe(sha256(workingText));
      expect(await readFile(join(firstOutput, "artifacts", "candidate.storage.xml"), "utf8")).toContain("<table><tbody>");
      expect(await readFile(join(firstOutput, "artifacts", "working.md"), "utf8")).toBe(workingText);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("reports a byte-different structural no-op without creating an update request", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-prepare-noop-"));
    try {
      const snapshot = join(parent, "snapshot");
      const working = join(parent, "working.md");
      const output = join(parent, "plan");
      const workingText = await readFixture("no-op/artifacts/working.md");
      await writeSnapshot(snapshot, "200", "No-op page", "<p>Same content.</p>");
      await writeFile(working, workingText, "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory: snapshot, pageId: "200", workingMarkdownPath: working, outputDirectory: output });

      expect(result).toMatchObject({ success: true, result: { action: "no-op", applyEligible: false } });
      const plan = JSON.parse(await readFile(join(output, "update-plan.json"), "utf8"));
      expect(plan.assessment).toMatchObject({ baseChange: "no-op", applyAction: "no-op", applyEligible: false });
      expect(plan.request).toBeUndefined();
      expect(JSON.parse(await readFile(join(output, "artifacts", "diagnostics.json"), "utf8")).items).toContainEqual(expect.objectContaining({ code: "NO_MATERIAL_CHANGE" }));
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("writes a blocked review artifact for unsupported Storage while refusing an applicable update", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-prepare-blocked-"));
    try {
      const snapshot = join(parent, "snapshot");
      const working = join(parent, "working.md");
      const output = join(parent, "plan");
      await writeSnapshot(snapshot, "300", "Macro page", "<ac:structured-macro ac:name=\"toc\"/>");
      await writeFile(working, "# Macro page\n\nVisible text edited by a human.\n", "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory: snapshot, pageId: "300", workingMarkdownPath: working, outputDirectory: output });

      expect(result).toMatchObject({ success: false, result: { action: "blocked", applyEligible: false }, diagnostics: [{ code: "UNSUPPORTED_STORAGE_NODE" }] });
      const plan = JSON.parse(await readFile(join(output, "update-plan.json"), "utf8"));
      expect(plan.assessment).toMatchObject({ generation: "blocked", applyAction: "blocked", blockerCount: 1 });
      expect(plan.artifacts.candidateStorage).toBeUndefined();
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("rejects snapshot or caller digest mismatches before creating output", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-prepare-digest-"));
    try {
      const snapshot = join(parent, "snapshot");
      const working = join(parent, "working.md");
      const output = join(parent, "plan");
      await writeSnapshot(snapshot, "400", "Digest page", "<p>Digest body.</p>");
      await writeFile(working, "# Digest page\n\nDigest body.\n", "utf8");

      const result = await prepareMarkdownUpdateFromSnapshot({
        snapshotDirectory: snapshot,
        pageId: "400",
        workingMarkdownPath: working,
        outputDirectory: output,
        expectedBaseStorageSha256: "0".repeat(64),
      });

      expect(result).toMatchObject({ success: false, diagnostics: [{ code: "SOURCE_DIGEST_MISMATCH" }] });
      await expect(lstat(output)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("refuses incomplete snapshots and page IDs not written by the snapshot before creating output", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-prepare-snapshot-"));
    try {
      const incompleteSnapshot = join(parent, "incomplete");
      const unmatchedSnapshot = join(parent, "unmatched");
      const working = join(parent, "working.md");
      const incompleteOutput = join(parent, "incomplete-plan");
      const unmatchedOutput = join(parent, "unmatched-plan");
      await writeSnapshot(incompleteSnapshot, "500", "Incomplete page", "<p>Body.</p>");
      await writeSnapshot(unmatchedSnapshot, "600", "Other page", "<p>Body.</p>");
      await writeFile(join(incompleteSnapshot, "export.json"), JSON.stringify({
        schemaVersion: "miku-confluence.export/v1",
        complete: false,
        api: { openApiSha256 },
      }), "utf8");
      await writeFile(working, "# Incomplete page\n\nBody.\n", "utf8");

      const incomplete = await prepareMarkdownUpdateFromSnapshot({
        snapshotDirectory: incompleteSnapshot,
        pageId: "500",
        workingMarkdownPath: working,
        outputDirectory: incompleteOutput,
      });
      const unmatched = await prepareMarkdownUpdateFromSnapshot({
        snapshotDirectory: unmatchedSnapshot,
        pageId: "500",
        workingMarkdownPath: working,
        outputDirectory: unmatchedOutput,
      });

      expect(incomplete).toMatchObject({ success: false, diagnostics: [{ code: "INVALID_SNAPSHOT" }] });
      expect(unmatched).toMatchObject({ success: false, diagnostics: [{ code: "PAGE_ID_MISMATCH", pageId: "500" }] });
      await expect(lstat(incompleteOutput)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(lstat(unmatchedOutput)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });
});

async function writeSnapshot(directory: string, pageId: string, title: string, storage: string): Promise<void> {
  const pageDirectory = join(directory, "pages", pageId);
  await mkdir(pageDirectory, { recursive: true });
  await writeFile(join(directory, "export.json"), JSON.stringify({
    schemaVersion: "miku-confluence.export/v1",
    complete: true,
    api: { openApiSha256 },
  }), "utf8");
  await writeFile(join(directory, "tree.json"), JSON.stringify({
    schemaVersion: "miku-confluence.tree/v1",
    nodes: [{ pageId, artifactStatus: "written" }],
  }), "utf8");
  await writeFile(join(pageDirectory, "page.api-v2.json"), JSON.stringify({
    id: pageId,
    status: "current",
    title,
    version: { number: 1 },
    body: { storage: { value: storage } },
  }), "utf8");
  await writeFile(join(pageDirectory, "body.storage.xml"), storage, "utf8");
}

async function readFixture(path: string): Promise<string> {
  return readFile(resolve(fixtureDirectory, path), "utf8");
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
