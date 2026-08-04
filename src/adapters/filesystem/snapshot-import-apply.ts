import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { planSnapshotOutput, type SnapshotWriterPlan } from "./snapshot-writer.js";
import { stringifyJson } from "../../core/json.js";
import { canonicalJson, sha256 } from "../../core/markdown/markdown-storage-profile.js";
import type { ApiExecutionEnvelope, Diagnostic, SnapshotImportApplyResult, WorkflowExecutionEnvelope } from "../../core/types.js";
import { confluenceV2OpenApiSource } from "../../generated/confluence-v2-operations.js";
import { applyOperationName, snapshotImportFailure, type ApplySnapshotImportInput } from "../../core/workflows/snapshot-import.js";

interface Artifact { readonly path: string; readonly sha256: string; }
interface ImportPage { readonly api: Artifact; readonly id: string; readonly parentSourcePageId?: string; readonly sequence: number; readonly storage: Artifact; readonly title: string; }
interface LoadedPlan { readonly pages: readonly ImportPage[]; readonly planDigest: string; readonly planDirectory: string; readonly targetParentPageId: string; readonly targetSpaceId: string; }
export interface SnapshotImportApiPort { createPage(input: unknown): Promise<ApiExecutionEnvelope>; getPageById(pageId: string): Promise<ApiExecutionEnvelope>; }
export interface SnapshotImportInspection { readonly outputPlan: SnapshotWriterPlan; readonly plan: LoadedPlan; }

export async function inspectSnapshotImportApply(input: ApplySnapshotImportInput): Promise<{ readonly ok: true; readonly value: SnapshotImportInspection } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const plan = await loadPlan(input);
  if (plan.ok === false) return plan;
  const outputPlan = await planSnapshotOutput(input.attemptDirectory, applyOperationName);
  if (outputPlan.ok === false) return outputPlan;
  return { ok: true, value: { plan: plan.value, outputPlan: outputPlan.value } };
}

export async function applyInspectedSnapshotImport(inspection: SnapshotImportInspection, api?: SnapshotImportApiPort): Promise<WorkflowExecutionEnvelope> {
  let writer: AttemptWriter;
  try { writer = await AttemptWriter.create(inspection.outputPlan); } catch { return snapshotImportFailure(applyOperationName, [diagnostic("FILESYSTEM_ERROR", "The snapshot import attempt directory could not be created.")]); }
  if (api === undefined) { const diagnostics = [diagnostic("API_PORT_UNAVAILABLE", "The snapshot import could not obtain a Confluence API port.")]; await writer.writeAttempt(attempt(inspection.plan, "unresolved", 0, 0, {}, diagnostics)); await writer.finalize(); return failure(inspection.plan, "unresolved", 0, 0, inspection.outputPlan.outputDirectory, diagnostics); }
  const mapping: Record<string, string> = {};
  let requestCount = 0;
  try {
    for (const page of inspection.plan.pages) {
      const parentId = page.parentSourcePageId === undefined ? inspection.plan.targetParentPageId : mapping[page.parentSourcePageId];
      if (parentId === undefined) return await stop(writer, inspection, mapping, requestCount, "partial", [diagnostic("PARENT_MAPPING_MISSING", "A source parent was not created, so import stopped without creating its child.", page.id)]);
      const candidate = await readCandidate(inspection.plan, page);
      if (candidate.ok === false) return await stop(writer, inspection, mapping, requestCount, "unresolved", [candidate.diagnostic]);
      const created = await api.createPage({ body: { spaceId: inspection.plan.targetSpaceId, parentId, status: "current", title: page.title, body: { representation: "storage", value: candidate.value } } });
      requestCount += 1;
      if (!created.success) return await stop(writer, inspection, mapping, requestCount, Object.keys(mapping).length === 0 ? "unresolved" : "partial", apiDiagnostics("CREATE_REQUEST_FAILED", "The create request failed; no retry was attempted.", page.id, created.diagnostics));
      const targetId = responseId(created);
      if (targetId === undefined) return await stop(writer, inspection, mapping, requestCount, Object.keys(mapping).length === 0 ? "unresolved" : "partial", [diagnostic("CREATE_RESPONSE_INVALID", "The create response did not contain a decimal page ID.", page.id)]);
      const fetched = await api.getPageById(targetId);
      requestCount += 1;
      if (!fetched.success) return await stop(writer, inspection, mapping, requestCount, "partial", apiDiagnostics("POSTCONDITION_READ_FAILED", "The created page could not be re-read; no retry was attempted.", page.id, fetched.diagnostics));
      const accepted = acceptedStorage(fetched, targetId, page.title);
      if (accepted === undefined || accepted !== candidate.value) return await stop(writer, inspection, mapping, requestCount, "partial", [diagnostic("POSTCONDITION_DIVERGENCE", "The created page did not return the reviewed title and byte-identical Storage XML.", page.id)]);
      mapping[page.id] = targetId;
      await writer.writeArtifact(`pages/${page.id}/accepted.storage.xml`, accepted);
      await writer.writeArtifact(`pages/${page.id}/postcondition.json`, `${stringifyJson({ schemaVersion: "miku-confluence.snapshot-import-postcondition/v1", sourcePageId: page.id, targetPageId: targetId, title: page.title, sourceStorageSha256: sha256(candidate.value), acceptedStorageSha256: sha256(accepted), byteIdentical: true })}\n`);
    }
    await writer.writeMapping(mapping);
    const diagnostics = [info("POSTCONDITION_VERIFIED", "Every imported page was re-read with byte-identical Storage XML.")];
    await writer.writeAttempt(attempt(inspection.plan, "created", inspection.plan.pages.length, requestCount, mapping, diagnostics));
    await writer.finalize();
    return success(inspection.plan, requestCount, inspection.outputPlan.outputDirectory, diagnostics);
  } catch {
    await writer.abort();
    return snapshotImportFailure(applyOperationName, [diagnostic("FILESYSTEM_ERROR", "The snapshot import attempt artifacts could not be written safely.")]);
  }
}

async function readCandidate(plan: LoadedPlan, page: ImportPage): Promise<{ readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const content = await artifactContent(plan.planDirectory, page.storage);
  if (content === undefined || sha256(content) !== page.storage.sha256) return { ok: false, diagnostic: diagnostic("PLAN_ARTIFACT_MISMATCH", "A reviewed source Storage artifact no longer matches its digest.", page.id) };
  return { ok: true, value: content };
}

async function stop(writer: AttemptWriter, inspection: SnapshotImportInspection, mapping: Record<string, string>, requestCount: number, outcome: "partial" | "unresolved", diagnostics: readonly Diagnostic[]): Promise<WorkflowExecutionEnvelope> {
  await writer.writeMapping(mapping);
  await writer.writeAttempt(attempt(inspection.plan, outcome, Object.keys(mapping).length, requestCount, mapping, diagnostics));
  await writer.finalize();
  return failure(inspection.plan, outcome, Object.keys(mapping).length, requestCount, inspection.outputPlan.outputDirectory, diagnostics);
}

async function loadPlan(input: ApplySnapshotImportInput): Promise<{ readonly ok: true; readonly value: LoadedPlan } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const directory = resolve(input.planDirectory);
  const stat = await safeLstat(directory);
  if (stat === undefined || !stat.isDirectory() || stat.isSymbolicLink()) return invalidPlan("The plan directory must be a non-symbolic-link directory.");
  const raw = parseJson(await regularText(directory, "snapshot-import-plan.json"));
  if (!isRecord(raw) || raw.schemaVersion !== "miku-confluence.snapshot-import-plan/v1" || !isRecord(raw.planDigest)) return invalidPlan("snapshot-import-plan.json is missing or invalid.");
  const declared = digestValue(raw.planDigest);
  const { planDigest: _digest, ...covered } = raw;
  if (declared === undefined || sha256(canonicalJson(covered)) !== declared || declared !== input.expectedPlanDigest) return mismatch("The supplied plan digest does not match the immutable import plan.");
  if (!isRecord(raw.source) || !decimal(raw.source.rootPageId) || raw.source.snapshotSchemaVersion !== "miku-confluence.export/v1" || raw.source.openApiSha256 !== confluenceV2OpenApiSource.sha256 || !isRecord(raw.target) || !decimal(raw.target.spaceId) || !decimal(raw.target.parentPageId) || !isRecord(raw.assessment) || raw.assessment.applyAction !== "create" || raw.assessment.applyEligible !== true || !integer(raw.assessment.pageCount) || !isRecord(raw.safety) || raw.safety.requiredPermission !== "CREATE" || raw.safety.confirmation !== "plan-digest" || raw.safety.automaticRetry !== false || raw.safety.automaticRollback !== false || !Array.isArray(raw.pages) || raw.pages.length === 0 || raw.assessment.pageCount !== raw.pages.length || !isRecord(raw.artifacts)) return invalidPlan("The import plan source, target, safety contract, or pages are invalid.");
  const pages: ImportPage[] = [];
  for (const entry of raw.pages) {
    if (!isRecord(entry) || !decimal(entry.sourcePageId) || !integer(entry.sequence) || typeof entry.title !== "string" || entry.title.length === 0 || /[\r\n]/u.test(entry.title) || !isRecord(entry.storageArtifact) || !isRecord(entry.apiArtifact)) return invalidPlan("The import plan page entry is invalid.");
    const parent = entry.parentSourcePageId;
    if (parent !== undefined && !decimal(parent)) return invalidPlan("The import plan parent source ID is invalid.");
    const storage = artifact(entry.storageArtifact); const api = artifact(entry.apiArtifact);
    if (storage === undefined || api === undefined) return invalidPlan("The import plan artifact reference is invalid.");
    pages.push({ id: entry.sourcePageId, ...(parent === undefined ? {} : { parentSourcePageId: parent }), sequence: entry.sequence, title: entry.title, storage, api });
  }
  pages.sort((left, right) => left.sequence - right.sequence || left.id.localeCompare(right.id));
  if (new Set(pages.map((page) => page.id)).size !== pages.length || pages[0]?.id !== raw.source.rootPageId || pages[0]?.parentSourcePageId !== undefined) return invalidPlan("The import plan source order is invalid.");
  const ids = new Set(pages.map((page) => page.id));
  for (const page of pages) if (page.parentSourcePageId !== undefined && (!ids.has(page.parentSourcePageId) || pages.findIndex((candidate) => candidate.id === page.parentSourcePageId) >= pages.findIndex((candidate) => candidate.id === page.id))) return invalidPlan("The import plan does not create parents before children.");
  const planArtifacts = [raw.artifacts.sourceManifest, raw.artifacts.tree, raw.artifacts.mapping, raw.artifacts.diagnostics];
  for (const rawArtifact of planArtifacts) {
    if (!isRecord(rawArtifact)) return invalidPlan("The import plan shared artifact reference is invalid.");
    const reference = artifact(rawArtifact);
    if (reference === undefined) return invalidPlan("The import plan shared artifact reference is invalid.");
    const content = await artifactContent(directory, reference);
    if (content === undefined || sha256(content) !== reference.sha256) return artifactMismatch("A reviewed shared artifact no longer matches its digest.");
  }
  for (const page of pages) for (const reference of [page.storage, page.api]) { const content = await artifactContent(directory, reference); if (content === undefined || sha256(content) !== reference.sha256) return artifactMismatch("A reviewed source artifact no longer matches its digest."); }
  return { ok: true, value: { pages, planDigest: declared, targetSpaceId: raw.target.spaceId, targetParentPageId: raw.target.parentPageId, planDirectory: directory } };
}

class AttemptWriter { private constructor(private readonly plan: SnapshotWriterPlan, private readonly staging: string) {} static async create(plan: SnapshotWriterPlan): Promise<AttemptWriter> { return new AttemptWriter(plan, await mkdtemp(resolve(dirname(plan.finalDirectory), `.${basename(plan.finalDirectory)}.miku-confluence-staging-`))); } async writeArtifact(path: string, content: string): Promise<void> { const target = resolve(this.staging, "artifacts", path); await mkdir(dirname(target), { recursive: true }); await writeFile(target, content, "utf8"); } async writeMapping(mapping: Record<string, string>): Promise<void> { await this.writeArtifact("mapping.json", `${stringifyJson({ schemaVersion: "miku-confluence.snapshot-import-created-mapping/v1", mapping })}\n`); } async writeAttempt(value: unknown): Promise<void> { await writeFile(resolve(this.staging, "attempt.json"), `${stringifyJson(value)}\n`, "utf8"); } async finalize(): Promise<void> { if (await safeLstat(this.plan.finalDirectory) !== undefined) throw new Error("final output exists"); await rename(this.staging, this.plan.finalDirectory); } async abort(): Promise<void> { await rm(this.staging, { recursive: true, force: true }); } }
function attempt(plan: LoadedPlan, outcome: SnapshotImportApplyResult["outcome"], createdPageCount: number, requestCount: number, mapping: Record<string, string>, diagnostics: readonly Diagnostic[]) { return { schemaVersion: "miku-confluence.snapshot-import-attempt/v1", operation: applyOperationName, planDigest: plan.planDigest, target: { spaceId: plan.targetSpaceId, parentPageId: plan.targetParentPageId }, outcome, createdPageCount, requestCount, mapping, diagnostics }; }
function success(plan: LoadedPlan, requestCount: number, attemptDirectory: string, diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope { const result: SnapshotImportApplyResult = { attemptDirectory, outcome: "created", createdPageCount: plan.pages.length, planDigest: plan.planDigest, requestCount }; return { schemaVersion: 1, operation: applyOperationName, kind: "workflow", success: true, result, diagnostics }; }
function failure(plan: LoadedPlan, outcome: "partial" | "unresolved", createdPageCount: number, requestCount: number, attemptDirectory: string, diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope { const result: SnapshotImportApplyResult = { attemptDirectory, outcome, createdPageCount, planDigest: plan.planDigest, requestCount }; return { schemaVersion: 1, operation: applyOperationName, kind: "workflow", success: false, result, diagnostics }; }
function responseId(envelope: ApiExecutionEnvelope): string | undefined { return isRecord(envelope.response?.body) && decimal(envelope.response.body.id) ? envelope.response.body.id : undefined; }
function acceptedStorage(envelope: ApiExecutionEnvelope, id: string, title: string): string | undefined { const body = envelope.response?.body; return isRecord(body) && body.id === id && body.title === title && body.status === "current" && isRecord(body.body) && isRecord(body.body.storage) && typeof body.body.storage.value === "string" ? body.body.storage.value : undefined; }
async function artifactContent(directory: string, reference: Artifact | string): Promise<string | undefined> { if (typeof reference === "string") return undefined; return regularText(directory, reference.path); }
async function safeLstat(path: string) { try { return await lstat(path); } catch { return undefined; } }
async function regularText(directory: string, relativePath: string): Promise<string | undefined> { if (!/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/u.test(relativePath)) return undefined; let current = directory; for (const part of relativePath.split("/")) { const parent = await safeLstat(current); if (parent === undefined || !parent.isDirectory() || parent.isSymbolicLink()) return undefined; current = resolve(current, part); const stat = await safeLstat(current); if (stat === undefined || stat.isSymbolicLink()) return undefined; } const stat = await safeLstat(current); if (stat === undefined || !stat.isFile()) return undefined; try { return await readFile(current, "utf8"); } catch { return undefined; } }
function parseJson(value: string | undefined): unknown { try { return value === undefined ? undefined : JSON.parse(value); } catch { return undefined; } }
function artifact(value: Record<string, unknown>): Artifact | undefined { return typeof value.path === "string" && /^[a-f0-9]{64}$/u.test(String(value.sha256)) ? { path: value.path, sha256: String(value.sha256) } : undefined; }
function digestValue(value: Record<string, unknown>): string | undefined { return value.algorithm === "sha256" && value.canonicalization === "RFC8785" && typeof value.value === "string" && /^[a-f0-9]{64}$/u.test(value.value) ? value.value : undefined; }
function decimal(value: unknown): value is string { return typeof value === "string" && /^[0-9]+$/u.test(value); }
function integer(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function diagnostic(code: string, message: string, pageId?: string): Diagnostic { return { severity: "error", code, message, operation: applyOperationName, ...(pageId === undefined ? {} : { pageId }) }; }
function info(code: string, message: string): Diagnostic { return { severity: "info", code, message, operation: applyOperationName }; }
function apiDiagnostics(code: string, message: string, pageId: string, entries: readonly Diagnostic[]): readonly Diagnostic[] { return [diagnostic(code, message, pageId), ...entries.map((entry) => ({ ...entry, operation: applyOperationName, pageId }))]; }
function invalidPlan(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } { return { ok: false, diagnostic: diagnostic("INVALID_IMPORT_PLAN", message) }; }
function mismatch(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } { return { ok: false, diagnostic: diagnostic("PLAN_DIGEST_MISMATCH", message) }; }
function artifactMismatch(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } { return { ok: false, diagnostic: diagnostic("PLAN_ARTIFACT_MISMATCH", message) }; }
