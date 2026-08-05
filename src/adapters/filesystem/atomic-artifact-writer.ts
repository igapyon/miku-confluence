import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve, sep } from "node:path";
import { stringifyJson } from "../../core/json.js";
import { sha256 } from "../../core/markdown/markdown-storage-profile.js";
import type { SnapshotWriterPlan } from "./snapshot-writer.js";

export interface ArtifactReference {
  readonly path: string;
  readonly sha256: string;
}

export class AtomicArtifactWriter {
  private constructor(
    private readonly finalDirectory: string,
    private readonly stagingDirectory: string,
  ) {}

  static async create(plan: SnapshotWriterPlan): Promise<AtomicArtifactWriter> {
    const prefix = `.${basename(plan.finalDirectory)}.miku-confluence-staging-`;
    const stagingDirectory = await mkdtemp(resolve(dirname(plan.finalDirectory), prefix));
    return new AtomicArtifactWriter(plan.finalDirectory, stagingDirectory);
  }

  async writeArtifact(path: string, value: string | Uint8Array): Promise<ArtifactReference> {
    await this.writeValue(path, value);
    return { path, sha256: sha256(value) };
  }

  async writeJson(path: string, value: unknown): Promise<void> {
    await this.writeValue(path, `${stringifyJson(value)}\n`);
  }

  async finalize(): Promise<void> {
    try {
      await lstat(this.finalDirectory);
      throw new Error("final output exists");
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    await rename(this.stagingDirectory, this.finalDirectory);
  }

  async abort(): Promise<void> {
    await rm(this.stagingDirectory, { recursive: true, force: true });
  }

  private async writeValue(path: string, value: string | Uint8Array): Promise<void> {
    const target = resolve(this.stagingDirectory, path);
    const boundary = `${this.stagingDirectory}${sep}`;
    if (!target.startsWith(boundary)) throw new Error("artifact path must stay inside the staging directory");
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value, typeof value === "string" ? "utf8" : undefined);
  }
}

function isNotFound(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
