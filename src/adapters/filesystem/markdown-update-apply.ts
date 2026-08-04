import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { planSnapshotOutput, type SnapshotWriterPlan } from "./snapshot-writer.js";
import { stringifyJson } from "../../core/json.js";
import {
  canonicalJson,
  compareNormalized,
  parseStorageToNormalized,
  parseWorkingMarkdown,
  renderMarkdown,
  renderStorage,
  sha256,
  type NormalizedMarkdownDocument,
} from "../../core/markdown/markdown-storage-profile.js";
import type { ApiExecutionEnvelope, Diagnostic, MarkdownUpdateApplyResult, WorkflowExecutionEnvelope } from "../../core/types.js";
import { applyMarkdownUpdateFailure, operationName, type ApplyMarkdownUpdateInput } from "../../core/workflows/apply-markdown-update.js";

interface ArtifactReference {
  readonly path: string;
  readonly sha256: string;
}

interface LoadedPlan {
  readonly action: "blocked" | "no-op" | "update";
  readonly artifacts: Readonly<Record<string, ArtifactReference>>;
  readonly baseStorage: string;
  readonly baseStorageSha256: string;
  readonly baseVersion: number;
  readonly candidateStorage?: string;
  readonly candidateStorageSha256?: string;
  readonly nextVersion?: number;
  readonly pageId: string;
  readonly planDigest: string;
  readonly previewMarkdown?: string;
  readonly title: string;
  readonly workingMarkdown: string;
}

export interface MarkdownUpdateApplyInspection {
  readonly outputPlan: SnapshotWriterPlan;
  readonly plan: LoadedPlan;
}

export interface MarkdownUpdateApiPort {
  getPageById(pageId: string): Promise<ApiExecutionEnvelope>;
  updatePage(input: unknown): Promise<ApiExecutionEnvelope>;
}

interface RemotePage {
  readonly id: string;
  readonly status: "current";
  readonly storage: string;
  readonly title: string;
  readonly version: number;
}

export async function inspectMarkdownUpdateApply(input: ApplyMarkdownUpdateInput): Promise<{ readonly ok: true; readonly value: MarkdownUpdateApplyInspection } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const loaded = await loadPlan(input);
  if (loaded.ok === false) return loaded;
  const outputPlan = await planSnapshotOutput(input.attemptDirectory, operationName);
  if (outputPlan.ok === false) return outputPlan;
  return { ok: true, value: { plan: loaded.value, outputPlan: outputPlan.value } };
}

export async function applyInspectedMarkdownUpdate(
  inspection: MarkdownUpdateApplyInspection,
  api?: MarkdownUpdateApiPort,
): Promise<WorkflowExecutionEnvelope> {
  let writer: MarkdownUpdateAttemptWriter;
  try {
    writer = await MarkdownUpdateAttemptWriter.create(inspection.outputPlan);
  } catch {
    return applyMarkdownUpdateFailure([diagnostic("FILESYSTEM_ERROR", "The apply attempt directory could not be created.", inspection.plan)]);
  }

  try {
    if (inspection.plan.action === "blocked") {
      const diagnostics = [diagnostic("PLAN_NOT_APPLY_ELIGIBLE", "The reviewed plan is blocked and cannot be applied.", inspection.plan)];
      await writer.writeAttempt(attemptRecord(inspection.plan, "blocked", 0, diagnostics));
      await writer.finalize();
      return failure(inspection.plan, "blocked", 0, diagnostics, inspection.outputPlan.outputDirectory);
    }
    if (inspection.plan.action === "no-op") {
      const diagnostics = [info("NO_REMOTE_UPDATE", "The reviewed plan is a no-op; no Confluence request was made.", inspection.plan)];
      await writer.writeAttempt(attemptRecord(inspection.plan, "no-op", 0, diagnostics));
      await writer.finalize();
      return success(inspection.plan, "no-op", 0, diagnostics, inspection.outputPlan.outputDirectory);
    }
    if (api === undefined) {
      const diagnostics = [diagnostic("API_PORT_UNAVAILABLE", "The reviewed update could not obtain a Confluence API port.", inspection.plan)];
      await writer.writeAttempt(attemptRecord(inspection.plan, "unresolved", 0, diagnostics));
      await writer.finalize();
      return failure(inspection.plan, "unresolved", 0, diagnostics, inspection.outputPlan.outputDirectory);
    }
    return await applyUpdate(inspection.plan, inspection.outputPlan.outputDirectory, writer, api);
  } catch {
    await writer.abort();
    return applyMarkdownUpdateFailure([diagnostic("FILESYSTEM_ERROR", "The apply attempt artifacts could not be written safely.", inspection.plan)]);
  }
}

async function applyUpdate(plan: LoadedPlan, attemptDirectory: string, writer: MarkdownUpdateAttemptWriter, api: MarkdownUpdateApiPort): Promise<WorkflowExecutionEnvelope> {
  const before = await api.getPageById(plan.pageId);
  if (!before.success) {
    const diagnostics = apiFailure("REMOTE_PRECONDITION_READ_FAILED", "The current page could not be re-read before the update; no PUT was issued.", plan, before.diagnostics);
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 1, diagnostics));
    await writer.finalize();
    return failure(plan, "unresolved", 1, diagnostics, attemptDirectory);
  }
  const current = remotePage(before, plan);
  if (current.ok === false) {
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 1, [current.diagnostic]));
    await writer.finalize();
    return failure(plan, "unresolved", 1, [current.diagnostic], attemptDirectory);
  }
  await writer.writeArtifact("remote-before.storage.xml", current.value.storage);
  if (current.value.version !== plan.baseVersion) {
    const diagnostics = [diagnostic("VERSION_CONFLICT", "The current page version differs from the reviewed base version; no PUT was issued.", plan)];
    await writer.writeAttempt(attemptRecord(plan, "blocked", 1, diagnostics, current.value));
    await writer.finalize();
    return failure(plan, "blocked", 1, diagnostics, attemptDirectory);
  }
  if (sha256(current.value.storage) !== plan.baseStorageSha256) {
    const diagnostics = [diagnostic("BASE_STORAGE_CONFLICT", "The current Storage XML digest differs from the reviewed base; no PUT was issued.", plan)];
    await writer.writeAttempt(attemptRecord(plan, "blocked", 1, diagnostics, current.value));
    await writer.finalize();
    return failure(plan, "blocked", 1, diagnostics, attemptDirectory);
  }

  const update = await api.updatePage({
    path: { id: plan.pageId },
    body: {
      id: plan.pageId,
      status: "current",
      title: plan.title,
      body: { representation: "storage", value: plan.candidateStorage },
      version: { number: plan.nextVersion },
    },
  });
  if (!update.success) {
    const diagnostics = apiFailure("UPDATE_REQUEST_FAILED", "The update request did not return success. The outcome is unresolved and was not retried.", plan, update.diagnostics);
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 2, diagnostics, current.value));
    await writer.finalize();
    return failure(plan, "unresolved", 2, diagnostics, attemptDirectory);
  }

  const after = await api.getPageById(plan.pageId);
  if (!after.success) {
    const diagnostics = apiFailure("POSTCONDITION_READ_FAILED", "The page could not be re-read after a successful PUT. The update outcome is unresolved and was not retried.", plan, after.diagnostics);
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 3, diagnostics, current.value));
    await writer.finalize();
    return failure(plan, "unresolved", 3, diagnostics, attemptDirectory);
  }
  const accepted = remotePage(after, plan);
  if (accepted.ok === false) {
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 3, [accepted.diagnostic], current.value));
    await writer.finalize();
    return failure(plan, "unresolved", 3, [accepted.diagnostic], attemptDirectory);
  }
  const acceptedNormalized = parseStorageToNormalized(accepted.value.storage, plan.title);
  if (acceptedNormalized.ok === false) {
    const diagnostics = [diagnostic("POSTCONDITION_DIVERGENCE", "The returned Storage XML is outside the writable profile.", plan)];
    await writer.writeArtifact("accepted.storage.xml", accepted.value.storage);
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 3, diagnostics, current.value, accepted.value));
    await writer.finalize();
    return failure(plan, "unresolved", 3, diagnostics, attemptDirectory);
  }

  const canonicalAcceptedStorage = renderStorage(acceptedNormalized.value);
  const acceptedMarkdown = renderMarkdown(acceptedNormalized.value);
  await writer.writeArtifact("accepted.storage.xml", canonicalAcceptedStorage);
  await writer.writeArtifact("accepted.md", acceptedMarkdown);
  const postcondition = postconditionRecord(plan, accepted.value, acceptedNormalized.value, canonicalAcceptedStorage, acceptedMarkdown);
  await writer.writeArtifact("postcondition.json", `${stringifyJson(postcondition)}\n`);
  const divergent = accepted.value.version !== plan.nextVersion
    || !postcondition.comparisons.candidateToAccepted.structurallyEquivalent
    || !postcondition.comparisons.workingToAccepted.structurallyEquivalent;
  const diagnostics = divergent
    ? [diagnostic("POSTCONDITION_DIVERGENCE", "The re-read page does not satisfy the reviewed version or Markdown/Storage postcondition.", plan)]
    : [info("POSTCONDITION_VERIFIED", "The re-read page satisfies the reviewed version and Markdown/Storage postcondition.", plan)];
  if (divergent) {
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 3, diagnostics, current.value, accepted.value, postcondition));
    await writer.finalize();
    return failure(plan, "unresolved", 3, diagnostics, attemptDirectory);
  }
  await writer.writeAttempt(attemptRecord(plan, "updated", 3, diagnostics, current.value, accepted.value, postcondition));
  await writer.finalize();
  return success(plan, "updated", 3, diagnostics, attemptDirectory);
}

async function loadPlan(input: ApplyMarkdownUpdateInput): Promise<{ readonly ok: true; readonly value: LoadedPlan } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const planDirectory = resolve(input.planDirectory);
  const directory = await safeLstat(planDirectory);
  if (directory === undefined || !directory.isDirectory() || directory.isSymbolicLink()) return invalidPlan("The plan directory must be a non-symbolic-link directory.");
  const raw = await readJsonFile(resolve(planDirectory, "update-plan.json"));
  if (!isRecord(raw)) return invalidPlan("update-plan.json is missing or invalid.");
  const declaredDigest = digestValue(raw.planDigest);
  if (declaredDigest === undefined) return invalidPlan("The plan digest is missing or invalid.");
  const { planDigest: _planDigest, ...covered } = raw;
  let calculatedDigest: string;
  try {
    calculatedDigest = sha256(canonicalJson(covered));
  } catch {
    return invalidPlan("The plan cannot be canonicalized safely.");
  }
  if (calculatedDigest !== declaredDigest) return planDigestMismatch("The plan digest does not match its immutable content.");
  if (declaredDigest !== input.expectedPlanDigest) return planDigestMismatch("The supplied plan digest does not match the reviewed plan.");

  const page = raw.page;
  const source = raw.source;
  const assessment = raw.assessment;
  const safety = raw.safety;
  const artifacts = raw.artifacts;
  if (raw.schemaVersion !== "miku-confluence.markdown-update-plan/v1" || raw.profileVersion !== "miku-confluence.markdown-storage-profile/v1" || !isRecord(page) || !isRecord(source) || !isRecord(assessment) || !isRecord(safety) || !isRecord(artifacts)) return invalidPlan("The plan is missing required sections.");
  if (source.snapshotSchemaVersion !== "miku-confluence.export/v1" || !isDigest(source.openApiSha256)) return invalidPlan("The plan source contract is invalid.");
  const pageId = stringValue(page.id);
  const title = stringValue(page.title);
  const baseVersion = integerValue(page.baseVersion);
  if (pageId === undefined || !/^[0-9]+$/u.test(pageId) || title === undefined || title.length === 0 || baseVersion === undefined || baseVersion < 1 || page.status !== "current") return invalidPlan("The reviewed page identity is invalid.");
  if (safety.requiredPermission !== "UPDATE" || safety.confirmation !== "plan-digest" || safety.automaticRetry !== false || safety.automaticMerge !== false) return invalidPlan("The plan safety contract is not supported.");
  const action = assessment.applyAction;
  if (action !== "blocked" && action !== "no-op" && action !== "update") return invalidPlan("The apply action is invalid.");
  if (!validAssessment(action, assessment)) return invalidPlan("The plan assessment is not internally consistent.");
  const references = await loadArtifacts(planDirectory, artifacts, action !== "blocked");
  if (references.ok === false) return references;
  const baseStorage = references.value.contents.baseStorage;
  const workingMarkdown = references.value.contents.workingMarkdown;
  const baseStorageReference = references.value.references.baseStorage;
  if (baseStorage === undefined || workingMarkdown === undefined || baseStorageReference === undefined) return invalidPlan("The required reviewed artifacts are missing.");
  const baseParsed = parseStorageToNormalized(baseStorage, title);
  if (baseParsed.ok === false) return invalidPlan("The reviewed base Storage XML is outside the writable profile.");
  const workingParsed = parseWorkingMarkdown(workingMarkdown, title);
  if (workingParsed.ok === false) return invalidPlan("The reviewed working Markdown is outside the writable profile.");

  let candidateStorage: string | undefined;
  let candidateStorageSha256: string | undefined;
  let previewMarkdown: string | undefined;
  let nextVersion: number | undefined;
  if (action === "update") {
    const request = raw.request;
    if (!isRecord(request) || request.operation !== "api.v2.updatePage" || request.method !== "PUT" || request.pageId !== pageId || request.status !== "current" || request.title !== title || request.bodyRepresentation !== "storage") return invalidPlan("The reviewed update request is invalid.");
    nextVersion = integerValue(request.nextVersion);
    if (nextVersion !== baseVersion + 1) return invalidPlan("The reviewed update version is invalid.");
    candidateStorage = references.value.contents.candidateStorage;
    previewMarkdown = references.value.contents.previewMarkdown;
    if (candidateStorage === undefined || previewMarkdown === undefined) return invalidPlan("The reviewed update artifacts are missing.");
    const candidateParsed = parseStorageToNormalized(candidateStorage, title);
    const previewParsed = parseWorkingMarkdown(previewMarkdown, title);
    if (candidateParsed.ok === false || previewParsed.ok === false) return invalidPlan("The reviewed candidate artifacts are outside the writable profile.");
    candidateStorageSha256 = references.value.references.candidateStorage?.sha256;
  } else if (raw.request !== undefined) {
    return invalidPlan("A no-op or blocked plan must not include an update request.");
  }

  return {
    ok: true,
    value: {
      action,
      artifacts: references.value.references,
      baseStorage,
      baseStorageSha256: baseStorageReference.sha256,
      baseVersion,
      ...(candidateStorage === undefined ? {} : { candidateStorage }),
      ...(candidateStorageSha256 === undefined ? {} : { candidateStorageSha256 }),
      ...(nextVersion === undefined ? {} : { nextVersion }),
      pageId,
      planDigest: declaredDigest,
      ...(previewMarkdown === undefined ? {} : { previewMarkdown }),
      title,
      workingMarkdown,
    },
  };
}

async function loadArtifacts(planDirectory: string, artifacts: Record<string, unknown>, complete: boolean): Promise<{ readonly ok: true; readonly value: { readonly contents: Readonly<Record<string, string>>; readonly references: Readonly<Record<string, ArtifactReference>> } } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const required = complete
    ? ["baseStorage", "initialMarkdown", "workingMarkdown", "candidateStorage", "previewMarkdown", "equivalence", "diff", "diagnostics"]
    : ["baseStorage", "initialMarkdown", "workingMarkdown", "diagnostics"];
  if (Object.keys(artifacts).length !== required.length || required.some((role) => !(role in artifacts))) return invalidPlan("The plan artifact roles are not valid for its action.");
  const references: Record<string, ArtifactReference> = {};
  const contents: Record<string, string> = {};
  for (const role of required) {
    const reference = artifactReference(artifacts[role]);
    if (reference === undefined) return invalidPlan(`The ${role} artifact reference is invalid.`);
    const target = artifactTarget(planDirectory, reference.path);
    if (target === undefined) return invalidPlan(`The ${role} artifact path is unsafe.`);
    const value = await readRegularTextFile(target);
    if (value === undefined || sha256(value) !== reference.sha256) return planArtifactMismatch(`The ${role} artifact no longer matches the reviewed digest.`);
    references[role] = reference;
    contents[role] = value;
  }
  return { ok: true, value: { references, contents } };
}

function validAssessment(action: "blocked" | "no-op" | "update", assessment: Record<string, unknown>): boolean {
  if (action === "update") return assessment.generation === "complete" && assessment.baseChange === "material-change" && assessment.applyEligible === true && assessment.blockerCount === 0 && (assessment.roundTrip === "byte-identical" || assessment.roundTrip === "structurally-equivalent");
  if (action === "no-op") return assessment.generation === "complete" && assessment.baseChange === "no-op" && assessment.applyEligible === false && assessment.blockerCount === 0 && (assessment.roundTrip === "byte-identical" || assessment.roundTrip === "structurally-equivalent");
  return assessment.applyEligible === false && typeof assessment.blockerCount === "number" && Number.isInteger(assessment.blockerCount) && assessment.blockerCount >= 1;
}

function remotePage(envelope: ApiExecutionEnvelope, plan: LoadedPlan): { readonly ok: true; readonly value: RemotePage } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  const body = envelope.response?.body;
  if (!isRecord(body)) return { ok: false, diagnostic: diagnostic("REMOTE_PAGE_INVALID", "The re-read page response is not an object.", plan) };
  const id = stringValue(body.id);
  const title = stringValue(body.title);
  const status = body.status;
  const version = isRecord(body.version) ? integerValue(body.version.number) : undefined;
  const storage = isRecord(body.body) && isRecord(body.body.storage) ? stringValue(body.body.storage.value) : undefined;
  if (id !== plan.pageId || title === undefined || status !== "current" || version === undefined || version < 1 || storage === undefined) {
    return { ok: false, diagnostic: diagnostic("REMOTE_PAGE_INVALID", "The re-read page response is missing the expected current page identity, version, or Storage XML.", plan) };
  }
  return { ok: true, value: { id, title, status, version, storage } };
}

function postconditionRecord(plan: LoadedPlan, accepted: RemotePage, acceptedNormalized: NormalizedMarkdownDocument, canonicalAcceptedStorage: string, acceptedMarkdown: string) {
  const candidateNormalized = parseStorageToNormalized(plan.candidateStorage ?? "", plan.title);
  const workingNormalized = parseWorkingMarkdown(plan.workingMarkdown, plan.title);
  const previewNormalized = parseWorkingMarkdown(plan.previewMarkdown ?? "", plan.title);
  if (candidateNormalized.ok === false || workingNormalized.ok === false || previewNormalized.ok === false) throw new Error("Reviewed artifacts became invalid after inspection.");
  const acceptedStorageSha256 = sha256(canonicalAcceptedStorage);
  const acceptedMarkdownSha256 = sha256(acceptedMarkdown);
  return {
    schemaVersion: "miku-confluence.markdown-update-postcondition/v1",
    page: { id: accepted.id, title: accepted.title, status: accepted.status, version: accepted.version },
    planDigest: plan.planDigest,
    accepted: { storageSha256: acceptedStorageSha256, markdownSha256: acceptedMarkdownSha256 },
    comparisons: {
      candidateToAccepted: compareNormalized(candidateNormalized.value, acceptedNormalized, plan.candidateStorageSha256 ?? "", acceptedStorageSha256),
      workingToAccepted: compareNormalized(workingNormalized.value, acceptedNormalized, sha256(plan.workingMarkdown), acceptedMarkdownSha256),
      previewToAccepted: compareNormalized(previewNormalized.value, acceptedNormalized, sha256(plan.previewMarkdown ?? ""), acceptedMarkdownSha256),
    },
  };
}

function attemptRecord(
  plan: LoadedPlan,
  outcome: MarkdownUpdateApplyResult["outcome"],
  requestCount: number,
  diagnostics: readonly Diagnostic[],
  before?: RemotePage,
  after?: RemotePage,
  postcondition?: unknown,
) {
  return {
    schemaVersion: "miku-confluence.markdown-update-attempt/v1",
    operation: operationName,
    plan: { digest: plan.planDigest, pageId: plan.pageId, action: plan.action },
    outcome,
    requestCount,
    ...(before === undefined ? {} : { before: { version: before.version, storageSha256: sha256(before.storage) } }),
    ...(after === undefined ? {} : { after: { version: after.version, storageSha256: sha256(after.storage) } }),
    ...(postcondition === undefined ? {} : { postcondition }),
    diagnostics,
  };
}

function apiFailure(code: string, message: string, plan: LoadedPlan, apiDiagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
  return [diagnostic(code, message, plan), ...apiDiagnostics.map((item) => ({ ...item, operation: operationName, pageId: plan.pageId }))];
}

function success(plan: LoadedPlan, outcome: "no-op" | "updated", requestCount: number, diagnostics: readonly Diagnostic[], attemptDirectory: string): WorkflowExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: true,
    result: result(plan, outcome, requestCount, attemptDirectory),
    diagnostics,
  };
}

function failure(plan: LoadedPlan, outcome: "blocked" | "unresolved", requestCount: number, diagnostics: readonly Diagnostic[], attemptDirectory: string): WorkflowExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: false,
    result: result(plan, outcome, requestCount, attemptDirectory),
    diagnostics,
  };
}

function result(plan: LoadedPlan, outcome: MarkdownUpdateApplyResult["outcome"], requestCount: number, attemptDirectory: string): MarkdownUpdateApplyResult {
  return { attemptDirectory, outcome, pageId: plan.pageId, planDigest: plan.planDigest, requestCount };
}

function diagnostic(code: string, message: string, plan: LoadedPlan): Diagnostic {
  return { severity: "error", code, message, operation: operationName, pageId: plan.pageId };
}

function info(code: string, message: string, plan: LoadedPlan): Diagnostic {
  return { severity: "info", code, message, operation: operationName, pageId: plan.pageId };
}

function invalidPlan(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "INVALID_UPDATE_PLAN", message, operation: operationName } };
}

function planDigestMismatch(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "PLAN_DIGEST_MISMATCH", message, operation: operationName } };
}

function planArtifactMismatch(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "PLAN_ARTIFACT_MISMATCH", message, operation: operationName } };
}

function digestValue(value: unknown): string | undefined {
  if (!isRecord(value) || value.algorithm !== "sha256" || value.canonicalization !== "RFC8785") return undefined;
  const digest = stringValue(value.value);
  return digest !== undefined && isDigest(digest) ? digest : undefined;
}

function artifactReference(value: unknown): ArtifactReference | undefined {
  if (!isRecord(value)) return undefined;
  const path = stringValue(value.path);
  const digest = stringValue(value.sha256);
  if (path === undefined || digest === undefined || !/^[a-f0-9]{64}$/u.test(digest)) return undefined;
  return { path, sha256: digest };
}

function artifactTarget(planDirectory: string, path: string): string | undefined {
  if (!/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/u.test(path)) return undefined;
  const target = resolve(planDirectory, path);
  return target.startsWith(`${planDirectory}/`) ? target : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function integerValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (!isRecord(value) || value.isLosslessNumber !== true || typeof value.value !== "string" || !/^-?(?:0|[1-9][0-9]*)$/u.test(value.value)) return undefined;
  const converted = Number(value.value);
  return Number.isSafeInteger(converted) ? converted : undefined;
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function safeLstat(path: string) {
  try {
    return await lstat(path);
  } catch {
    return undefined;
  }
}

async function readRegularTextFile(path: string): Promise<string | undefined> {
  const stat = await safeLstat(path);
  if (stat === undefined || !stat.isFile() || stat.isSymbolicLink()) return undefined;
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

async function readJsonFile(path: string): Promise<unknown | undefined> {
  const text = await readRegularTextFile(path);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

class MarkdownUpdateAttemptWriter {
  private constructor(
    private readonly plan: SnapshotWriterPlan,
    private readonly stagingDirectory: string,
  ) {}

  static async create(plan: SnapshotWriterPlan): Promise<MarkdownUpdateAttemptWriter> {
    const stagingDirectory = await mkdtemp(resolve(dirname(plan.finalDirectory), `.${basename(plan.finalDirectory)}.miku-confluence-staging-`));
    return new MarkdownUpdateAttemptWriter(plan, stagingDirectory);
  }

  async writeArtifact(path: "remote-before.storage.xml" | "accepted.storage.xml" | "accepted.md" | "postcondition.json", value: string): Promise<void> {
    const target = resolve(this.stagingDirectory, "artifacts", path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value, "utf8");
  }

  async writeAttempt(value: unknown): Promise<void> {
    await writeFile(resolve(this.stagingDirectory, "attempt.json"), `${stringifyJson(value)}\n`, "utf8");
  }

  async finalize(): Promise<void> {
    if (await safeLstat(this.plan.finalDirectory) !== undefined) throw new Error("final output exists");
    await rename(this.stagingDirectory, this.plan.finalDirectory);
  }

  async abort(): Promise<void> {
    await rm(this.stagingDirectory, { recursive: true, force: true });
  }
}
