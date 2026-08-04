import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { planSnapshotOutput, type SnapshotWriterPlan } from "./snapshot-writer.js";
import { stringifyJson } from "../../core/json.js";
import {
  canonicalJson,
  compareNormalized,
  markdownStorageProfileVersion,
  normalizedDigest,
  parseStorageToNormalized,
  parseWorkingMarkdown,
  renderMarkdown,
  renderStorage,
  sha256,
  type NormalizedMarkdownDocument,
  type ProfileProblem,
} from "../../core/markdown/markdown-storage-profile.js";
import type { Diagnostic, MarkdownCreatePrepareResult, WorkflowExecutionEnvelope } from "../../core/types.js";
import { confluenceV2OpenApiSource } from "../../generated/confluence-v2-operations.js";
import { operationName, prepareMarkdownCreateFailure, type PrepareMarkdownCreateInput } from "../../core/workflows/prepare-markdown-create.js";

interface Artifact {
  readonly path: string;
  readonly sha256: string;
}

interface CreateSource {
  readonly parentPageId: string;
  readonly spaceId: string;
  readonly title: string;
  readonly workingMarkdown: string;
}

type ArtifactName = "workingMarkdown" | "candidateStorage" | "previewMarkdown" | "equivalence" | "diagnostics";

export async function prepareMarkdownCreate(input: PrepareMarkdownCreateInput): Promise<WorkflowExecutionEnvelope> {
  const working = await readWorkingMarkdown(input);
  if (working.ok === false) return prepareMarkdownCreateFailure([working.diagnostic]);
  const outputPlan = await planSnapshotOutput(input.outputDirectory, operationName);
  if (outputPlan.ok === false) return prepareMarkdownCreateFailure([outputPlan.diagnostic]);
  const source: CreateSource = { spaceId: input.spaceId, parentPageId: input.parentPageId, title: input.title, workingMarkdown: working.value };
  let writer: MarkdownCreatePlanWriter | undefined;
  try {
    writer = await MarkdownCreatePlanWriter.create(outputPlan.value);
    const normalizedWorking = parseWorkingMarkdown(source.workingMarkdown, source.title);
    if (normalizedWorking.ok === false) {
      const prepared = await writeBlockedPlan(writer, source, normalizedWorking.problem);
      await writer.finalize();
      return blockedEnvelope(source, prepared.planDigest, input.outputDirectory, normalizedWorking.problem);
    }
    const candidateStorage = renderStorage(normalizedWorking.value);
    const normalizedCandidate = parseStorageToNormalized(candidateStorage, source.title);
    if (normalizedCandidate.ok === false) {
      const prepared = await writeBlockedPlan(writer, source, normalizedCandidate.problem);
      await writer.finalize();
      return blockedEnvelope(source, prepared.planDigest, input.outputDirectory, normalizedCandidate.problem);
    }
    const previewMarkdown = renderMarkdown(normalizedCandidate.value);
    const normalizedPreview = parseWorkingMarkdown(previewMarkdown, source.title);
    if (normalizedPreview.ok === false) {
      const problem: ProfileProblem = { code: "ROUND_TRIP_INVALID", message: "The candidate Storage XML could not be rendered as profile Markdown." };
      const prepared = await writeBlockedPlan(writer, source, problem);
      await writer.finalize();
      return blockedEnvelope(source, prepared.planDigest, input.outputDirectory, problem);
    }
    const workingDigest = sha256(source.workingMarkdown);
    const previewDigest = sha256(previewMarkdown);
    const comparison = compareNormalized(normalizedWorking.value, normalizedPreview.value, workingDigest, previewDigest);
    if (!comparison.structurallyEquivalent) {
      const problem: ProfileProblem = { code: "ROUND_TRIP_INVALID", message: "The candidate Storage XML does not round-trip to structurally equivalent Markdown." };
      const prepared = await writeBlockedPlan(writer, source, problem);
      await writer.finalize();
      return blockedEnvelope(source, prepared.planDigest, input.outputDirectory, problem);
    }
    const diagnostics = diagnosticsDocument(true, []);
    const artifacts = {
      workingMarkdown: await writer.writeArtifact("workingMarkdown", source.workingMarkdown),
      candidateStorage: await writer.writeArtifact("candidateStorage", candidateStorage),
      previewMarkdown: await writer.writeArtifact("previewMarkdown", previewMarkdown),
      equivalence: await writer.writeArtifact("equivalence", `${stringifyJson({
        schemaVersion: "miku-confluence.markdown-create-equivalence/v1",
        profileVersion: markdownStorageProfileVersion,
        target: { spaceId: source.spaceId, parentPageId: source.parentPageId, title: source.title },
        working: { artifactSha256: workingDigest, normalizedSha256: normalizedDigest(normalizedWorking.value) },
        preview: { artifactSha256: previewDigest, normalizedSha256: normalizedDigest(normalizedPreview.value) },
        comparison,
      })}\n`),
      diagnostics: await writer.writeArtifact("diagnostics", `${stringifyJson(diagnostics)}\n`),
    };
    const plan = createPlanDocument(source, artifacts, { generation: "complete", applyAction: "create", applyEligible: true, blockerCount: 0 });
    const planDigest = sha256(canonicalJson(plan));
    await writer.writePlan({ ...plan, planDigest: { algorithm: "sha256", canonicalization: "RFC8785", value: planDigest } });
    await writer.finalize();
    return successEnvelope(source, planDigest, input.outputDirectory);
  } catch {
    if (writer !== undefined) await writer.abort();
    return prepareMarkdownCreateFailure([{ severity: "error", code: "FILESYSTEM_ERROR", message: "The Markdown create prepare artifacts could not be written safely.", operation: operationName }]);
  }
}

async function readWorkingMarkdown(input: PrepareMarkdownCreateInput): Promise<{ readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const markdown = await readRegularTextFile(resolve(input.workingMarkdownPath));
  if (markdown === undefined) return invalidInput("$.workingMarkdownPath", "must name a regular, non-symbolic-link UTF-8 file");
  const digest = sha256(markdown);
  if (input.expectedWorkingMarkdownSha256 !== undefined && input.expectedWorkingMarkdownSha256 !== digest) {
    return { ok: false, diagnostic: { severity: "error", code: "SOURCE_DIGEST_MISMATCH", message: "The expected working Markdown digest does not match the input file.", operation: operationName, path: "$.expectedWorkingMarkdownSha256" } };
  }
  return { ok: true, value: markdown };
}

async function writeBlockedPlan(writer: MarkdownCreatePlanWriter, source: CreateSource, problem: ProfileProblem): Promise<{ readonly planDigest: string }> {
  const diagnostics = diagnosticsDocument(false, [{ severity: "error", code: problem.code, message: problem.message, blocking: true, ...(problem.nodePath === undefined ? {} : { nodePath: problem.nodePath }) }]);
  const artifacts = {
    workingMarkdown: await writer.writeArtifact("workingMarkdown", source.workingMarkdown),
    diagnostics: await writer.writeArtifact("diagnostics", `${stringifyJson(diagnostics)}\n`),
  };
  const plan = createPlanDocument(source, artifacts, { generation: "blocked", applyAction: "blocked", applyEligible: false, blockerCount: 1 });
  const planDigest = sha256(canonicalJson(plan));
  await writer.writePlan({ ...plan, planDigest: { algorithm: "sha256", canonicalization: "RFC8785", value: planDigest } });
  return { planDigest };
}

function createPlanDocument(
  source: CreateSource,
  artifacts: Record<string, Artifact>,
  assessment: { readonly generation: "blocked" | "complete"; readonly applyAction: "blocked" | "create"; readonly applyEligible: boolean; readonly blockerCount: number },
): Record<string, unknown> {
  const plan: Record<string, unknown> = {
    schemaVersion: "miku-confluence.markdown-create-plan/v1",
    profileVersion: markdownStorageProfileVersion,
    target: { spaceId: source.spaceId, parentPageId: source.parentPageId, title: source.title, status: "current" },
    source: { openApiSha256: confluenceV2OpenApiSource.sha256 },
    artifacts,
    assessment,
    safety: { requiredPermission: "CREATE", confirmation: "plan-digest", automaticRetry: false },
  };
  if (assessment.applyAction === "create") {
    plan.request = {
      operation: "api.v2.createPage",
      method: "POST",
      spaceId: source.spaceId,
      parentPageId: source.parentPageId,
      status: "current",
      title: source.title,
      bodyRepresentation: "storage",
    };
  }
  return plan;
}

function diagnosticsDocument(eligible: boolean, items: readonly Record<string, unknown>[]): Record<string, unknown> {
  return {
    schemaVersion: "miku-confluence.markdown-create-diagnostics/v1",
    profileVersion: markdownStorageProfileVersion,
    eligible,
    summary: {
      info: items.filter((item) => item.severity === "info").length,
      warning: items.filter((item) => item.severity === "warning").length,
      error: items.filter((item) => item.severity === "error").length,
      blockers: items.filter((item) => item.blocking === true).length,
    },
    items,
  };
}

function successEnvelope(source: CreateSource, planDigest: string, outputDirectory: string): WorkflowExecutionEnvelope {
  const result: MarkdownCreatePrepareResult = { action: "create", applyEligible: true, outputDirectory, planDigest, spaceId: source.spaceId };
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: true, result, diagnostics: [] };
}

function blockedEnvelope(source: CreateSource, planDigest: string, outputDirectory: string, problem: ProfileProblem): WorkflowExecutionEnvelope {
  const result: MarkdownCreatePrepareResult = { action: "blocked", applyEligible: false, outputDirectory, planDigest, spaceId: source.spaceId };
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, result, diagnostics: [{ severity: "error", code: problem.code, message: problem.message, operation: operationName, ...(problem.nodePath === undefined ? {} : { path: problem.nodePath }) }] };
}

function invalidInput(path: string, reason: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "INVALID_INPUT", message: `Invalid input at ${path}: ${reason}.`, operation: operationName, path } };
}

async function readRegularTextFile(path: string): Promise<string | undefined> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) return undefined;
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

class MarkdownCreatePlanWriter {
  private constructor(private readonly plan: SnapshotWriterPlan, private readonly stagingDirectory: string) {}

  static async create(plan: SnapshotWriterPlan): Promise<MarkdownCreatePlanWriter> {
    const stagingDirectory = await mkdtemp(resolve(dirname(plan.finalDirectory), `.${basename(plan.finalDirectory)}.miku-confluence-staging-`));
    return new MarkdownCreatePlanWriter(plan, stagingDirectory);
  }

  async writeArtifact(name: ArtifactName, value: string): Promise<Artifact> {
    const path = artifactPath(name);
    const target = resolve(this.stagingDirectory, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value, "utf8");
    return { path, sha256: sha256(value) };
  }

  async writePlan(value: unknown): Promise<void> {
    await writeFile(resolve(this.stagingDirectory, "create-plan.json"), `${stringifyJson(value)}\n`, "utf8");
  }

  async finalize(): Promise<void> {
    try {
      await lstat(this.plan.finalDirectory);
      throw new Error("final output exists");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await rename(this.stagingDirectory, this.plan.finalDirectory);
  }

  async abort(): Promise<void> {
    await rm(this.stagingDirectory, { recursive: true, force: true });
  }
}

function artifactPath(name: ArtifactName): string {
  const paths: Readonly<Record<ArtifactName, string>> = {
    workingMarkdown: "artifacts/working.md",
    candidateStorage: "artifacts/candidate.storage.xml",
    previewMarkdown: "artifacts/preview.md",
    equivalence: "artifacts/equivalence.json",
    diagnostics: "artifacts/diagnostics.json",
  };
  return paths[name];
}
