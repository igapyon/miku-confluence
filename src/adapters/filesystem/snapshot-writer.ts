import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, open, rename, rm, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { stringifyJson } from "../../core/json.js";
import type { Diagnostic } from "../../core/types.js";
import type { AttachmentContentWriteOptions, AttachmentContentWriteResult, SnapshotStoragePort } from "../../core/workflows/export-subtree.js";

export interface SnapshotWriterPlan {
  readonly finalDirectory: string;
  readonly outputDirectory: string;
}

interface SnapshotWriterPlanFailure {
  readonly diagnostic: Diagnostic;
  readonly ok: false;
}

interface SnapshotWriterPlanSuccess {
  readonly ok: true;
  readonly value: SnapshotWriterPlan;
}

export type SnapshotWriterPlanResult = SnapshotWriterPlanFailure | SnapshotWriterPlanSuccess;

export async function planSnapshotOutput(outputDirectory: string, operation = "page.export-subtree"): Promise<SnapshotWriterPlanResult> {
  const finalDirectory = resolve(outputDirectory);
  const currentDirectory = resolve(process.cwd());
  const userHome = resolve(homedir());
  if (dirname(finalDirectory) === finalDirectory || finalDirectory === currentDirectory || finalDirectory === userHome) {
    return failure("UNSAFE_OUTPUT_PATH", "The snapshot output directory must not be the filesystem root, current directory, or user home.", operation);
  }

  try {
    await lstat(finalDirectory);
    return failure("OUTPUT_EXISTS", "The snapshot output directory already exists.", operation);
  } catch (error) {
    if (!isNotFound(error)) return failure("FILESYSTEM_ERROR", "The snapshot output directory could not be inspected.", operation);
  }

  try {
    const parent = await lstat(dirname(finalDirectory));
    if (!parent.isDirectory() || parent.isSymbolicLink()) {
      return failure("UNSAFE_OUTPUT_PATH", "The snapshot output parent must be a non-symbolic-link directory.", operation);
    }
  } catch {
    return failure("FILESYSTEM_ERROR", "The snapshot output parent must already exist and be accessible.", operation);
  }
  return { ok: true, value: { outputDirectory, finalDirectory } };
}

export class SnapshotWriter {
  private constructor(
    private readonly plan: SnapshotWriterPlan,
    private readonly stagingDirectory: string,
  ) {}

  static async create(plan: SnapshotWriterPlan): Promise<SnapshotWriter> {
    const parent = dirname(plan.finalDirectory);
    const stagingPrefix = `.${basename(plan.finalDirectory)}.miku-confluence-staging-`;
    const stagingDirectory = await mkdtemp(resolve(parent, stagingPrefix));
    return new SnapshotWriter(plan, stagingDirectory);
  }

  async writePage(pageId: string, pageBody: unknown, storageValue: string, diagnostics: readonly Diagnostic[]): Promise<void> {
    const directory = await this.pageDirectory(pageId);
    await writeFile(resolve(directory, "page.api-v2.json"), `${stringifyJson(pageBody)}\n`, "utf8");
    await writeFile(resolve(directory, "body.storage.xml"), storageValue, "utf8");
    await this.writePageDiagnostics(pageId, diagnostics);
  }

  async writePageDiagnostics(pageId: string, diagnostics: readonly Diagnostic[]): Promise<void> {
    const directory = await this.pageDirectory(pageId);
    await writeFile(resolve(directory, "diagnostics.json"), `${stringifyJson({
      schemaVersion: "miku-confluence.page-diagnostics/v1",
      pageId,
      items: diagnostics,
    })}\n`, "utf8");
  }

  async writeAttachmentMetadata(pageId: string, attachmentId: string, attachmentBody: unknown): Promise<void> {
    const directory = await this.attachmentDirectory(pageId, attachmentId);
    await writeFile(resolve(directory, "attachment.api-v2.json"), `${stringifyJson(attachmentBody)}\n`, "utf8");
  }

  async writeAttachmentContent(
    pageId: string,
    attachmentId: string,
    content: AsyncIterable<Uint8Array>,
    options: AttachmentContentWriteOptions,
  ): Promise<AttachmentContentWriteResult> {
    const directory = await this.attachmentDirectory(pageId, attachmentId);
    const extension = contentExtension(options.originalFileName, options.mediaType);
    const contentPath = `content.${extension}`;
    const temporaryPath = resolve(directory, ".content.part");
    const finalPath = resolve(directory, contentPath);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    let finalPathWritten = false;
    let bytes = 0;
    const hash = createHash("sha256");
    try {
      handle = await open(temporaryPath, "wx");
      for await (const chunk of content) {
        if (!(chunk instanceof Uint8Array)) throw new Error("attachment stream was not binary");
        if (bytes + chunk.byteLength > options.maxBytes) {
          await handle.close();
          handle = undefined;
          await unlink(temporaryPath);
          return { ok: false, code: "LIMIT_EXCEEDED" };
        }
        await handle.write(chunk);
        hash.update(chunk);
        bytes += chunk.byteLength;
      }
      await handle.close();
      handle = undefined;
      await rename(temporaryPath, finalPath);
      finalPathWritten = true;
      const sha256 = hash.digest("hex");
      await writeFile(resolve(directory, "content.json"), `${stringifyJson({
        schemaVersion: "miku-confluence.attachment-content/v1",
        attachmentId,
        originalFileName: options.originalFileName,
        mediaType: options.mediaType,
        contentPath,
        bytes,
        sha256,
      })}\n`, "utf8");
      return {
        ok: true,
        value: {
          contentPath,
          bytes,
          sha256,
        },
      };
    } catch (error) {
      if (handle !== undefined) await handle.close().catch(() => undefined);
      await unlink(temporaryPath).catch(() => undefined);
      if (finalPathWritten) await unlink(finalPath).catch(() => undefined);
      const downloadCode = isDownloadStreamFailure(error) ? error.downloadDiagnosticCode : undefined;
      return { ok: false, code: downloadCode ?? "FILESYSTEM_ERROR" };
    }
  }

  async writeTree(tree: unknown): Promise<void> {
    await writeFile(resolve(this.stagingDirectory, "tree.json"), `${stringifyJson(tree)}\n`, "utf8");
  }

  async writeExportManifest(manifest: unknown): Promise<void> {
    await writeFile(resolve(this.stagingDirectory, "export.json"), `${stringifyJson(manifest)}\n`, "utf8");
  }

  async finalize(): Promise<void> {
    try {
      await lstat(this.plan.finalDirectory);
      throw new Error("final output exists");
    } catch (error) {
      if (!isNotFound(error) && !(error instanceof Error && error.message === "final output exists")) throw error;
      if (error instanceof Error && error.message === "final output exists") throw error;
    }
    await rename(this.stagingDirectory, this.plan.finalDirectory);
  }

  async abort(): Promise<void> {
    await rm(this.stagingDirectory, { recursive: true, force: true });
  }

  private async pageDirectory(pageId: string): Promise<string> {
    if (!/^[0-9]+$/u.test(pageId)) throw new Error("unsafe page identifier");
    const directory = resolve(this.stagingDirectory, "pages", pageId);
    await mkdir(directory, { recursive: true });
    return directory;
  }

  private async attachmentDirectory(pageId: string, attachmentId: string): Promise<string> {
    if (!/^(att)?[0-9]+$/u.test(attachmentId)) throw new Error("unsafe attachment identifier");
    const pageDirectory = await this.pageDirectory(pageId);
    const directory = resolve(pageDirectory, "attachments", attachmentId);
    await mkdir(directory, { recursive: true });
    return directory;
  }
}

export const filesystemSnapshotStorage: SnapshotStoragePort = {
  planOutput: planSnapshotOutput,
  create: SnapshotWriter.create,
};

function failure(code: string, message: string, operation: string): SnapshotWriterPlanFailure {
  return { ok: false, diagnostic: { severity: "error", code, message, operation } };
}

function isNotFound(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function contentExtension(originalFileName: string, mediaType: string): string {
  const nameMatch = /\.([A-Za-z0-9]{1,16})$/u.exec(originalFileName);
  if (nameMatch?.[1] !== undefined) return nameMatch[1].toLowerCase();
  const mediaTypeExtensions: Readonly<Record<string, string>> = {
    "application/json": "json",
    "application/pdf": "pdf",
    "application/zip": "zip",
    "image/gif": "gif",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/svg+xml": "svg",
    "text/csv": "csv",
    "text/plain": "txt",
  };
  return mediaTypeExtensions[mediaType.toLowerCase()] ?? "bin";
}

function isDownloadStreamFailure(error: unknown): error is { readonly downloadDiagnosticCode: "NETWORK_ERROR" | "TIMEOUT" } {
  return typeof error === "object"
    && error !== null
    && "downloadDiagnosticCode" in error
    && (error.downloadDiagnosticCode === "NETWORK_ERROR" || error.downloadDiagnosticCode === "TIMEOUT");
}
