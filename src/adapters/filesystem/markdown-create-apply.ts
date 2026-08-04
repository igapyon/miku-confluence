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
import type { ApiExecutionEnvelope, Diagnostic, MarkdownCreateApplyResult, WorkflowExecutionEnvelope } from "../../core/types.js";
import { applyMarkdownCreateFailure, operationName, type ApplyMarkdownCreateInput } from "../../core/workflows/apply-markdown-create.js";

interface ArtifactReference {
  readonly path: string;
  readonly sha256: string;
}

interface LoadedPlan {
  readonly action: "blocked" | "create";
  readonly candidateStorage?: string;
  readonly candidateStorageSha256?: string;
  readonly parentPageId: string;
  readonly planDigest: string;
  readonly spaceId: string;
  readonly title: string;
  readonly workingMarkdown: string;
}

export interface MarkdownCreateApiPort {
  createPage(input: unknown): Promise<ApiExecutionEnvelope>;
  getPageById(pageId: string): Promise<ApiExecutionEnvelope>;
}

export interface MarkdownCreateApplyInspection {
  readonly outputPlan: SnapshotWriterPlan;
  readonly plan: LoadedPlan;
}

interface RemotePage {
  readonly id: string;
  readonly status: "current";
  readonly storage: string;
  readonly title: string;
  readonly version: number | undefined;
}

export async function inspectMarkdownCreateApply(input: ApplyMarkdownCreateInput): Promise<{ readonly ok: true; readonly value: MarkdownCreateApplyInspection } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const plan = await loadPlan(input);
  if (plan.ok === false) return plan;
  const outputPlan = await planSnapshotOutput(input.attemptDirectory, operationName);
  if (outputPlan.ok === false) return outputPlan;
  return { ok: true, value: { plan: plan.value, outputPlan: outputPlan.value } };
}

export async function applyInspectedMarkdownCreate(inspection: MarkdownCreateApplyInspection, api?: MarkdownCreateApiPort): Promise<WorkflowExecutionEnvelope> {
  let writer: MarkdownCreateAttemptWriter;
  try {
    writer = await MarkdownCreateAttemptWriter.create(inspection.outputPlan);
  } catch {
    return applyMarkdownCreateFailure([diagnostic("FILESYSTEM_ERROR", "The create attempt directory could not be created.", inspection.plan)]);
  }
  try {
    if (inspection.plan.action === "blocked") {
      const diagnostics = [diagnostic("PLAN_NOT_APPLY_ELIGIBLE", "The reviewed create plan is blocked and cannot be applied.", inspection.plan)];
      await writer.writeAttempt(attemptRecord(inspection.plan, "blocked", 0, diagnostics));
      await writer.finalize();
      return failure(inspection.plan, "blocked", 0, diagnostics, inspection.outputPlan.outputDirectory);
    }
    if (api === undefined) {
      const diagnostics = [diagnostic("API_PORT_UNAVAILABLE", "The reviewed create could not obtain a Confluence API port.", inspection.plan)];
      await writer.writeAttempt(attemptRecord(inspection.plan, "unresolved", 0, diagnostics));
      await writer.finalize();
      return failure(inspection.plan, "unresolved", 0, diagnostics, inspection.outputPlan.outputDirectory);
    }
    return await createAndVerify(inspection.plan, inspection.outputPlan.outputDirectory, writer, api);
  } catch {
    await writer.abort();
    return applyMarkdownCreateFailure([diagnostic("FILESYSTEM_ERROR", "The create attempt artifacts could not be written safely.", inspection.plan)]);
  }
}

async function createAndVerify(plan: LoadedPlan, attemptDirectory: string, writer: MarkdownCreateAttemptWriter, api: MarkdownCreateApiPort): Promise<WorkflowExecutionEnvelope> {
  const created = await api.createPage({
    body: {
      spaceId: plan.spaceId,
      parentId: plan.parentPageId,
      status: "current",
      title: plan.title,
      body: { representation: "storage", value: plan.candidateStorage },
    },
  });
  if (!created.success) {
    const diagnostics = apiFailure("CREATE_REQUEST_FAILED", "The create request did not return success. The outcome is unresolved and was not retried.", plan, created.diagnostics);
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 1, diagnostics));
    await writer.finalize();
    return failure(plan, "unresolved", 1, diagnostics, attemptDirectory);
  }
  const createdId = pageIdFromCreateResponse(created);
  if (createdId === undefined) {
    const diagnostics = [diagnostic("CREATE_RESPONSE_INVALID", "The successful create response did not contain a decimal page ID; the outcome is unresolved.", plan)];
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 1, diagnostics));
    await writer.finalize();
    return failure(plan, "unresolved", 1, diagnostics, attemptDirectory);
  }
  const fetched = await api.getPageById(createdId);
  if (!fetched.success) {
    const diagnostics = apiFailure("POSTCONDITION_READ_FAILED", "The created page could not be re-read. The outcome is unresolved and was not retried.", plan, fetched.diagnostics);
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 2, diagnostics, createdId));
    await writer.finalize();
    return failure(plan, "unresolved", 2, diagnostics, attemptDirectory, createdId);
  }
  const accepted = remotePage(fetched, plan, createdId);
  if (accepted.ok === false) {
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 2, [accepted.diagnostic], createdId));
    await writer.finalize();
    return failure(plan, "unresolved", 2, [accepted.diagnostic], attemptDirectory, createdId);
  }
  const normalizedAccepted = parseStorageToNormalized(accepted.value.storage, plan.title);
  if (normalizedAccepted.ok === false) {
    const diagnostics = [diagnostic("POSTCONDITION_DIVERGENCE", "The re-read Storage XML is outside the writable profile.", plan, createdId)];
    await writer.writeArtifact("accepted.storage.xml", accepted.value.storage);
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 2, diagnostics, createdId));
    await writer.finalize();
    return failure(plan, "unresolved", 2, diagnostics, attemptDirectory, createdId);
  }
  const canonicalStorage = renderStorage(normalizedAccepted.value);
  const acceptedMarkdown = renderMarkdown(normalizedAccepted.value);
  await writer.writeArtifact("accepted.storage.xml", canonicalStorage);
  await writer.writeArtifact("accepted.md", acceptedMarkdown);
  const postcondition = postconditionRecord(plan, accepted.value, normalizedAccepted.value, canonicalStorage, acceptedMarkdown);
  await writer.writeArtifact("postcondition.json", `${stringifyJson(postcondition)}\n`);
  const divergent = accepted.value.title !== plan.title
    || !postcondition.comparisons.candidateToAccepted.structurallyEquivalent
    || !postcondition.comparisons.workingToAccepted.structurallyEquivalent;
  const diagnostics = divergent
    ? [diagnostic("POSTCONDITION_DIVERGENCE", "The re-read page does not satisfy the reviewed Markdown/Storage postcondition.", plan, createdId)]
    : [info("POSTCONDITION_VERIFIED", "The re-read page satisfies the reviewed Markdown/Storage postcondition.", plan, createdId)];
  if (divergent) {
    await writer.writeAttempt(attemptRecord(plan, "unresolved", 2, diagnostics, createdId, postcondition));
    await writer.finalize();
    return failure(plan, "unresolved", 2, diagnostics, attemptDirectory, createdId);
  }
  await writer.writeAttempt(attemptRecord(plan, "created", 2, diagnostics, createdId, postcondition));
  await writer.finalize();
  return success(plan, "created", 2, diagnostics, attemptDirectory, createdId);
}

async function loadPlan(input: ApplyMarkdownCreateInput): Promise<{ readonly ok: true; readonly value: LoadedPlan } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const directory = resolve(input.planDirectory);
  const stat = await safeLstat(directory);
  if (stat === undefined || !stat.isDirectory() || stat.isSymbolicLink()) return invalidPlan("The plan directory must be a non-symbolic-link directory.");
  const raw = await readJsonFile(resolve(directory, "create-plan.json"));
  if (!isRecord(raw)) return invalidPlan("create-plan.json is missing or invalid.");
  const declared = digestValue(raw.planDigest);
  if (declared === undefined) return invalidPlan("The plan digest is missing or invalid.");
  const { planDigest: _digest, ...covered } = raw;
  let calculated: string;
  try {
    calculated = sha256(canonicalJson(covered));
  } catch {
    return invalidPlan("The plan cannot be canonicalized safely.");
  }
  if (calculated !== declared || declared !== input.expectedPlanDigest) return planDigestMismatch("The supplied plan digest does not match the immutable plan.");
  const target = raw.target;
  const source = raw.source;
  const assessment = raw.assessment;
  const safety = raw.safety;
  const artifacts = raw.artifacts;
  if (raw.schemaVersion !== "miku-confluence.markdown-create-plan/v1" || raw.profileVersion !== "miku-confluence.markdown-storage-profile/v1" || !isRecord(target) || !isRecord(source) || !isRecord(assessment) || !isRecord(safety) || !isRecord(artifacts)) return invalidPlan("The plan is missing required sections.");
  const spaceId = decimalId(target.spaceId);
  const parentPageId = decimalId(target.parentPageId);
  const title = stringValue(target.title);
  if (spaceId === undefined || parentPageId === undefined || title === undefined || title.length === 0 || target.status !== "current" || !isDigest(source.openApiSha256)) return invalidPlan("The reviewed create target is invalid.");
  if (safety.requiredPermission !== "CREATE" || safety.confirmation !== "plan-digest" || safety.automaticRetry !== false) return invalidPlan("The plan safety contract is not supported.");
  const action = assessment.applyAction;
  if (action !== "blocked" && action !== "create") return invalidPlan("The create action is invalid.");
  if (!validAssessment(action, assessment)) return invalidPlan("The plan assessment is not internally consistent.");
  const loadedArtifacts = await loadArtifacts(directory, artifacts, action === "create");
  if (loadedArtifacts.ok === false) return loadedArtifacts;
  const workingMarkdown = loadedArtifacts.value.contents.workingMarkdown;
  if (workingMarkdown === undefined || parseWorkingMarkdown(workingMarkdown, title).ok === false) return invalidPlan("The reviewed working Markdown is outside the writable profile.");
  if (action === "blocked") {
    if (raw.request !== undefined) return invalidPlan("A blocked create plan must not include a create request.");
    return { ok: true, value: { action, parentPageId, planDigest: declared, spaceId, title, workingMarkdown } };
  }
  const request = raw.request;
  const candidateStorage = loadedArtifacts.value.contents.candidateStorage;
  const candidateReference = loadedArtifacts.value.references.candidateStorage;
  if (!isRecord(request) || request.operation !== "api.v2.createPage" || request.method !== "POST" || request.spaceId !== spaceId || request.parentPageId !== parentPageId || request.status !== "current" || request.title !== title || request.bodyRepresentation !== "storage" || candidateStorage === undefined || candidateReference === undefined || parseStorageToNormalized(candidateStorage, title).ok === false) return invalidPlan("The reviewed create request or candidate is invalid.");
  return { ok: true, value: { action, candidateStorage, candidateStorageSha256: candidateReference.sha256, parentPageId, planDigest: declared, spaceId, title, workingMarkdown } };
}

async function loadArtifacts(directory: string, artifacts: Record<string, unknown>, complete: boolean): Promise<{ readonly ok: true; readonly value: { readonly contents: Readonly<Record<string, string>>; readonly references: Readonly<Record<string, ArtifactReference>> } } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const required = complete
    ? ["workingMarkdown", "candidateStorage", "previewMarkdown", "equivalence", "diagnostics"]
    : ["workingMarkdown", "diagnostics"];
  if (Object.keys(artifacts).length !== required.length || required.some((role) => !(role in artifacts))) return invalidPlan("The plan artifact roles are not valid for its action.");
  const references: Record<string, ArtifactReference> = {};
  const contents: Record<string, string> = {};
  for (const role of required) {
    const reference = artifactReference(artifacts[role]);
    if (reference === undefined) return invalidPlan(`The ${role} artifact reference is invalid.`);
    const target = artifactTarget(directory, reference.path);
    if (target === undefined) return invalidPlan(`The ${role} artifact path is unsafe.`);
    const content = await readRegularTextFile(target);
    if (content === undefined || sha256(content) !== reference.sha256) return artifactMismatch(`The ${role} artifact no longer matches the reviewed digest.`);
    references[role] = reference;
    contents[role] = content;
  }
  return { ok: true, value: { references, contents } };
}

function validAssessment(action: "blocked" | "create", assessment: Record<string, unknown>): boolean {
  if (action === "create") return assessment.generation === "complete" && assessment.applyEligible === true && assessment.blockerCount === 0;
  return assessment.generation === "blocked" && assessment.applyEligible === false && typeof assessment.blockerCount === "number" && Number.isInteger(assessment.blockerCount) && assessment.blockerCount >= 1;
}

function pageIdFromCreateResponse(envelope: ApiExecutionEnvelope): string | undefined {
  return isRecord(envelope.response?.body) ? decimalId(envelope.response.body.id) : undefined;
}

function remotePage(envelope: ApiExecutionEnvelope, plan: LoadedPlan, expectedId: string): { readonly ok: true; readonly value: RemotePage } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  const body = envelope.response?.body;
  if (!isRecord(body)) return { ok: false, diagnostic: diagnostic("REMOTE_PAGE_INVALID", "The re-read page response is not an object.", plan, expectedId) };
  const id = decimalId(body.id);
  const title = stringValue(body.title);
  const storage = isRecord(body.body) && isRecord(body.body.storage) ? stringValue(body.body.storage.value) : undefined;
  const version = isRecord(body.version) ? integerValue(body.version.number) : undefined;
  if (id !== expectedId || title === undefined || body.status !== "current" || storage === undefined) return { ok: false, diagnostic: diagnostic("REMOTE_PAGE_INVALID", "The re-read page response is missing the expected page identity, current status, or Storage XML.", plan, expectedId) };
  return { ok: true, value: { id, title, status: "current", storage, version } };
}

function postconditionRecord(plan: LoadedPlan, accepted: RemotePage, normalizedAccepted: NormalizedMarkdownDocument, canonicalStorage: string, acceptedMarkdown: string) {
  const candidate = parseStorageToNormalized(plan.candidateStorage ?? "", plan.title);
  const working = parseWorkingMarkdown(plan.workingMarkdown, plan.title);
  if (candidate.ok === false || working.ok === false) throw new Error("Reviewed create artifacts became invalid after inspection.");
  const acceptedStorageSha256 = sha256(canonicalStorage);
  const acceptedMarkdownSha256 = sha256(acceptedMarkdown);
  return {
    schemaVersion: "miku-confluence.markdown-create-postcondition/v1",
    page: { id: accepted.id, title: accepted.title, status: accepted.status, ...(accepted.version === undefined ? {} : { version: accepted.version }) },
    planDigest: plan.planDigest,
    accepted: { storageSha256: acceptedStorageSha256, markdownSha256: acceptedMarkdownSha256 },
    comparisons: {
      candidateToAccepted: compareNormalized(candidate.value, normalizedAccepted, plan.candidateStorageSha256 ?? "", acceptedStorageSha256),
      workingToAccepted: compareNormalized(working.value, normalizedAccepted, sha256(plan.workingMarkdown), acceptedMarkdownSha256),
    },
  };
}

function attemptRecord(plan: LoadedPlan, outcome: MarkdownCreateApplyResult["outcome"], requestCount: number, diagnostics: readonly Diagnostic[], pageId?: string, postcondition?: unknown) {
  return {
    schemaVersion: "miku-confluence.markdown-create-attempt/v1",
    operation: operationName,
    plan: { digest: plan.planDigest, spaceId: plan.spaceId, parentPageId: plan.parentPageId, action: plan.action },
    outcome,
    requestCount,
    ...(pageId === undefined ? {} : { pageId }),
    ...(postcondition === undefined ? {} : { postcondition }),
    diagnostics,
  };
}

function apiFailure(code: string, message: string, plan: LoadedPlan, apiDiagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
  return [diagnostic(code, message, plan), ...apiDiagnostics.map((entry) => ({ ...entry, operation: operationName }))];
}

function success(plan: LoadedPlan, outcome: "created", requestCount: number, diagnostics: readonly Diagnostic[], attemptDirectory: string, pageId: string): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: true, result: result(plan, outcome, requestCount, attemptDirectory, pageId), diagnostics };
}

function failure(plan: LoadedPlan, outcome: "blocked" | "unresolved", requestCount: number, diagnostics: readonly Diagnostic[], attemptDirectory: string, pageId?: string): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, result: result(plan, outcome, requestCount, attemptDirectory, pageId), diagnostics };
}

function result(plan: LoadedPlan, outcome: MarkdownCreateApplyResult["outcome"], requestCount: number, attemptDirectory: string, pageId?: string): MarkdownCreateApplyResult {
  return { attemptDirectory, outcome, planDigest: plan.planDigest, requestCount, ...(pageId === undefined ? {} : { pageId }) };
}

function diagnostic(code: string, message: string, plan: LoadedPlan, pageId?: string): Diagnostic {
  return { severity: "error", code, message, operation: operationName, ...(pageId === undefined ? {} : { pageId }) };
}

function info(code: string, message: string, plan: LoadedPlan, pageId?: string): Diagnostic {
  return { severity: "info", code, message, operation: operationName, ...(pageId === undefined ? {} : { pageId }) };
}

function invalidPlan(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "INVALID_CREATE_PLAN", message, operation: operationName } };
}

function planDigestMismatch(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "PLAN_DIGEST_MISMATCH", message, operation: operationName } };
}

function artifactMismatch(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "PLAN_ARTIFACT_MISMATCH", message, operation: operationName } };
}

function digestValue(value: unknown): string | undefined {
  if (!isRecord(value) || value.algorithm !== "sha256" || value.canonicalization !== "RFC8785") return undefined;
  return isDigest(value.value) ? value.value : undefined;
}

function artifactReference(value: unknown): ArtifactReference | undefined {
  if (!isRecord(value) || typeof value.path !== "string" || !isDigest(value.sha256)) return undefined;
  return { path: value.path, sha256: value.sha256 };
}

function artifactTarget(directory: string, path: string): string | undefined {
  if (!/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/u.test(path)) return undefined;
  const target = resolve(directory, path);
  return target.startsWith(`${directory}/`) ? target : undefined;
}

function decimalId(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9]+$/u.test(value) ? value : undefined;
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

class MarkdownCreateAttemptWriter {
  private constructor(private readonly plan: SnapshotWriterPlan, private readonly stagingDirectory: string) {}

  static async create(plan: SnapshotWriterPlan): Promise<MarkdownCreateAttemptWriter> {
    return new MarkdownCreateAttemptWriter(plan, await mkdtemp(resolve(dirname(plan.finalDirectory), `.${basename(plan.finalDirectory)}.miku-confluence-staging-`)));
  }

  async writeArtifact(name: "accepted.storage.xml" | "accepted.md" | "postcondition.json", value: string): Promise<void> {
    const target = resolve(this.stagingDirectory, "artifacts", name);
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
