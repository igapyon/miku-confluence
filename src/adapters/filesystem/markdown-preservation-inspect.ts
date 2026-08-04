import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { stringifyJson } from "../../core/json.js";
import {
  mapPreservationBlocks,
  parsePreservationDocument,
  preservationProfileVersion,
  validatePreservationSidecar,
  type PreservationMappingState,
  type PreservationNormalizedBlock,
  type PreservationSidecar,
} from "../../core/markdown/preservation.js";
import { sha256 } from "../../core/markdown/markdown-storage-profile.js";
import type { Diagnostic, MarkdownPreservationInspectionResult, WorkflowExecutionEnvelope } from "../../core/types.js";
import { inspectMarkdownPreservationFailure, operationName, type InspectMarkdownPreservationInput } from "../../core/workflows/inspect-markdown-preservation.js";
import { planSnapshotOutput, type SnapshotWriterPlan } from "./snapshot-writer.js";

interface InspectionSource {
  readonly baseStorageSha256: string;
  readonly baseVersion: number;
  readonly pageId: string;
  readonly sidecarSha256: string;
  readonly sidecar: PreservationSidecar;
  readonly title: string;
  readonly workingBlocks: readonly PreservationNormalizedBlock[];
  readonly workingMarkdownSha256: string;
}

interface Artifact {
  readonly path: string;
  readonly sha256: string;
}

export async function inspectMarkdownPreservation(input: InspectMarkdownPreservationInput): Promise<WorkflowExecutionEnvelope> {
  const source = await readInspectionSource(input);
  if (source.ok === false) return inspectMarkdownPreservationFailure([source.diagnostic]);
  const outputPlan = await planSnapshotOutput(input.outputDirectory, operationName);
  if (outputPlan.ok === false) return inspectMarkdownPreservationFailure([outputPlan.diagnostic]);

  let writer: PreservationInspectionWriter | undefined;
  try {
    writer = await PreservationInspectionWriter.create(outputPlan.value);
    const mapped = mapPreservationBlocks(source.value.sidecar.blocks, source.value.workingBlocks);
    const mappingByKey = new Map(mapped.mappings.map((mapping) => [mapping.blockKey, mapping]));
    const diagnostics: Diagnostic[] = [];
    const ledger: unknown[] = [];
    let blockerCount = 0;

    for (const mapping of mapped.mappings) {
      if (mapping.state === "ambiguous") {
        diagnostics.push(blockingDiagnostic("PRESERVATION_BLOCK_MAPPING_AMBIGUOUS", "A source Markdown block has more than one equally valid working Markdown destination.", source.value.pageId, mapping.sourceMarkdownPath));
        blockerCount += 1;
      }
      if (mapping.state === "incompatible") {
        diagnostics.push(blockingDiagnostic("PRESERVATION_BLOCK_KIND_INCOMPATIBLE", "A source Markdown block changed to an incompatible working Markdown block kind.", source.value.pageId, mapping.sourceMarkdownPath));
        blockerCount += 1;
      }
    }

    for (const annotation of source.value.sidecar.annotations) {
      const mapping = annotation.blockKey === undefined ? undefined : mappingByKey.get(annotation.blockKey);
      const names = [
        ...Object.keys(annotation.presentation ?? {}).map((name) => ({ name, category: "presentation" as const })),
        ...Object.keys(annotation.opaqueIdentifiers ?? {}).map((name) => ({ name, category: "opaqueIdentifier" as const })),
      ];
      for (const item of names) {
        const evaluated = ledgerDisposition(mapping?.state, item.category);
        ledger.push({
          ...(annotation.blockKey === undefined ? {} : { blockKey: annotation.blockKey }),
          storagePath: annotation.storagePath,
          attribute: item.name,
          category: item.category,
          disposition: evaluated.disposition,
          blocking: evaluated.blocking,
        });
        if (evaluated.blocking) {
          blockerCount += 1;
          diagnostics.push(blockingDiagnostic(evaluated.code, evaluated.message, source.value.pageId, mapping?.sourceMarkdownPath));
        }
      }
    }

    const mappingArtifact = await writer.writeArtifact("block-mapping.json", {
      schemaVersion: "miku-confluence.markdown-block-mapping/v1",
      profileVersion: preservationProfileVersion,
      pageId: source.value.pageId,
      sourceBlockCount: source.value.sidecar.blocks.length,
      workingBlockCount: source.value.workingBlocks.length,
      mappings: mapped.mappings,
      newWorkingMarkdownPaths: mapped.newWorkingMarkdownPaths,
    });
    const ledgerArtifact = await writer.writeArtifact("preservation-ledger.json", {
      schemaVersion: "miku-confluence.markdown-preservation-ledger/v1",
      profileVersion: preservationProfileVersion,
      pageId: source.value.pageId,
      items: ledger,
    });
    const diagnosticsArtifact = await writer.writeArtifact("diagnostics.json", diagnosticsDocument(source.value.pageId, diagnostics, blockerCount));
    const mappingEligible = blockerCount === 0;
    const manifest = {
      schemaVersion: "miku-confluence.markdown-preservation-inspection/v1",
      profileVersion: preservationProfileVersion,
      page: { id: source.value.pageId, title: source.value.title, baseVersion: source.value.baseVersion },
      source: {
        snapshotSchemaVersion: "miku-confluence.export/v1",
        baseStorageSha256: source.value.baseStorageSha256,
        sidecarSha256: source.value.sidecarSha256,
        workingMarkdownSha256: source.value.workingMarkdownSha256,
      },
      assessment: {
        candidateStorageGenerated: false,
        mappingEligible,
        writeEligible: false,
        blockerCount,
      },
      artifacts: { blockMapping: mappingArtifact, preservationLedger: ledgerArtifact, diagnostics: diagnosticsArtifact },
    };
    await writer.writeManifest(manifest);
    await writer.finalize();
    const result: MarkdownPreservationInspectionResult = {
      outputDirectory: input.outputDirectory,
      pageId: source.value.pageId,
      mappingEligible,
      writeEligible: false,
      blockerCount,
      sourceBlockCount: source.value.sidecar.blocks.length,
      workingBlockCount: source.value.workingBlocks.length,
    };
    return { schemaVersion: 1, operation: operationName, kind: "workflow", success: mappingEligible, result, diagnostics };
  } catch {
    if (writer !== undefined) await writer.abort();
    return inspectMarkdownPreservationFailure([{
      severity: "error",
      code: "FILESYSTEM_ERROR",
      message: "The Markdown preservation inspection artifacts could not be written safely.",
      operation: operationName,
      pageId: input.pageId,
    }]);
  }
}

async function readInspectionSource(input: InspectMarkdownPreservationInput): Promise<{ readonly ok: true; readonly value: InspectionSource } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const root = resolve(input.snapshotDirectory);
  const rootStat = await safeLstat(root);
  if (rootStat === undefined || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return invalidSnapshot();
  const manifest = await readJsonFile(resolve(root, "export.json"));
  const tree = await readJsonFile(resolve(root, "tree.json"));
  if (!isRecord(manifest) || manifest.schemaVersion !== "miku-confluence.export/v1" || manifest.complete !== true || !isRecord(tree) || tree.schemaVersion !== "miku-confluence.tree/v1" || !Array.isArray(tree.nodes)) return invalidSnapshot();
  if (!tree.nodes.some((node) => isRecord(node) && node.pageId === input.pageId && node.artifactStatus === "written")) return sourceFailure("PAGE_ID_MISMATCH", "The requested page ID is not a written page in the complete snapshot.", input.pageId);
  const pageDirectory = resolve(root, "pages", input.pageId);
  const pageDirectoryStat = await safeLstat(pageDirectory);
  if (pageDirectoryStat === undefined || !pageDirectoryStat.isDirectory() || pageDirectoryStat.isSymbolicLink()) return invalidSnapshot();
  const page = await readJsonFile(resolve(pageDirectory, "page.api-v2.json"));
  const storage = await readRegularTextFile(resolve(pageDirectory, "body.storage.xml"));
  if (!isRecord(page) || page.id !== input.pageId || page.status !== "current" || typeof page.title !== "string" || !isRecord(page.version) || typeof page.version.number !== "number" || !Number.isSafeInteger(page.version.number) || page.version.number < 1 || storage === undefined || storageValue(page) !== storage) return invalidSnapshot();
  const pageVersion = page.version.number;

  const workingPath = resolve(input.workingMarkdownPath);
  const workingMarkdown = await readRegularTextFile(workingPath);
  if (workingMarkdown === undefined) return sourceFailure("INVALID_INPUT", "The working Markdown path must name a regular, non-symbolic-link UTF-8 file.", input.pageId, "$.workingMarkdownPath");
  const document = parsePreservationDocument(workingMarkdown, page.title);
  if (document.ok === false) return sourceFailure("PRESERVATION_FRONT_MATTER_INVALID", document.reason, input.pageId, "$.workingMarkdownPath");
  if (document.value.frontMatter.pageId !== input.pageId || document.value.frontMatter.storageSha256 !== sha256(storage) || document.value.frontMatter.version !== pageVersion || (document.value.frontMatter.spaceId !== undefined && document.value.frontMatter.spaceId !== page.spaceId)) {
    return sourceFailure("PRESERVATION_BASE_MISMATCH", "The working Markdown provenance does not match the complete snapshot page.", input.pageId, "$.workingMarkdownPath");
  }
  const workingDirectory = dirname(workingPath);
  const sidecarPath = resolve(workingDirectory, document.value.frontMatter.attributesPath);
  if (sidecarPath !== resolve(workingDirectory, "page.attributes.json")) return sourceFailure("PRESERVATION_SIDECAR_MISSING", "The generated attribute sidecar path is unsafe or unsupported.", input.pageId, "$.workingMarkdownPath");
  const sidecarText = await readRegularTextFile(sidecarPath);
  if (sidecarText === undefined) return sourceFailure("PRESERVATION_SIDECAR_MISSING", "The generated attribute sidecar is missing or unsafe.", input.pageId, "$.workingMarkdownPath");
  if (sha256(sidecarText) !== document.value.frontMatter.attributesSha256) return sourceFailure("PRESERVATION_SIDECAR_DIGEST_MISMATCH", "The attribute sidecar bytes do not match the front matter digest.", input.pageId, "$.workingMarkdownPath");
  const sidecarValue = parseJson(sidecarText);
  const sidecar = validatePreservationSidecar(sidecarValue);
  if (sidecar.ok === false) return sourceFailure("PRESERVATION_SIDECAR_VERSION_UNSUPPORTED", sidecar.reason, input.pageId, "$.workingMarkdownPath");
  if (sidecar.value.pageId !== input.pageId || sidecar.value.source.storageSha256 !== sha256(storage) || sidecar.value.source.version !== pageVersion) return sourceFailure("PRESERVATION_BASE_MISMATCH", "The attribute sidecar provenance does not match the complete snapshot page.", input.pageId, "$.workingMarkdownPath");
  return {
    ok: true,
    value: {
      pageId: input.pageId,
      title: page.title,
      baseVersion: pageVersion,
      baseStorageSha256: sha256(storage),
      sidecarSha256: sha256(sidecarText),
      sidecar: sidecar.value,
      workingBlocks: document.value.blocks,
      workingMarkdownSha256: sha256(workingMarkdown),
    },
  };
}

function ledgerDisposition(state: PreservationMappingState | undefined, category: "opaqueIdentifier" | "presentation"): { readonly blocking: boolean; readonly code: string; readonly disposition: string; readonly message: string } {
  if (state === undefined || state === "ambiguous" || state === "incompatible") return { blocking: true, disposition: "mapping-lost", code: "PRESERVATION_BLOCK_MAPPING_AMBIGUOUS", message: "A preserved source attribute has no unique compatible Markdown block mapping." };
  if (state === "deleted") return { blocking: true, disposition: "removed-pending-review", code: "PRESERVATION_REMOVAL_REQUIRES_REVIEW", message: "A Markdown deletion would remove a source attribute without item-scoped review." };
  if (category === "opaqueIdentifier") return { blocking: true, disposition: "server-managed-pending", code: "PRESERVATION_IDENTIFIER_UNVERIFIED", message: "A Confluence-managed identifier cannot yet be reused or normalized by a writable profile." };
  return { blocking: false, disposition: "mapped-pending-rescue", code: "PRESERVATION_ATTRIBUTE_UNSUPPORTED", message: "The presentation attribute has a unique block mapping but candidate Storage reconstruction is not implemented in this phase." };
}

function diagnosticsDocument(pageId: string, items: readonly Diagnostic[], blockers: number): Record<string, unknown> {
  return {
    schemaVersion: "miku-confluence.markdown-preservation-diagnostics/v1",
    profileVersion: preservationProfileVersion,
    pageId,
    eligible: blockers === 0,
    summary: {
      info: items.filter((item) => item.severity === "info").length,
      warning: items.filter((item) => item.severity === "warning").length,
      error: items.filter((item) => item.severity === "error").length,
      blockers,
    },
    items,
  };
}

function blockingDiagnostic(code: string, message: string, pageId: string, path?: string): Diagnostic {
  return { severity: "error", code, message, operation: operationName, pageId, ...(path === undefined ? {} : { path }) };
}

class PreservationInspectionWriter {
  private constructor(private readonly plan: SnapshotWriterPlan, private readonly stagingDirectory: string) {}

  static async create(plan: SnapshotWriterPlan): Promise<PreservationInspectionWriter> {
    const stagingDirectory = await mkdtemp(resolve(dirname(plan.finalDirectory), `.${basename(plan.finalDirectory)}.miku-confluence-staging-`));
    await mkdir(resolve(stagingDirectory, "artifacts"));
    return new PreservationInspectionWriter(plan, stagingDirectory);
  }

  async writeArtifact(name: string, value: unknown): Promise<Artifact> {
    const content = `${stringifyJson(value)}\n`;
    await writeFile(resolve(this.stagingDirectory, "artifacts", name), content, "utf8");
    return { path: `artifacts/${name}`, sha256: sha256(content) };
  }

  async writeManifest(value: unknown): Promise<void> { await writeFile(resolve(this.stagingDirectory, "preservation-inspection.json"), `${stringifyJson(value)}\n`, "utf8"); }
  async finalize(): Promise<void> { if (await safeLstat(this.plan.finalDirectory) !== undefined) throw new Error("final output exists"); await rename(this.stagingDirectory, this.plan.finalDirectory); }
  async abort(): Promise<void> { await rm(this.stagingDirectory, { recursive: true, force: true }); }
}

function sourceFailure(code: string, message: string, pageId: string, path?: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code, message, operation: operationName, pageId, ...(path === undefined ? {} : { path }) } };
}

function invalidSnapshot(): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "INVALID_SNAPSHOT", message: "The input directory is not a complete, safe miku-confluence export snapshot.", operation: operationName } };
}

async function safeLstat(path: string) { try { return await lstat(path); } catch { return undefined; } }
async function readRegularTextFile(path: string): Promise<string | undefined> {
  const stat = await safeLstat(path);
  if (stat === undefined || !stat.isFile() || stat.isSymbolicLink()) return undefined;
  try { return await readFile(path, "utf8"); } catch { return undefined; }
}
async function readJsonFile(path: string): Promise<unknown | undefined> { const text = await readRegularTextFile(path); return text === undefined ? undefined : parseJson(text); }
function parseJson(text: string): unknown | undefined { try { return JSON.parse(text); } catch { return undefined; } }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function storageValue(page: Record<string, unknown>): string | undefined { const body = page.body; return isRecord(body) && isRecord(body.storage) && typeof body.storage.value === "string" ? body.storage.value : undefined; }
