import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { planSnapshotOutput, type SnapshotWriterPlan } from "./snapshot-writer.js";
import { stringifyJson } from "../../core/json.js";
import { canonicalJson, sha256 } from "../../core/markdown/markdown-storage-profile.js";
import type { Diagnostic, SnapshotImportPrepareResult, WorkflowExecutionEnvelope } from "../../core/types.js";
import { confluenceV2OpenApiSource } from "../../generated/confluence-v2-operations.js";
import { prepareOperationName, snapshotImportFailure, type PrepareSnapshotImportInput } from "../../core/workflows/snapshot-import.js";

interface Artifact { readonly path: string; readonly sha256: string; }
interface SourcePage { readonly api: string; readonly id: string; readonly parentSourcePageId?: string; readonly sequence: number; readonly storage: string; readonly title: string; }

export async function prepareSnapshotImport(input: PrepareSnapshotImportInput): Promise<WorkflowExecutionEnvelope> {
  const source = await readSource(input);
  if (source.ok === false) return snapshotImportFailure(prepareOperationName, [source.diagnostic]);
  const output = await planSnapshotOutput(input.outputDirectory, prepareOperationName);
  if (output.ok === false) return snapshotImportFailure(prepareOperationName, [output.diagnostic]);
  let writer: ImportPlanWriter | undefined;
  try {
    writer = await ImportPlanWriter.create(output.value);
    const artifacts = await writeSourceArtifacts(writer, source.value);
    const plan = {
      schemaVersion: "miku-confluence.snapshot-import-plan/v1",
      source: { rootPageId: input.sourceRootPageId, openApiSha256: confluenceV2OpenApiSource.sha256, snapshotSchemaVersion: "miku-confluence.export/v1" },
      target: { spaceId: input.targetSpaceId, parentPageId: input.targetParentPageId },
      pages: source.value.pages.map((page) => ({ sourcePageId: page.id, ...(page.parentSourcePageId === undefined ? {} : { parentSourcePageId: page.parentSourcePageId }), sequence: page.sequence, title: page.title, storageArtifact: artifacts.pages[page.id]!.storage, apiArtifact: artifacts.pages[page.id]!.api })),
      artifacts: { sourceManifest: artifacts.sourceManifest, tree: artifacts.tree, mapping: artifacts.mapping, diagnostics: artifacts.diagnostics },
      assessment: { generation: "complete", applyAction: "create", applyEligible: true, blockerCount: 0, pageCount: source.value.pages.length },
      safety: { requiredPermission: "CREATE", confirmation: "plan-digest", automaticRetry: false, automaticRollback: false },
    };
    const planDigest = sha256(canonicalJson(plan));
    await writer.writePlan({ ...plan, planDigest: { algorithm: "sha256", canonicalization: "RFC8785", value: planDigest } });
    await writer.finalize();
    const result: SnapshotImportPrepareResult = { action: "create", applyEligible: true, outputDirectory: input.outputDirectory, pageCount: source.value.pages.length, planDigest };
    return { schemaVersion: 1, operation: prepareOperationName, kind: "workflow", success: true, result, diagnostics: [] };
  } catch {
    if (writer !== undefined) await writer.abort();
    return snapshotImportFailure(prepareOperationName, [{ severity: "error", code: "FILESYSTEM_ERROR", message: "The snapshot import plan could not be written safely.", operation: prepareOperationName }]);
  }
}

async function readSource(input: PrepareSnapshotImportInput): Promise<{ readonly ok: true; readonly value: { readonly exportManifest: string; readonly pages: readonly SourcePage[]; readonly tree: string } } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const directory = resolve(input.snapshotDirectory);
  const stat = await safeLstat(directory);
  if (stat === undefined || !stat.isDirectory() || stat.isSymbolicLink()) return invalid("SNAPSHOT_INVALID", "The snapshot directory must be a non-symbolic-link directory.");
  const exportText = await regularText(directory, "export.json");
  const treeText = await regularText(directory, "tree.json");
  const manifest = parseJson(exportText);
  const tree = parseJson(treeText);
  if (!isRecord(manifest) || manifest.schemaVersion !== "miku-confluence.export/v1" || manifest.complete !== true || manifest.rootPageId !== input.sourceRootPageId || !isRecord(manifest.api) || manifest.api.openApiSha256 !== confluenceV2OpenApiSource.sha256) return invalid("SNAPSHOT_INVALID", "The snapshot must be a complete export rooted at sourceRootPageId from the pinned Confluence v2 API specification.");
  if (!isRecord(tree) || tree.schemaVersion !== "miku-confluence.tree/v1" || tree.rootPageId !== input.sourceRootPageId || !Array.isArray(tree.nodes)) return invalid("SNAPSHOT_INVALID", "The snapshot tree is missing or invalid.");
  const pages: SourcePage[] = [];
  const ids = new Set<string>();
  for (const node of tree.nodes) {
    if (!isRecord(node) || node.artifactStatus !== "written" || !decimal(node.pageId) || !integer(node.traversalIndex) || !integer(node.depth) || !Array.isArray(node.children)) return invalid("SNAPSHOT_INVALID", "The snapshot tree contains an invalid page node.");
    const id = node.pageId;
    if (ids.has(id)) return invalid("SNAPSHOT_INVALID", "The snapshot tree contains duplicate page IDs.");
    ids.add(id);
    const parent = node.traversalParentPageId;
    if (parent !== null && !decimal(parent)) return invalid("SNAPSHOT_INVALID", "The snapshot tree contains an invalid parent page ID.");
    pages.push({ id, sequence: node.traversalIndex, ...(parent === null ? {} : { parentSourcePageId: parent }), title: "", storage: "", api: "" });
  }
  pages.sort((left, right) => left.sequence - right.sequence || left.id.localeCompare(right.id));
  if (pages.length === 0 || pages[0]?.id !== input.sourceRootPageId || pages.some((page, index) => index > 0 && page.parentSourcePageId === undefined)) return invalid("SNAPSHOT_INVALID", "The source root must be the only tree node without a parent.");
  for (const page of pages) {
    if (page.parentSourcePageId === undefined) continue;
    const parentIndex = pages.findIndex((candidate) => candidate.id === page.parentSourcePageId);
    if (!ids.has(page.parentSourcePageId) || parentIndex < 0 || parentIndex >= pages.findIndex((candidate) => candidate.id === page.id)) return invalid("SNAPSHOT_INVALID", "The snapshot tree must create parents before their children.");
  }
  if (await hasAttachments(directory, pages.map((page) => page.id))) return invalid("ATTACHMENT_IMPORT_UNSUPPORTED", "Snapshots containing attachment artifacts cannot be imported by the create-only profile.");
  const resolved: SourcePage[] = [];
  for (const page of pages) {
    const apiText = await regularText(directory, `pages/${page.id}/page.api-v2.json`);
    const storage = await regularText(directory, `pages/${page.id}/body.storage.xml`);
    const api = parseJson(apiText);
    if (!isRecord(api) || api.id !== page.id || api.status !== "current" || typeof api.title !== "string" || api.title.length === 0 || /[\r\n]/u.test(api.title) || !isRecord(api.body) || !isRecord(api.body.storage) || api.body.storage.value !== storage) return invalid("SNAPSHOT_INVALID", `The source page ${page.id} is missing a current API body or matching Storage XML.`);
    if (storage === undefined || hasUnremappedReference(storage)) return invalid("SOURCE_REFERENCE_UNSUPPORTED", `The source page ${page.id} contains a page or attachment reference that import v1 cannot remap.`);
    resolved.push({ ...page, api: apiText!, storage, title: api.title });
  }
  return { ok: true, value: { exportManifest: exportText!, tree: treeText!, pages: resolved } };
}

async function writeSourceArtifacts(writer: ImportPlanWriter, source: { readonly exportManifest: string; readonly pages: readonly SourcePage[]; readonly tree: string }): Promise<{ readonly diagnostics: Artifact; readonly mapping: Artifact; readonly pages: Readonly<Record<string, { readonly api: Artifact; readonly storage: Artifact }>>; readonly sourceManifest: Artifact; readonly tree: Artifact }> {
  const pages: Record<string, { api: Artifact; storage: Artifact }> = {};
  for (const page of source.pages) pages[page.id] = { api: await writer.writeArtifact(`pages/${page.id}/source.api-v2.json`, page.api), storage: await writer.writeArtifact(`pages/${page.id}/source.storage.xml`, page.storage) };
  return {
    sourceManifest: await writer.writeArtifact("source-manifest.json", source.exportManifest),
    tree: await writer.writeArtifact("tree.json", source.tree),
    mapping: await writer.writeArtifact("mapping.json", `${stringifyJson({ schemaVersion: "miku-confluence.snapshot-import-mapping/v1", pages: source.pages.map((page) => ({ sourcePageId: page.id, ...(page.parentSourcePageId === undefined ? {} : { parentSourcePageId: page.parentSourcePageId }), sequence: page.sequence, title: page.title, storageSha256: sha256(page.storage) })) })}\n`),
    diagnostics: await writer.writeArtifact("diagnostics.json", `${stringifyJson({ schemaVersion: "miku-confluence.snapshot-import-diagnostics/v1", eligible: true, summary: { error: 0, warning: 0 }, items: [] })}\n`),
    pages,
  };
}

class ImportPlanWriter {
  private constructor(private readonly plan: SnapshotWriterPlan, private readonly stagingDirectory: string) {}
  static async create(plan: SnapshotWriterPlan): Promise<ImportPlanWriter> { return new ImportPlanWriter(plan, await mkdtemp(resolve(dirname(plan.finalDirectory), `.${basename(plan.finalDirectory)}.miku-confluence-staging-`))); }
  async writeArtifact(path: string, value: string): Promise<Artifact> { const target = resolve(this.stagingDirectory, "artifacts", path); await mkdir(dirname(target), { recursive: true }); await writeFile(target, value, "utf8"); return { path: `artifacts/${path}`, sha256: sha256(value) }; }
  async writePlan(value: unknown): Promise<void> { await writeFile(resolve(this.stagingDirectory, "snapshot-import-plan.json"), `${stringifyJson(value)}\n`, "utf8"); }
  async finalize(): Promise<void> { if (await safeLstat(this.plan.finalDirectory) !== undefined) throw new Error("final output exists"); await rename(this.stagingDirectory, this.plan.finalDirectory); }
  async abort(): Promise<void> { await rm(this.stagingDirectory, { recursive: true, force: true }); }
}

async function hasAttachments(directory: string, pageIds: readonly string[]): Promise<boolean> { for (const id of pageIds) { const attachment = await lstatWithin(directory, `pages/${id}/attachments`); if (attachment?.isDirectory()) { const entries = await readdir(resolve(directory, "pages", id, "attachments")); if (entries.length > 0) return true; } } return false; }
async function safeLstat(path: string) { try { return await lstat(path); } catch { return undefined; } }
async function lstatWithin(directory: string, relativePath: string) {
  if (!/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/u.test(relativePath)) return undefined;
  let current = directory;
  for (const part of relativePath.split("/")) {
    const parent = await safeLstat(current);
    if (parent === undefined || !parent.isDirectory() || parent.isSymbolicLink()) return undefined;
    current = resolve(current, part);
    const stat = await safeLstat(current);
    if (stat === undefined || stat.isSymbolicLink()) return undefined;
  }
  return safeLstat(current);
}
async function regularText(directory: string, relativePath: string): Promise<string | undefined> { const stat = await lstatWithin(directory, relativePath); if (stat === undefined || !stat.isFile()) return undefined; try { return await readFile(resolve(directory, relativePath), "utf8"); } catch { return undefined; } }
function parseJson(text: string | undefined): unknown { try { return text === undefined ? undefined : JSON.parse(text); } catch { return undefined; } }
function invalid(code: string, message: string): { readonly ok: false; readonly diagnostic: Diagnostic } { return { ok: false, diagnostic: { severity: "error", code, message, operation: prepareOperationName } }; }
function decimal(value: unknown): value is string { return typeof value === "string" && /^[0-9]+$/u.test(value); }
function integer(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function hasUnremappedReference(storage: string): boolean { return /<(?:ri:page|ri:attachment)\b|\bri:content-id\s*=/u.test(storage); }
