import type { Diagnostic, WorkflowExecutionEnvelope } from "../types.js";

export const prepareOperationName = "snapshot.prepare-import" as const;
export const applyOperationName = "snapshot.apply-import" as const;

export interface PrepareSnapshotImportInput {
  readonly outputDirectory: string;
  readonly snapshotDirectory: string;
  readonly sourceRootPageId: string;
  readonly targetParentPageId: string;
  readonly targetSpaceId: string;
}

export interface ApplySnapshotImportInput {
  readonly attemptDirectory: string;
  readonly expectedPlanDigest: string;
  readonly planDirectory: string;
}

export function parsePrepareSnapshotImportInput(value: unknown): { readonly ok: true; readonly value: PrepareSnapshotImportInput } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value)) return invalid(prepareOperationName, "$", "must be a JSON object");
  const allowed = new Set(["snapshotDirectory", "sourceRootPageId", "targetSpaceId", "targetParentPageId", "outputDirectory"]);
  for (const key of Object.keys(value)) if (!allowed.has(key)) return invalid(prepareOperationName, `$.${key}`, "is not allowed for this operation");
  const snapshotDirectory = path(value.snapshotDirectory, "$.snapshotDirectory", prepareOperationName);
  if (snapshotDirectory.ok === false) return snapshotDirectory;
  const sourceRootPageId = id(value.sourceRootPageId, "$.sourceRootPageId", prepareOperationName);
  if (sourceRootPageId.ok === false) return sourceRootPageId;
  const targetSpaceId = id(value.targetSpaceId, "$.targetSpaceId", prepareOperationName);
  if (targetSpaceId.ok === false) return targetSpaceId;
  const targetParentPageId = id(value.targetParentPageId, "$.targetParentPageId", prepareOperationName);
  if (targetParentPageId.ok === false) return targetParentPageId;
  const outputDirectory = path(value.outputDirectory, "$.outputDirectory", prepareOperationName);
  if (outputDirectory.ok === false) return outputDirectory;
  return { ok: true, value: { snapshotDirectory: snapshotDirectory.value, sourceRootPageId: sourceRootPageId.value, targetSpaceId: targetSpaceId.value, targetParentPageId: targetParentPageId.value, outputDirectory: outputDirectory.value } };
}

export function parseApplySnapshotImportInput(value: unknown): { readonly ok: true; readonly value: ApplySnapshotImportInput } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value)) return invalid(applyOperationName, "$", "must be a JSON object");
  const allowed = new Set(["planDirectory", "expectedPlanDigest", "attemptDirectory"]);
  for (const key of Object.keys(value)) if (!allowed.has(key)) return invalid(applyOperationName, `$.${key}`, "is not allowed for this operation");
  const planDirectory = path(value.planDirectory, "$.planDirectory", applyOperationName);
  if (planDirectory.ok === false) return planDirectory;
  const expectedPlanDigest = digest(value.expectedPlanDigest, "$.expectedPlanDigest", applyOperationName);
  if (expectedPlanDigest.ok === false) return expectedPlanDigest;
  const attemptDirectory = path(value.attemptDirectory, "$.attemptDirectory", applyOperationName);
  if (attemptDirectory.ok === false) return attemptDirectory;
  return { ok: true, value: { planDirectory: planDirectory.value, expectedPlanDigest: expectedPlanDigest.value, attemptDirectory: attemptDirectory.value } };
}

export function prepareSnapshotImportDryRun(input: PrepareSnapshotImportInput): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: prepareOperationName, kind: "workflow", success: true, dryRun: true, plan: { inputDirectory: input.snapshotDirectory, outputDirectory: input.outputDirectory, artifacts: ["snapshot-import-plan.json", "artifacts/source-manifest.json", "artifacts/tree.json", "artifacts/mapping.json", "artifacts/diagnostics.json", "artifacts/pages/<sourcePageId>/source.api-v2.json", "artifacts/pages/<sourcePageId>/source.storage.xml"] }, diagnostics: [] };
}

export function applySnapshotImportDryRun(input: ApplySnapshotImportInput): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: applyOperationName, kind: "workflow", success: true, dryRun: true, plan: { planDirectory: input.planDirectory, expectedPlanDigest: input.expectedPlanDigest, outputDirectory: input.attemptDirectory, artifacts: ["attempt.json", "artifacts/mapping.json", "artifacts/pages/<sourcePageId>/accepted.storage.xml", "artifacts/pages/<sourcePageId>/postcondition.json"] }, diagnostics: [] };
}

export function snapshotImportFailure(operation: typeof prepareOperationName | typeof applyOperationName, diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation, kind: "workflow", success: false, diagnostics };
}

function id(value: unknown, path: string, operation: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || !/^[0-9]+$/u.test(value)) return invalid(operation, path, "must be a decimal ID");
  return { ok: true, value };
}

function digest(value: unknown, path: string, operation: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) return invalid(operation, path, "must be a lowercase SHA-256 digest");
  return { ok: true, value };
}

function path(value: unknown, path: string, operation: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) return invalid(operation, path, "must be a non-empty path without NUL");
  return { ok: true, value };
}

function invalid(operation: string, path: string, reason: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "INVALID_INPUT", message: `Invalid input at ${path}: ${reason}.`, operation, path } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
