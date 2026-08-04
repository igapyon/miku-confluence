import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { planSnapshotOutput, type SnapshotWriterPlan } from "./snapshot-writer.js";
import { convertStorageToMarkdown } from "../../core/markdown/storage-to-markdown.js";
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
  type StructuralComparison,
} from "../../core/markdown/markdown-storage-profile.js";
import { stringifyJson } from "../../core/json.js";
import type { Diagnostic, MarkdownUpdatePrepareResult, WorkflowExecutionEnvelope } from "../../core/types.js";
import { operationName, prepareMarkdownUpdateFailure, type PrepareMarkdownUpdateInput } from "../../core/workflows/prepare-markdown-update.js";
import { preparePreservingMarkdownUpdateFromSnapshot } from "./markdown-preserving-update-prepare.js";

interface PrepareSource {
  readonly baseStorage: string;
  readonly baseVersion: number;
  readonly openApiSha256: string;
  readonly pageId: string;
  readonly title: string;
  readonly workingMarkdown: string;
}

interface UpdateDiagnosticArtifact {
  readonly artifactRole?: "base-storage" | "initial-markdown" | "working-markdown" | "candidate-storage" | "preview-markdown" | "equivalence" | "diff" | "plan";
  readonly blocking: boolean;
  readonly code: string;
  readonly message: string;
  readonly nodePath?: string;
  readonly severity: "error" | "info" | "warning";
}

type ArtifactName = "baseStorage" | "initialMarkdown" | "workingMarkdown" | "candidateStorage" | "previewMarkdown" | "equivalence" | "diff" | "diagnostics";

interface Artifact {
  readonly path: string;
  readonly sha256: string;
}

interface CompleteArtifacts {
  readonly baseStorage: Artifact;
  readonly candidateStorage: Artifact;
  readonly diagnostics: Artifact;
  readonly diff: Artifact;
  readonly equivalence: Artifact;
  readonly initialMarkdown: Artifact;
  readonly previewMarkdown: Artifact;
  readonly workingMarkdown: Artifact;
}

interface BlockedArtifacts {
  readonly baseStorage: Artifact;
  readonly diagnostics: Artifact;
  readonly initialMarkdown: Artifact;
  readonly workingMarkdown: Artifact;
}

interface ComparisonRecord extends StructuralComparison {
  readonly left: {
    readonly artifactSha256: string;
    readonly normalizedSha256: string;
    readonly role: "initial" | "working";
  };
  readonly purpose: "base-change" | "candidate-round-trip";
  readonly right: {
    readonly artifactSha256: string;
    readonly normalizedSha256: string;
    readonly role: "working" | "preview";
  };
}

export async function prepareMarkdownUpdateFromSnapshot(input: PrepareMarkdownUpdateInput): Promise<WorkflowExecutionEnvelope> {
  if (input.preservationProfile !== undefined) return preparePreservingMarkdownUpdateFromSnapshot(input);
  const source = await readPrepareSource(input);
  if (source.ok === false) return prepareMarkdownUpdateFailure([source.diagnostic]);

  const outputPlan = await planSnapshotOutput(input.outputDirectory, operationName);
  if (outputPlan.ok === false) return prepareMarkdownUpdateFailure([outputPlan.diagnostic]);

  let writer: MarkdownUpdateWriter | undefined;
  try {
    writer = await MarkdownUpdateWriter.create(outputPlan.value);
    const base = parseStorageToNormalized(source.value.baseStorage, source.value.title);
    const initialMarkdown = base.ok
      ? renderMarkdown(base.value)
      : readOnlyInitialMarkdown(source.value);
    const working = parseWorkingMarkdown(source.value.workingMarkdown, source.value.title);

    if (base.ok === false || working.ok === false) {
      const problem = base.ok === false
        ? base.problem
        : working.ok === false
          ? working.problem
          : { code: "INVALID_MARKDOWN" as const, message: "The writable representations could not be normalized." };
      const blocked = await writeBlockedPlan(writer, source.value, initialMarkdown, problem);
      await writer.finalize();
      return blockedEnvelope(source.value, blocked, problem, input.outputDirectory);
    }

    const candidateStorage = renderStorage(working.value);
    const candidate = parseStorageToNormalized(candidateStorage, source.value.title);
    if (candidate.ok === false) {
      const blocked = await writeBlockedPlan(writer, source.value, initialMarkdown, candidate.problem);
      await writer.finalize();
      return blockedEnvelope(source.value, blocked, candidate.problem, input.outputDirectory);
    }
    const previewMarkdown = renderMarkdown(candidate.value);
    const preview = parseWorkingMarkdown(previewMarkdown, source.value.title);
    if (preview.ok === false) {
      const problem: ProfileProblem = { code: "INVALID_MARKDOWN", message: "The candidate Storage XML could not be rendered as writable preview Markdown." };
      const blocked = await writeBlockedPlan(writer, source.value, initialMarkdown, problem);
      await writer.finalize();
      return blockedEnvelope(source.value, blocked, problem, input.outputDirectory);
    }

    const initialDigest = sha256(initialMarkdown);
    const workingDigest = sha256(source.value.workingMarkdown);
    const candidateDigest = sha256(candidateStorage);
    const previewDigest = sha256(previewMarkdown);
    const baseComparison = comparison("base-change", "initial", base.value, initialDigest, "working", working.value, workingDigest);
    const roundTripComparison = comparison("candidate-round-trip", "working", working.value, workingDigest, "preview", preview.value, previewDigest);
    const roundTripSafe = roundTripComparison.structurallyEquivalent;
    const baseNoOp = baseComparison.structurallyEquivalent;
    const applyAction = !roundTripSafe ? "blocked" : baseNoOp ? "no-op" : "update";
    const diagnostics = completeDiagnostics(source.value.pageId, applyAction, baseNoOp, roundTripSafe, roundTripComparison);
    const complete = await writeCompletePlan(writer, source.value, {
      initialMarkdown,
      candidateStorage,
      previewMarkdown,
      diagnostics,
      equivalence: {
        schemaVersion: "miku-confluence.markdown-equivalence/v1",
        profileVersion: markdownStorageProfileVersion,
        pageId: source.value.pageId,
        comparisons: [baseComparison, roundTripComparison],
      },
      diff: unifiedDiff(initialMarkdown, source.value.workingMarkdown),
      assessment: {
        generation: "complete",
        baseChange: baseNoOp ? "no-op" : "material-change",
        roundTrip: roundTripComparison.classification,
        applyAction,
        applyEligible: applyAction === "update",
        blockerCount: applyAction === "blocked" ? 1 : 0,
      },
    });
    await writer.finalize();

    if (applyAction === "blocked") {
      const problem: ProfileProblem = { code: "ROUND_TRIP_INVALID", message: "Candidate Storage XML does not round-trip to structurally equivalent Markdown." };
      return blockedEnvelope(source.value, complete, problem, input.outputDirectory);
    }
    return successEnvelope(source.value, complete, applyAction, input.outputDirectory);
  } catch {
    if (writer !== undefined) await writer.abort();
    return prepareMarkdownUpdateFailure([{
      severity: "error",
      code: "FILESYSTEM_ERROR",
      message: "The Markdown update prepare artifacts could not be written safely.",
      operation: operationName,
      pageId: input.pageId,
    }]);
  }
}

async function readPrepareSource(input: PrepareMarkdownUpdateInput): Promise<{ readonly ok: true; readonly value: PrepareSource } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const root = resolve(input.snapshotDirectory);
  const rootStat = await safeLstat(root);
  if (rootStat === undefined || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return invalidSnapshot();
  const manifest = await readJsonFile(resolve(root, "export.json"));
  if (!isRecord(manifest)
    || manifest.schemaVersion !== "miku-confluence.export/v1"
    || manifest.complete !== true
    || !isRecord(manifest.api)
    || typeof manifest.api.openApiSha256 !== "string"
    || !/^[a-f0-9]{64}$/u.test(manifest.api.openApiSha256)) return invalidSnapshot();
  const tree = await readJsonFile(resolve(root, "tree.json"));
  if (!isRecord(tree) || tree.schemaVersion !== "miku-confluence.tree/v1" || !Array.isArray(tree.nodes)) return invalidSnapshot();
  const targetNode = tree.nodes.find((node) => isRecord(node) && node.pageId === input.pageId && node.artifactStatus === "written");
  if (targetNode === undefined) {
    return { ok: false, diagnostic: {
      severity: "error",
      code: "PAGE_ID_MISMATCH",
      message: "The requested page ID is not a written page in the complete snapshot.",
      operation: operationName,
      pageId: input.pageId,
    } };
  }
  const pageDirectory = resolve(root, "pages", input.pageId);
  const pageDirectoryStat = await safeLstat(pageDirectory);
  if (pageDirectoryStat === undefined || !pageDirectoryStat.isDirectory() || pageDirectoryStat.isSymbolicLink()) return invalidSnapshot();
  const page = await readJsonFile(resolve(pageDirectory, "page.api-v2.json"));
  const storage = await readRegularTextFile(resolve(pageDirectory, "body.storage.xml"));
  if (!isRecord(page)
    || page.id !== input.pageId
    || page.status !== "current"
    || typeof page.title !== "string"
    || page.title.length === 0
    || !isRecord(page.version)
    || !Number.isSafeInteger(page.version.number)
    || page.version.number < 1
    || storage === undefined
    || storageValue(page) !== storage) return invalidSnapshot();
  const workingMarkdown = await readRegularTextFile(resolve(input.workingMarkdownPath));
  if (workingMarkdown === undefined) {
    return { ok: false, diagnostic: {
      severity: "error",
      code: "INVALID_INPUT",
      message: "The working Markdown path must name a regular, non-symbolic-link UTF-8 file.",
      operation: operationName,
      pageId: input.pageId,
      path: "$.workingMarkdownPath",
    } };
  }
  const baseStorageSha256 = sha256(storage);
  if (input.expectedBaseStorageSha256 !== undefined && input.expectedBaseStorageSha256 !== baseStorageSha256) {
    return digestMismatch("The expected base Storage XML digest does not match the complete snapshot.", "$.expectedBaseStorageSha256", input.pageId);
  }
  const workingSha256 = sha256(workingMarkdown);
  if (input.expectedWorkingMarkdownSha256 !== undefined && input.expectedWorkingMarkdownSha256 !== workingSha256) {
    return digestMismatch("The expected working Markdown digest does not match the input file.", "$.expectedWorkingMarkdownSha256", input.pageId);
  }
  return {
    ok: true,
    value: {
      pageId: input.pageId,
      title: page.title,
      baseVersion: page.version.number,
      baseStorage: storage,
      openApiSha256: manifest.api.openApiSha256,
      workingMarkdown,
    },
  };
}

async function writeBlockedPlan(
  writer: MarkdownUpdateWriter,
  source: PrepareSource,
  initialMarkdown: string,
  problem: ProfileProblem,
): Promise<BlockedArtifacts & { readonly planDigest: string }> {
  const diagnostic = profileDiagnostic(problem, problem.code === "TITLE_CHANGE_NOT_SUPPORTED" ? "working-markdown" : "base-storage");
  const diagnostics = diagnosticsDocument(source.pageId, false, [diagnostic]);
  const artifacts = {
    baseStorage: await writer.writeArtifact("baseStorage", source.baseStorage),
    initialMarkdown: await writer.writeArtifact("initialMarkdown", initialMarkdown),
    workingMarkdown: await writer.writeArtifact("workingMarkdown", source.workingMarkdown),
    diagnostics: await writer.writeArtifact("diagnostics", `${stringifyJson(diagnostics)}\n`),
  } satisfies BlockedArtifacts;
  const plan = planDocument(source, artifacts, {
    generation: "blocked",
    baseChange: "unknown",
    roundTrip: "not-run",
    applyAction: "blocked",
    applyEligible: false,
    blockerCount: 1,
  });
  const planDigest = sha256(canonicalJson(plan));
  await writer.writePlan({ ...plan, planDigest: { algorithm: "sha256", canonicalization: "RFC8785", value: planDigest } });
  return { ...artifacts, planDigest };
}

async function writeCompletePlan(
  writer: MarkdownUpdateWriter,
  source: PrepareSource,
  input: {
    readonly assessment: { readonly generation: "complete"; readonly baseChange: "no-op" | "material-change"; readonly roundTrip: "byte-identical" | "structurally-equivalent" | "material-difference"; readonly applyAction: "blocked" | "no-op" | "update"; readonly applyEligible: boolean; readonly blockerCount: number };
    readonly candidateStorage: string;
    readonly diagnostics: unknown;
    readonly diff: string;
    readonly equivalence: unknown;
    readonly initialMarkdown: string;
    readonly previewMarkdown: string;
  },
): Promise<CompleteArtifacts & { readonly planDigest: string }> {
  const artifacts = {
    baseStorage: await writer.writeArtifact("baseStorage", source.baseStorage),
    initialMarkdown: await writer.writeArtifact("initialMarkdown", input.initialMarkdown),
    workingMarkdown: await writer.writeArtifact("workingMarkdown", source.workingMarkdown),
    candidateStorage: await writer.writeArtifact("candidateStorage", input.candidateStorage),
    previewMarkdown: await writer.writeArtifact("previewMarkdown", input.previewMarkdown),
    equivalence: await writer.writeArtifact("equivalence", `${stringifyJson(input.equivalence)}\n`),
    diff: await writer.writeArtifact("diff", input.diff),
    diagnostics: await writer.writeArtifact("diagnostics", `${stringifyJson(input.diagnostics)}\n`),
  } satisfies CompleteArtifacts;
  const plan = planDocument(source, artifacts, input.assessment);
  const planDigest = sha256(canonicalJson(plan));
  await writer.writePlan({ ...plan, planDigest: { algorithm: "sha256", canonicalization: "RFC8785", value: planDigest } });
  return { ...artifacts, planDigest };
}

function planDocument(
  source: PrepareSource,
  artifacts: BlockedArtifacts | CompleteArtifacts,
  assessment: { readonly generation: "blocked" | "complete"; readonly baseChange: "no-op" | "material-change" | "unknown"; readonly roundTrip: "not-run" | "byte-identical" | "structurally-equivalent" | "material-difference"; readonly applyAction: "blocked" | "no-op" | "update"; readonly applyEligible: boolean; readonly blockerCount: number },
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    schemaVersion: "miku-confluence.markdown-update-plan/v1",
    profileVersion: markdownStorageProfileVersion,
    page: { id: source.pageId, title: source.title, status: "current", baseVersion: source.baseVersion },
    source: { snapshotSchemaVersion: "miku-confluence.export/v1", openApiSha256: source.openApiSha256 },
    artifacts,
    assessment,
    safety: { requiredPermission: "UPDATE", confirmation: "plan-digest", automaticRetry: false, automaticMerge: false },
  };
  if (assessment.applyAction === "update") {
    base.request = {
      operation: "api.v2.updatePage",
      method: "PUT",
      pageId: source.pageId,
      status: "current",
      title: source.title,
      bodyRepresentation: "storage",
      nextVersion: source.baseVersion + 1,
    };
  }
  return base;
}

function comparison(
  purpose: "base-change" | "candidate-round-trip",
  leftRole: "initial" | "working",
  left: NormalizedMarkdownDocument,
  leftArtifactSha256: string,
  rightRole: "working" | "preview",
  right: NormalizedMarkdownDocument,
  rightArtifactSha256: string,
): ComparisonRecord {
  const compared = compareNormalized(left, right, leftArtifactSha256, rightArtifactSha256);
  return {
    purpose,
    left: { role: leftRole, artifactSha256: leftArtifactSha256, normalizedSha256: normalizedDigest(left) },
    right: { role: rightRole, artifactSha256: rightArtifactSha256, normalizedSha256: normalizedDigest(right) },
    ...compared,
  };
}

function completeDiagnostics(pageId: string, action: "blocked" | "no-op" | "update", noOp: boolean, roundTripSafe: boolean, comparisonValue: ComparisonRecord): unknown {
  const items: UpdateDiagnosticArtifact[] = [];
  if (noOp) {
    items.push({ severity: "info", code: "NO_MATERIAL_CHANGE", message: "Initial and working Markdown are structurally equivalent; no remote update is applicable.", blocking: false, artifactRole: "working-markdown" });
  }
  if (roundTripSafe && comparisonValue.classification === "structurally-equivalent") {
    items.push({ severity: "info", code: "ROUND_TRIP_FORMATTING_NORMALIZED", message: "Candidate Storage XML round-tripped to structurally equivalent Markdown with visible formatting normalization.", blocking: false, artifactRole: "equivalence" });
  }
  if (!roundTripSafe || action === "blocked") {
    items.push({ severity: "error", code: "ROUND_TRIP_MATERIAL_DIFFERENCE", message: "Candidate Storage XML did not round-trip to structurally equivalent Markdown.", blocking: true, artifactRole: "equivalence" });
  }
  return diagnosticsDocument(pageId, action !== "blocked", items);
}

function diagnosticsDocument(pageId: string, eligible: boolean, items: readonly UpdateDiagnosticArtifact[]): Record<string, unknown> {
  return {
    schemaVersion: "miku-confluence.markdown-update-diagnostics/v1",
    profileVersion: markdownStorageProfileVersion,
    pageId,
    eligible,
    summary: {
      info: items.filter((item) => item.severity === "info").length,
      warning: items.filter((item) => item.severity === "warning").length,
      error: items.filter((item) => item.severity === "error").length,
      blockers: items.filter((item) => item.blocking).length,
    },
    items,
  };
}

function profileDiagnostic(problem: ProfileProblem, role: UpdateDiagnosticArtifact["artifactRole"]): UpdateDiagnosticArtifact {
  return {
    severity: "error",
    code: problem.code,
    message: problem.message,
    blocking: true,
    ...(role === undefined ? {} : { artifactRole: role }),
    ...(problem.nodePath === undefined ? {} : { nodePath: problem.nodePath }),
  };
}

function successEnvelope(source: PrepareSource, prepared: { readonly planDigest: string }, action: "no-op" | "update", outputDirectory: string): WorkflowExecutionEnvelope {
  const result: MarkdownUpdatePrepareResult = {
    outputDirectory,
    pageId: source.pageId,
    action,
    applyEligible: action === "update",
    planDigest: prepared.planDigest,
  };
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: true, result, diagnostics: [] };
}

function blockedEnvelope(source: PrepareSource, prepared: { readonly planDigest: string }, problem: ProfileProblem, outputDirectory: string): WorkflowExecutionEnvelope {
  const result: MarkdownUpdatePrepareResult = {
    outputDirectory,
    pageId: source.pageId,
    action: "blocked",
    applyEligible: false,
    planDigest: prepared.planDigest,
  };
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: false,
    result,
    diagnostics: [{
      severity: "error",
      code: problem.code,
      message: problem.message,
      operation: operationName,
      pageId: source.pageId,
      ...(problem.nodePath === undefined ? {} : { path: problem.nodePath }),
    }],
  };
}

function readOnlyInitialMarkdown(source: PrepareSource): string {
  try {
    const converted = convertStorageToMarkdown(source.baseStorage, {
      pageId: source.pageId,
      pageIds: new Set([source.pageId]),
      attachmentsByPageId: new Map(),
    });
    return `# ${escapeHeading(source.title)}\n\n${converted.markdown}`;
  } catch {
    return `# ${escapeHeading(source.title)}\n`;
  }
}

function unifiedDiff(initial: string, working: string): string {
  if (initial === working) return "--- artifacts/initial.md\n+++ artifacts/working.md\n";
  const left = initial.split("\n");
  const right = working.split("\n");
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < left.length - prefix && suffix < right.length - prefix && left[left.length - 1 - suffix] === right[right.length - 1 - suffix]) suffix += 1;
  const removed = left.slice(prefix, left.length - suffix).map((line) => `-${line}`);
  const added = right.slice(prefix, right.length - suffix).map((line) => `+${line}`);
  return ["--- artifacts/initial.md", "+++ artifacts/working.md", `@@ -${prefix + 1} +${prefix + 1} @@`, ...removed, ...added, ""].join("\n");
}

class MarkdownUpdateWriter {
  private constructor(
    private readonly plan: SnapshotWriterPlan,
    private readonly stagingDirectory: string,
  ) {}

  static async create(plan: SnapshotWriterPlan): Promise<MarkdownUpdateWriter> {
    const stagingDirectory = await mkdtemp(resolve(dirname(plan.finalDirectory), `.${basename(plan.finalDirectory)}.miku-confluence-staging-`));
    return new MarkdownUpdateWriter(plan, stagingDirectory);
  }

  async writeArtifact(name: ArtifactName, value: string): Promise<Artifact> {
    const path = artifactPath(name);
    const target = resolve(this.stagingDirectory, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value, "utf8");
    return { path, sha256: sha256(value) };
  }

  async writePlan(value: unknown): Promise<void> {
    await writeFile(resolve(this.stagingDirectory, "update-plan.json"), `${stringifyJson(value)}\n`, "utf8");
  }

  async finalize(): Promise<void> {
    if (await safeLstat(this.plan.finalDirectory) !== undefined) throw new Error("final output exists");
    await rename(this.stagingDirectory, this.plan.finalDirectory);
  }

  async abort(): Promise<void> {
    await rm(this.stagingDirectory, { recursive: true, force: true });
  }
}

function artifactPath(name: ArtifactName): string {
  const paths: Readonly<Record<ArtifactName, string>> = {
    baseStorage: "artifacts/base.storage.xml",
    initialMarkdown: "artifacts/initial.md",
    workingMarkdown: "artifacts/working.md",
    candidateStorage: "artifacts/candidate.storage.xml",
    previewMarkdown: "artifacts/preview.md",
    equivalence: "artifacts/equivalence.json",
    diff: "artifacts/diff.patch",
    diagnostics: "artifacts/diagnostics.json",
  };
  return paths[name];
}

function invalidSnapshot(): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return {
    ok: false,
    diagnostic: {
      severity: "error",
      code: "INVALID_SNAPSHOT",
      message: "The input directory is not a complete, safe miku-confluence export snapshot.",
      operation: operationName,
    },
  };
}

function digestMismatch(message: string, path: string, pageId: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "SOURCE_DIGEST_MISMATCH", message, operation: operationName, pageId, path } };
}

async function safeLstat(path: string) {
  try {
    return await lstat(path);
  } catch {
    return undefined;
  }
}

async function readRegularTextFile(path: string): Promise<string | undefined> {
  const file = await safeLstat(path);
  if (file === undefined || !file.isFile() || file.isSymbolicLink()) return undefined;
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

async function readJsonFile(path: string): Promise<unknown | undefined> {
  const value = await readRegularTextFile(path);
  if (value === undefined) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function storageValue(page: Record<string, unknown>): string | undefined {
  const body = page.body;
  if (!isRecord(body) || !isRecord(body.storage)) return undefined;
  return typeof body.storage.value === "string" ? body.storage.value : undefined;
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapeHeading(value: string): string {
  return value.replace(/([\\`*_#{}\[\]~<>|])/gu, "\\$1").replace(/\r?\n/gu, " ");
}
