import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AtomicArtifactWriter } from "../../src/adapters/filesystem/atomic-artifact-writer.js";

describe("AtomicArtifactWriter", () => {
  it("publishes digest-bound text and JSON files only when finalized", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-atomic-writer-"));
    const output = join(parent, "output");
    try {
      const writer = await AtomicArtifactWriter.create({ finalDirectory: output, outputDirectory: output });
      const artifact = await writer.writeArtifact("artifacts/value.txt", "value");
      await writer.writeJson("plan.json", { schemaVersion: 1 });

      await expect(readFile(join(output, "plan.json"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      await writer.finalize();

      expect(artifact).toEqual({
        path: "artifacts/value.txt",
        sha256: createHash("sha256").update("value").digest("hex"),
      });
      await expect(readFile(join(output, "artifacts", "value.txt"), "utf8")).resolves.toBe("value");
      await expect(readFile(join(output, "plan.json"), "utf8")).resolves.toBe('{\n  "schemaVersion": 1\n}\n');
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("rejects paths outside staging and removes unpublished files on abort", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-atomic-writer-"));
    const output = join(parent, "output");
    try {
      const writer = await AtomicArtifactWriter.create({ finalDirectory: output, outputDirectory: output });
      await expect(writer.writeArtifact("../outside.txt", "value")).rejects.toThrow("artifact path must stay inside the staging directory");
      await writer.abort();
      await expect(readdir(parent)).resolves.toEqual([]);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("does not replace an output directory that appears before finalize", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-atomic-writer-"));
    const output = join(parent, "output");
    try {
      const writer = await AtomicArtifactWriter.create({ finalDirectory: output, outputDirectory: output });
      await writer.writeArtifact("artifacts/value.txt", "value");
      await mkdir(output);

      await expect(writer.finalize()).rejects.toThrow("final output exists");
      await writer.abort();
      await expect(readdir(parent)).resolves.toEqual(["output"]);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });
});
