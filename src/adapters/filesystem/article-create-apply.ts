import { lstat, readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { AtomicArtifactWriter, type ArtifactReference } from "./atomic-artifact-writer.js";
import { inspectArticleAttachmentManifest, prepareArticleImageCandidateMarkdown, renderArticleImageCandidateStorage } from "./article-attachment-manifest.js";
import { orchestrateArticleCreate, type ArticleCreateOrchestrationPort } from "./article-create-orchestration.js";
import { planSnapshotOutput, type SnapshotWriterPlan } from "./snapshot-writer.js";
import { createArticleAttachmentTransportContract } from "../../core/markdown/article-attachment-contract.js";
import { articleImportProfileVersion, parseArticleImportDocument } from "../../core/markdown/article-import-profile.js";
import { canonicalJson, sha256 } from "../../core/markdown/markdown-storage-profile.js";
import type { ArticleCreateApplyResult, Diagnostic, WorkflowExecutionEnvelope } from "../../core/types.js";
import { confluenceV2OpenApiSource, confluenceV2Operations } from "../../generated/confluence-v2-operations.js";

const operationName = "article.apply-confluence-create" as const;

export interface ApplyArticleConfluenceCreateInput {
  readonly articleMarkdownPath: string;
  readonly attemptDirectory: string;
  readonly expectedPlanDigest: string;
  readonly planDirectory: string;
}

interface LoadedPlan {
  readonly attachmentManifestSha256: string;
  readonly attachmentTransportSha256: string;
  readonly attachments: readonly { readonly bytes: Uint8Array; readonly entry: import("../../core/markdown/article-attachment-contract.js").ArticleAttachmentManifestEntry }[];
  readonly candidateStorage: string;
  readonly parentPageId: string;
  readonly planDigest: string;
  readonly sourceArticleSha256: string;
  readonly spaceId: string;
  readonly title: string;
}

export interface ArticleCreateApplyInspection {
  readonly outputPlan: SnapshotWriterPlan;
  readonly plan: LoadedPlan;
}

/**
 * Validate every reviewed artifact and source image before an attempt directory
 * is created. The operation is intentionally unregistered: callers must inject
 * a fake port until a separate public transport/permission boundary is approved.
 */
export async function inspectArticleCreateApply(
  input: ApplyArticleConfluenceCreateInput,
): Promise<{ readonly ok: true; readonly value: ArticleCreateApplyInspection } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const loaded = await loadPlan(input);
  if (loaded.ok === false) return loaded;
  const outputPlan = await planSnapshotOutput(input.attemptDirectory, operationName);
  if (outputPlan.ok === false) return outputPlan;
  return { ok: true, value: { outputPlan: outputPlan.value, plan: loaded.value } };
}

export async function applyInspectedArticleCreate(
  inspection: ArticleCreateApplyInspection,
  api?: ArticleCreateOrchestrationPort,
): Promise<WorkflowExecutionEnvelope> {
  let writer: AtomicArtifactWriter;
  try {
    writer = await AtomicArtifactWriter.create(inspection.outputPlan);
  } catch {
    return failure([diagnostic("FILESYSTEM_ERROR", "The article create attempt directory could not be created.")]);
  }
  try {
    if (api === undefined) {
      const diagnostics = [diagnostic("API_PORT_UNAVAILABLE", "The reviewed article create could not obtain a guarded API port.")];
      await writeAttempt(writer, inspection.plan, { outcome: "unresolved", requestCount: 0, uploadedAttachments: [], diagnostics });
      await writer.finalize();
      return envelope(inspection.plan, inspection.outputPlan.outputDirectory, "unresolved", 0, diagnostics);
    }
    const execution = await orchestrateArticleCreate(inspection.plan, api);
    const diagnostics = execution.diagnostics.map((item) => ({ ...item, operation: operationName }));
    await writeAttempt(writer, inspection.plan, { ...execution, diagnostics });
    await writer.finalize();
    return envelope(inspection.plan, inspection.outputPlan.outputDirectory, execution.outcome, execution.requestCount, diagnostics, execution.createdPageId);
  } catch {
    await writer.abort();
    return failure([diagnostic("FILESYSTEM_ERROR", "The article create attempt artifacts could not be written safely.")]);
  }
}

async function loadPlan(
  input: ApplyArticleConfluenceCreateInput,
): Promise<{ readonly ok: true; readonly value: LoadedPlan } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const directory = resolve(input.planDirectory);
  const directoryStat = await safeLstat(directory);
  if (directoryStat === undefined || !directoryStat.isDirectory() || directoryStat.isSymbolicLink()) return invalidPlan("The article plan directory must be a non-symbolic-link directory.");
  const raw = await readJsonFile(resolve(directory, "article-create-plan.json"));
  if (!isRecord(raw)) return invalidPlan("article-create-plan.json is missing or invalid.");
  const declaredDigest = digestValue(raw.planDigest);
  if (declaredDigest === undefined) return invalidPlan("The article plan digest is missing or invalid.");
  const { planDigest: _digest, ...coveredPlan } = raw;
  let calculatedDigest: string;
  try {
    calculatedDigest = sha256(canonicalJson(coveredPlan));
  } catch {
    return invalidPlan("The article plan cannot be canonicalized safely.");
  }
  if (calculatedDigest !== declaredDigest || declaredDigest !== input.expectedPlanDigest) return digestMismatch("The supplied digest does not match the immutable article plan.");

  const target = raw.target;
  const source = raw.source;
  const assessment = raw.assessment;
  const safety = raw.safety;
  const artifacts = raw.artifacts;
  if (raw.schemaVersion !== "miku-confluence.article-create-plan/v1" || raw.profileVersion !== articleImportProfileVersion || !isRecord(target) || !isRecord(source) || !isRecord(assessment) || !isRecord(safety) || !isRecord(artifacts)) return invalidPlan("The article plan is missing required sections.");
  const spaceId = decimalId(target.spaceId);
  const parentPageId = decimalId(target.parentPageId);
  const title = stringValue(target.title);
  const sourceArticleSha256 = stringValue(source.articleSha256);
  if (spaceId === undefined || parentPageId === undefined || title === undefined || title.length === 0 || target.status !== "current" || !isDigest(sourceArticleSha256) || source.openApiSha256 !== confluenceV2OpenApiSource.sha256) return invalidPlan("The article plan target or source contract is invalid.");
  if (assessment.action !== "prepared" || assessment.applyEligible !== true || assessment.blockerCount !== 0) return ineligible("The reviewed article plan is not apply-eligible.");
  if (!eligibleSafety(safety)) return invalidPlan("The article plan safety contract is not eligible for guarded apply.");

  const loadedArtifacts = await loadArtifacts(directory, artifacts);
  if (loadedArtifacts.ok === false) return loadedArtifacts;
  const articleArtifact = loadedArtifacts.value.contents.article;
  const attachmentManifestArtifact = textArtifact(loadedArtifacts.value.contents.attachmentManifest);
  const attachmentTransportArtifact = textArtifact(loadedArtifacts.value.contents.attachmentTransport);
  const candidateStorageArtifact = textArtifact(loadedArtifacts.value.contents.candidateStorage);
  const imageCandidatesArtifact = textArtifact(loadedArtifacts.value.contents.imageCandidates);
  const attachmentManifestReference = loadedArtifacts.value.references.attachmentManifest;
  const attachmentTransportReference = loadedArtifacts.value.references.attachmentTransport;
  if (!(articleArtifact instanceof Uint8Array) || attachmentManifestArtifact === undefined || attachmentTransportArtifact === undefined || candidateStorageArtifact === undefined || imageCandidatesArtifact === undefined || attachmentManifestReference === undefined || attachmentTransportReference === undefined) return invalidPlan("The article plan artifacts are incomplete.");
  if (sha256(articleArtifact) !== sourceArticleSha256) return artifactMismatch("The reviewed article artifact does not match the source digest.");
  const sourceArticle = await readRegularUtf8File(input.articleMarkdownPath);
  if (sourceArticle === undefined || sha256(sourceArticle.bytes) !== sourceArticleSha256 || sha256(sourceArticle.bytes) !== sha256(articleArtifact)) return artifactMismatch("The supplied article source no longer matches the immutable plan.");

  const attachmentInspection = await inspectArticleAttachmentManifest(input.articleMarkdownPath, sourceArticle.text);
  if (attachmentInspection.problems.length > 0) return artifactMismatch("The supplied article attachment sources no longer satisfy the reviewed manifest contract.");
  const attachmentManifest = parseJson(attachmentManifestArtifact);
  if (attachmentManifest === undefined || !sameCanonicalJson(attachmentManifest, attachmentInspection.manifest)) return artifactMismatch("The reviewed attachment manifest no longer matches the supplied article sources.");
  const attachmentTransport = parseJson(attachmentTransportArtifact);
  const expectedTransport = createArticleAttachmentTransportContract(confluenceV2OpenApiSource, confluenceV2Operations);
  if (attachmentTransport === undefined || !sameCanonicalJson(attachmentTransport, expectedTransport)) return artifactMismatch("The reviewed attachment transport contract no longer matches the current contract evidence.");

  const imageCandidate = prepareArticleImageCandidateMarkdown(sourceArticle.text, attachmentInspection.manifest.entries, sourceArticleSha256);
  if (imageCandidate.ok === false) return artifactMismatch("The supplied article cannot reproduce the reviewed image candidate.");
  const parsed = parseArticleImportDocument(imageCandidate.value.articleMarkdown, sourceArticleSha256);
  if (parsed.ok === false || parsed.value.title !== title || parsed.value.taskLists.length !== 0) return ineligible("The supplied article is outside the guarded article apply profile.");
  const rendered = renderArticleImageCandidateStorage(parsed.value.candidateStorage, imageCandidate.value.substitutions);
  if (rendered.ok === false || rendered.value !== candidateStorageArtifact) return artifactMismatch("The reviewed candidate Storage cannot be reproduced exactly from the source article.");
  const expectedImageCandidates = {
    schemaVersion: "miku-confluence.article-image-candidates/v1",
    profileVersion: articleImportProfileVersion,
    entries: imageCandidate.value.substitutions.map((entry) => ({
      attachmentFilename: entry.attachmentFilename,
      normalizedRelativePath: entry.normalizedRelativePath,
      plannedStorageReferenceSha256: sha256(entry.plannedStorageReference),
      sourceLocation: entry.sourceLocation,
    })),
  };
  const imageCandidates = parseJson(imageCandidatesArtifact);
  if (imageCandidates === undefined || !sameCanonicalJson(imageCandidates, expectedImageCandidates)) return artifactMismatch("The reviewed image candidates no longer match the immutable source article.");

  return {
    ok: true,
    value: {
      attachmentManifestSha256: attachmentManifestReference.sha256,
      attachmentTransportSha256: attachmentTransportReference.sha256,
      attachments: attachmentInspection.contents,
      candidateStorage: rendered.value,
      parentPageId,
      planDigest: declaredDigest,
      sourceArticleSha256,
      spaceId,
      title,
    },
  };
}

async function loadArtifacts(
  directory: string,
  artifacts: Record<string, unknown>,
): Promise<{ readonly ok: true; readonly value: { readonly contents: Readonly<Record<string, string | Uint8Array>>; readonly references: Readonly<Record<string, ArtifactReference>> } } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const required = ["article", "attachmentManifest", "attachmentTransport", "candidateStorage", "diagnostics", "imageCandidates", "normalizedArticle", "taskListCandidates"];
  if (Object.keys(artifacts).length !== required.length || required.some((role) => !(role in artifacts))) return invalidPlan("The article plan artifact roles are not valid for guarded apply.");
  const contents: Record<string, string | Uint8Array> = {};
  const references: Record<string, ArtifactReference> = {};
  for (const role of required) {
    const reference = artifactReference(artifacts[role]);
    if (reference === undefined) return invalidPlan(`The ${role} artifact reference is invalid.`);
    const path = artifactPath(directory, reference.path);
    if (path === undefined) return invalidPlan(`The ${role} artifact path is unsafe.`);
    const bytes = await readRegularFile(path);
    if (bytes === undefined || sha256(bytes) !== reference.sha256) return artifactMismatch(`The ${role} artifact no longer matches its reviewed digest.`);
    const content = role === "article" ? bytes : decodeUtf8(bytes);
    if (content === undefined) return artifactMismatch(`The ${role} artifact is not valid UTF-8.`);
    contents[role] = content;
    references[role] = reference;
  }
  return { ok: true, value: { contents, references } };
}

async function writeAttempt(
  writer: AtomicArtifactWriter,
  plan: LoadedPlan,
  execution: {
    readonly createdPageId?: string;
    readonly diagnostics: readonly Diagnostic[];
    readonly outcome: "created" | "partial" | "unresolved";
    readonly requestCount: number;
    readonly uploadedAttachments: readonly { readonly attachmentId: string; readonly attachmentFilename: string }[];
  },
): Promise<void> {
  const postcondition = {
    schemaVersion: "miku-confluence.article-create-postcondition/v1",
    verified: execution.outcome === "created",
    candidateStorageSha256: sha256(plan.candidateStorage),
    ...(execution.createdPageId === undefined ? {} : { page: { id: execution.createdPageId, title: plan.title, status: "current" } }),
    attachments: execution.uploadedAttachments,
  };
  if (execution.outcome === "created") await writer.writeArtifact("artifacts/accepted.storage.xml", plan.candidateStorage);
  await writer.writeJson("artifacts/postcondition.json", postcondition);
  await writer.writeJson("attempt.json", {
    schemaVersion: "miku-confluence.article-create-attempt/v1",
    operation: operationName,
    plan: {
      digest: plan.planDigest,
      sourceArticleSha256: plan.sourceArticleSha256,
      target: { spaceId: plan.spaceId, parentPageId: plan.parentPageId, title: plan.title },
      attachments: {
        manifestSha256: plan.attachmentManifestSha256,
        transportContractSha256: plan.attachmentTransportSha256,
        expectedCount: plan.attachments.length,
      },
    },
    outcome: execution.outcome,
    requestCount: execution.requestCount,
    ...(execution.createdPageId === undefined ? {} : { pageId: execution.createdPageId }),
    uploadedAttachments: execution.uploadedAttachments,
    postcondition,
    diagnostics: execution.diagnostics,
  });
}

function envelope(
  plan: LoadedPlan,
  attemptDirectory: string,
  outcome: ArticleCreateApplyResult["outcome"],
  requestCount: number,
  diagnostics: readonly Diagnostic[],
  pageId?: string,
): WorkflowExecutionEnvelope {
  const result: ArticleCreateApplyResult = { attemptDirectory, outcome, planDigest: plan.planDigest, requestCount, ...(pageId === undefined ? {} : { pageId }) };
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: outcome === "created", result, diagnostics };
}

function failure(diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, diagnostics };
}

function eligibleSafety(value: Record<string, unknown>): boolean {
  return value.automaticRetry === false
    && value.automaticRollback === false
    && value.confirmation === "plan-digest"
    && value.mutation === "create-with-attachments"
    && value.surface === "unregistered-fake-port-only"
    && Array.isArray(value.requiredPermissions)
    && value.requiredPermissions.length === 2
    && value.requiredPermissions[0] === "CREATE"
    && value.requiredPermissions[1] === "UPDATE";
}

function artifactReference(value: unknown): ArtifactReference | undefined {
  return isRecord(value) && typeof value.path === "string" && isDigest(value.sha256) ? { path: value.path, sha256: value.sha256 } : undefined;
}

function artifactPath(directory: string, path: string): string | undefined {
  const target = resolve(directory, path);
  return target.startsWith(`${directory}${sep}`) ? target : undefined;
}

async function readRegularFile(path: string): Promise<Uint8Array | undefined> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) return undefined;
    return await readFile(path);
  } catch {
    return undefined;
  }
}

async function readRegularUtf8File(path: string): Promise<{ readonly bytes: Uint8Array; readonly text: string } | undefined> {
  const bytes = await readRegularFile(resolve(path));
  if (bytes === undefined) return undefined;
  const text = decodeUtf8(bytes);
  return text === undefined ? undefined : { bytes, text };
}

async function readJsonFile(path: string): Promise<unknown | undefined> {
  const bytes = await readRegularFile(path);
  const text = bytes === undefined ? undefined : decodeUtf8(bytes);
  if (text === undefined) return undefined;
  return parseJson(text);
}

async function safeLstat(path: string) {
  try {
    return await lstat(path);
  } catch {
    return undefined;
  }
}

function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function textArtifact(value: string | Uint8Array | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function parseJson(value: string): unknown | undefined {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function sameCanonicalJson(left: unknown, right: unknown): boolean {
  try {
    return canonicalJson(left) === canonicalJson(right);
  } catch {
    return false;
  }
}

function decimalId(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9]+$/u.test(value) ? value : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function digestValue(value: unknown): string | undefined {
  return isRecord(value) && value.algorithm === "sha256" && value.canonicalization === "RFC8785" ? stringValue(value.value) : undefined;
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function diagnostic(code: string, message: string): Diagnostic {
  return { severity: "error", code, message, operation: operationName };
}

function invalidPlan(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: diagnostic("INVALID_ARTICLE_CREATE_PLAN", message) };
}

function ineligible(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: diagnostic("PLAN_NOT_APPLY_ELIGIBLE", message) };
}

function digestMismatch(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: diagnostic("PLAN_DIGEST_MISMATCH", message) };
}

function artifactMismatch(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: diagnostic("PLAN_ARTIFACT_MISMATCH", message) };
}
