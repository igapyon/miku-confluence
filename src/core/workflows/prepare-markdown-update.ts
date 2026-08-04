import type { Diagnostic, WorkflowExecutionEnvelope } from "../types.js";
import { preservationProfileVersion } from "../markdown/preservation.js";

export const operationName = "page.prepare-markdown-update" as const;

export interface PrepareMarkdownUpdateInput {
  readonly expectedBaseStorageSha256?: string;
  readonly expectedWorkingMarkdownSha256?: string;
  readonly outputDirectory: string;
  readonly pageId: string;
  readonly preservationProfile?: typeof preservationProfileVersion;
  readonly snapshotDirectory: string;
  readonly workingMarkdownPath: string;
}

export function parsePrepareMarkdownUpdateInput(value: unknown): { readonly ok: true; readonly value: PrepareMarkdownUpdateInput } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value)) return invalidInput("$", "must be a JSON object");
  const allowed = new Set([
    "snapshotDirectory",
    "pageId",
    "workingMarkdownPath",
    "outputDirectory",
    "expectedBaseStorageSha256",
    "expectedWorkingMarkdownSha256",
    "preservationProfile",
  ]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return invalidInput(`$.${key}`, "is not allowed for this operation");
  }
  const snapshotDirectory = validPath(value.snapshotDirectory, "$.snapshotDirectory");
  if (snapshotDirectory.ok === false) return snapshotDirectory;
  const pageId = value.pageId;
  if (typeof pageId !== "string" || !/^[0-9]+$/u.test(pageId)) return invalidInput("$.pageId", "must be a decimal page ID");
  const workingMarkdownPath = validPath(value.workingMarkdownPath, "$.workingMarkdownPath");
  if (workingMarkdownPath.ok === false) return workingMarkdownPath;
  const outputDirectory = validPath(value.outputDirectory, "$.outputDirectory");
  if (outputDirectory.ok === false) return outputDirectory;
  const expectedBaseStorageSha256 = optionalDigest(value.expectedBaseStorageSha256, "$.expectedBaseStorageSha256");
  if (expectedBaseStorageSha256.ok === false) return expectedBaseStorageSha256;
  const expectedWorkingMarkdownSha256 = optionalDigest(value.expectedWorkingMarkdownSha256, "$.expectedWorkingMarkdownSha256");
  if (expectedWorkingMarkdownSha256.ok === false) return expectedWorkingMarkdownSha256;
  if (value.preservationProfile !== undefined && value.preservationProfile !== preservationProfileVersion) return invalidInput("$.preservationProfile", `must equal ${preservationProfileVersion}`);
  const result: PrepareMarkdownUpdateInput = {
    snapshotDirectory: snapshotDirectory.value,
    pageId,
    workingMarkdownPath: workingMarkdownPath.value,
    outputDirectory: outputDirectory.value,
  };
  return {
    ok: true,
    value: {
      ...result,
      ...(expectedBaseStorageSha256.value === undefined ? {} : { expectedBaseStorageSha256: expectedBaseStorageSha256.value }),
      ...(expectedWorkingMarkdownSha256.value === undefined ? {} : { expectedWorkingMarkdownSha256: expectedWorkingMarkdownSha256.value }),
      ...(value.preservationProfile === undefined ? {} : { preservationProfile: preservationProfileVersion }),
    },
  };
}

export function prepareMarkdownUpdateDryRun(input: PrepareMarkdownUpdateInput): WorkflowExecutionEnvelope {
  const preservationArtifacts = [
    "update-plan.json",
    "artifacts/base.storage.xml",
    "artifacts/working.md",
    "artifacts/candidate.storage.xml",
    "artifacts/preview.md",
    "artifacts/block-mapping.json",
    "artifacts/preservation-ledger.json",
    "artifacts/candidate-preservation.json",
    "artifacts/diagnostics.json",
  ];
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: true,
    dryRun: true,
    plan: {
      inputDirectory: input.snapshotDirectory,
      outputDirectory: input.outputDirectory,
      artifacts: input.preservationProfile === undefined ? [
        "update-plan.json",
        "artifacts/base.storage.xml",
        "artifacts/initial.md",
        "artifacts/working.md",
        "artifacts/candidate.storage.xml",
        "artifacts/preview.md",
        "artifacts/equivalence.json",
        "artifacts/diff.patch",
        "artifacts/diagnostics.json",
      ] : preservationArtifacts,
    },
    diagnostics: [],
  };
}

export function prepareMarkdownUpdateFailure(diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, diagnostics };
}

function validPath(value: unknown, path: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) return invalidInput(path, "must be a non-empty path without NUL");
  return { ok: true, value };
}

function optionalDigest(value: unknown, path: string): { readonly ok: true; readonly value: string | undefined } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) return invalidInput(path, "must be a lowercase SHA-256 digest");
  return { ok: true, value };
}

function invalidInput(path: string, reason: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return {
    ok: false,
    diagnostic: {
      severity: "error",
      code: "INVALID_INPUT",
      message: `Invalid input at ${path}: ${reason}.`,
      operation: operationName,
      path,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
