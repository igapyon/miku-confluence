import { lstat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { AtomicArtifactWriter, type ArtifactReference } from "./atomic-artifact-writer.js";
import {
  inspectArticleAttachmentManifest,
  prepareArticleImageCandidateMarkdown,
  renderArticleImageCandidateStorage,
  type ArticleAttachmentInspection,
  type ArticleImageCandidateSubstitution,
} from "./article-attachment-manifest.js";
import { planSnapshotOutput } from "./snapshot-writer.js";
import { stringifyJson } from "../../core/json.js";
import { createArticleAttachmentTransportContract } from "../../core/markdown/article-attachment-contract.js";
import {
  articleImportProfileVersion,
  markdownStorageProfileVersion,
  parseArticleImportDocument,
  type ArticleImportDocument,
} from "../../core/markdown/article-import-profile.js";
import { canonicalJson, normalizedDigest, sha256 } from "../../core/markdown/markdown-storage-profile.js";
import type { ArticleCreatePrepareResult, Diagnostic, WorkflowExecutionEnvelope } from "../../core/types.js";
import { confluenceV2OpenApiSource, confluenceV2Operations } from "../../generated/confluence-v2-operations.js";
import { operationName, prepareArticleConfluenceCreateFailure, type PrepareArticleConfluenceCreateInput } from "../../core/workflows/prepare-article-confluence-create.js";

interface ArticleSource {
  readonly articleBytes: Uint8Array;
  readonly articleMarkdown: string;
  readonly parentPageId: string;
  readonly spaceId: string;
}

interface PreparationDiagnostic extends Diagnostic {
  readonly blocking?: boolean;
}

export async function prepareArticleConfluenceCreate(input: PrepareArticleConfluenceCreateInput): Promise<WorkflowExecutionEnvelope> {
  const article = await readRegularTextFile(input.articleMarkdownPath);
  if (article === undefined) return prepareArticleConfluenceCreateFailure([diagnostic("INVALID_INPUT", "The article Markdown path must name a regular, non-symbolic-link UTF-8 file.", "$.articleMarkdownPath")]);
  if (input.expectedArticleMarkdownSha256 !== undefined && sha256(article.bytes) !== input.expectedArticleMarkdownSha256) {
    return prepareArticleConfluenceCreateFailure([diagnostic("SOURCE_DIGEST_MISMATCH", "The expected article Markdown digest does not match the input file.", "$.expectedArticleMarkdownSha256")]);
  }
  const output = await planSnapshotOutput(input.outputDirectory, operationName);
  if (output.ok === false) return prepareArticleConfluenceCreateFailure([output.diagnostic]);
  const source: ArticleSource = { articleBytes: article.bytes, articleMarkdown: article.markdown, parentPageId: input.parentPageId, spaceId: input.spaceId };
  const attachmentTransport = createArticleAttachmentTransportContract(confluenceV2OpenApiSource, confluenceV2Operations);
  let writer: AtomicArtifactWriter | undefined;
  try {
    writer = await AtomicArtifactWriter.create(output.value);
    const attachments = await inspectArticleAttachmentManifest(input.articleMarkdownPath, source.articleMarkdown);
    if (attachments.problems.length > 0) {
      const diagnostics = attachments.problems.map((item) => diagnostic(item.code, item.message, item.path, true));
      const plan = await writePlan(writer, source, undefined, undefined, attachments, attachmentTransport, [], diagnostics, "blocked");
      await writer.finalize();
      return blockedEnvelope(plan, output.value.outputDirectory, diagnostics);
    }
    const imageCandidate = prepareArticleImageCandidateMarkdown(source.articleMarkdown, attachments.manifest.entries, sha256(source.articleBytes));
    if (imageCandidate.ok === false) {
      const diagnostics = imageCandidate.problems.map((item) => diagnostic(item.code, item.message, item.path, true));
      const plan = await writePlan(writer, source, undefined, undefined, attachments, attachmentTransport, [], diagnostics, "blocked");
      await writer.finalize();
      return blockedEnvelope(plan, output.value.outputDirectory, diagnostics);
    }
    const parsed = parseArticleImportDocument(imageCandidate.value.articleMarkdown, sha256(source.articleBytes));
    if (parsed.ok === false) {
      const diagnostics = [diagnostic(parsed.problem.code, parsed.problem.message, parsed.problem.path, true)];
      const plan = await writePlan(writer, source, undefined, undefined, attachments, attachmentTransport, imageCandidate.value.substitutions, diagnostics, "blocked");
      await writer.finalize();
      return blockedEnvelope(plan, output.value.outputDirectory, diagnostics);
    }
    const renderedCandidate = renderArticleImageCandidateStorage(parsed.value.candidateStorage, imageCandidate.value.substitutions);
    if (renderedCandidate.ok === false) {
      const diagnostics = [diagnostic(renderedCandidate.problem.code, renderedCandidate.problem.message, renderedCandidate.problem.path, true)];
      const plan = await writePlan(writer, source, parsed.value, undefined, attachments, attachmentTransport, imageCandidate.value.substitutions, diagnostics, "blocked");
      await writer.finalize();
      return blockedEnvelope(plan, output.value.outputDirectory, diagnostics);
    }
    const candidateStorage = renderedCandidate.value;
    if (parsed.value.taskLists.length > 0) {
      const diagnostics = [diagnostic("ARTICLE_TASK_LIST_APPLY_UNAVAILABLE", "Task-list identifiers have local characterization only and are not eligible for guarded article apply.", "$.body.taskLists", true)];
      const plan = await writePlan(writer, source, parsed.value, candidateStorage, attachments, attachmentTransport, imageCandidate.value.substitutions, diagnostics, "blocked");
      await writer.finalize();
      return blockedEnvelope(plan, output.value.outputDirectory, diagnostics);
    }
    const diagnostics: readonly PreparationDiagnostic[] = [
      {
        severity: "info",
        code: "ARTICLE_GUARDED_APPLY_READY",
        message: "The reviewed article plan is eligible for the unregistered fake-port guarded apply boundary.",
        operation: operationName,
      },
    ];
    const plan = await writePlan(writer, source, parsed.value, candidateStorage, attachments, attachmentTransport, imageCandidate.value.substitutions, diagnostics, "prepared");
    await writer.finalize();
    return preparedEnvelope(plan, output.value.outputDirectory, diagnostics);
  } catch {
    if (writer !== undefined) await writer.abort();
    return prepareArticleConfluenceCreateFailure([diagnostic("FILESYSTEM_ERROR", "The article create plan artifacts could not be written safely.")]);
  }
}

async function writePlan(
  writer: AtomicArtifactWriter,
  source: ArticleSource,
  parsed: ArticleImportDocument | undefined,
  candidateStorage: string | undefined,
  attachments: ArticleAttachmentInspection,
  attachmentTransport: ReturnType<typeof createArticleAttachmentTransportContract>,
  imageCandidates: readonly ArticleImageCandidateSubstitution[],
  diagnostics: readonly PreparationDiagnostic[],
  action: "blocked" | "prepared",
): Promise<{ readonly planDigest: string; readonly title?: string }> {
  const article = await writer.writeArtifact("artifacts/article.md", source.articleBytes);
  const diagnosticArtifact = await writer.writeArtifact("artifacts/diagnostics.json", `${stringifyJson(diagnosticsDocument(action === "prepared", diagnostics))}\n`);
  const attachmentManifest = await writer.writeArtifact("artifacts/attachment-manifest.json", `${stringifyJson(attachments.manifest)}\n`);
  const attachmentTransportArtifact = await writer.writeArtifact("artifacts/attachment-transport-contract.json", `${stringifyJson(attachmentTransport)}\n`);
  const imageCandidatesArtifact = await writer.writeArtifact("artifacts/image-candidates.json", `${stringifyJson({
    schemaVersion: "miku-confluence.article-image-candidates/v1",
    profileVersion: articleImportProfileVersion,
    entries: imageCandidates.map((entry) => ({
      attachmentFilename: entry.attachmentFilename,
      normalizedRelativePath: entry.normalizedRelativePath,
      plannedStorageReferenceSha256: sha256(entry.plannedStorageReference),
      sourceLocation: entry.sourceLocation,
    })),
  })}\n`);
  const artifacts: Record<string, ArtifactReference> = {
    article,
    attachmentManifest,
    attachmentTransport: attachmentTransportArtifact,
    diagnostics: diagnosticArtifact,
    imageCandidates: imageCandidatesArtifact,
  };
  if (parsed !== undefined && candidateStorage !== undefined) {
    const normalized = await writer.writeArtifact("artifacts/normalized-article.json", `${stringifyJson({
      schemaVersion: "miku-confluence.normalized-article/v1",
      profileVersion: articleImportProfileVersion,
      title: parsed.title,
      metadata: parsed.metadata,
      markdownSegments: parsed.segments.filter((segment) => segment.kind === "markdown").map((segment) => ({
        normalizedMarkdown: segment.document,
        normalizedMarkdownSha256: normalizedDigest(segment.document),
        storageSha256: sha256(segment.storage),
      })),
      taskListCount: parsed.taskLists.length,
      imageCandidateCount: imageCandidates.length,
    })}\n`);
    const candidate = await writer.writeArtifact("artifacts/candidate.storage.xml", candidateStorage);
    const taskListCandidates = await writer.writeArtifact("artifacts/task-list-candidates.json", `${stringifyJson({
      schemaVersion: "miku-confluence.article-task-list-candidates/v1",
      profileVersion: articleImportProfileVersion,
      evidenceScope: "tenant-specific-task-list-identifiers-only",
      entries: parsed.taskLists.map((taskList) => ({
        sourceLineStart: taskList.sourceLineStart,
        sourceLineEnd: taskList.sourceLineEnd,
        storageFragmentSha256: taskList.storageFragmentSha256,
        taskListId: taskList.taskListId,
        tasks: taskList.tasks,
      })),
    })}\n`);
    artifacts.normalizedArticle = normalized;
    artifacts.candidateStorage = candidate;
    artifacts.taskListCandidates = taskListCandidates;
  }
  const planWithoutDigest = {
    schemaVersion: "miku-confluence.article-create-plan/v1",
    profileVersion: articleImportProfileVersion,
    conversionProfileVersion: markdownStorageProfileVersion,
    source: {
      articleSha256: article.sha256,
      ...(parsed === undefined ? {} : { metadata: parsed.metadata }),
      openApiSha256: confluenceV2OpenApiSource.sha256,
    },
    target: {
      spaceId: source.spaceId,
      parentPageId: source.parentPageId,
      status: "current",
      ...(parsed === undefined ? {} : { title: parsed.title }),
    },
    assessment: {
      action,
      applyEligible: action === "prepared",
      blockerCount: diagnostics.filter((item) => item.blocking === true).length,
    },
    safety: action === "prepared"
      ? {
        automaticRetry: false,
        automaticRollback: false,
        confirmation: "plan-digest",
        mutation: "create-with-attachments",
        requiredPermissions: ["CREATE", "UPDATE"],
        surface: "unregistered-fake-port-only",
      }
      : {
        automaticRetry: false,
        mutation: "none",
        requiredPermission: "READ",
      },
    artifacts,
  };
  const planDigest = sha256(canonicalJson(planWithoutDigest));
  await writer.writeJson("article-create-plan.json", { ...planWithoutDigest, planDigest: { algorithm: "sha256", canonicalization: "RFC8785", value: planDigest } });
  return { planDigest, ...(parsed === undefined ? {} : { title: parsed.title }) };
}

function preparedEnvelope(plan: { readonly planDigest: string; readonly title?: string }, outputDirectory: string, diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  if (plan.title === undefined) throw new Error("prepared article plan has no title");
  const result: ArticleCreatePrepareResult = { action: "prepared", applyEligible: true, outputDirectory, planDigest: plan.planDigest, title: plan.title };
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: true, result, diagnostics };
}

function blockedEnvelope(plan: { readonly planDigest: string; readonly title?: string }, outputDirectory: string, diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  const result: ArticleCreatePrepareResult = { action: "blocked", applyEligible: false, outputDirectory, planDigest: plan.planDigest };
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, result, diagnostics };
}

function diagnosticsDocument(eligible: boolean, items: readonly PreparationDiagnostic[]) {
  return {
    schemaVersion: "miku-confluence.article-create-diagnostics/v1",
    profileVersion: articleImportProfileVersion,
    applyEligible: eligible,
    summary: {
      info: items.filter((item) => item.severity === "info").length,
      warning: items.filter((item) => item.severity === "warning").length,
      error: items.filter((item) => item.severity === "error").length,
      blockers: items.filter((item) => item.blocking === true).length,
    },
    items,
  };
}

function diagnostic(code: string, message: string, path?: string, blocking?: boolean): PreparationDiagnostic {
  return { severity: "error", code, message, operation: operationName, ...(path === undefined ? {} : { path }), ...(blocking === undefined ? {} : { blocking }) };
}

async function readRegularTextFile(path: string): Promise<{ readonly bytes: Uint8Array; readonly markdown: string } | undefined> {
  try {
    const resolved = resolve(path);
    const stat = await lstat(resolved);
    if (!stat.isFile() || stat.isSymbolicLink()) return undefined;
    const bytes = await readFile(resolved);
    return { bytes, markdown: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return undefined;
  }
}
