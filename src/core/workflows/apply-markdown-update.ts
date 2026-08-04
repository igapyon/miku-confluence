import type { Diagnostic, WorkflowExecutionEnvelope } from "../types.js";

export const operationName = "page.apply-markdown-update" as const;

export interface ApplyMarkdownUpdateInput {
  readonly attemptDirectory: string;
  readonly expectedPlanDigest: string;
  readonly planDirectory: string;
}

export function parseApplyMarkdownUpdateInput(value: unknown): { readonly ok: true; readonly value: ApplyMarkdownUpdateInput } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value)) return invalidInput("$", "must be a JSON object");
  const allowed = new Set(["planDirectory", "expectedPlanDigest", "attemptDirectory"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return invalidInput(`$.${key}`, "is not allowed for this operation");
  }
  const planDirectory = validPath(value.planDirectory, "$.planDirectory");
  if (planDirectory.ok === false) return planDirectory;
  const expectedPlanDigest = validDigest(value.expectedPlanDigest, "$.expectedPlanDigest");
  if (expectedPlanDigest.ok === false) return expectedPlanDigest;
  const attemptDirectory = validPath(value.attemptDirectory, "$.attemptDirectory");
  if (attemptDirectory.ok === false) return attemptDirectory;
  return { ok: true, value: { planDirectory: planDirectory.value, expectedPlanDigest: expectedPlanDigest.value, attemptDirectory: attemptDirectory.value } };
}

export function applyMarkdownUpdateDryRun(input: ApplyMarkdownUpdateInput): WorkflowExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: true,
    dryRun: true,
    plan: {
      planDirectory: input.planDirectory,
      outputDirectory: input.attemptDirectory,
      expectedPlanDigest: input.expectedPlanDigest,
      artifacts: ["attempt.json", "artifacts/remote-before.storage.xml", "artifacts/accepted.storage.xml", "artifacts/accepted.md", "artifacts/postcondition.json"],
    },
    diagnostics: [],
  };
}

export function applyMarkdownUpdateFailure(diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, diagnostics };
}

function validPath(value: unknown, path: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) return invalidInput(path, "must be a non-empty path without NUL");
  return { ok: true, value };
}

function validDigest(value: unknown, path: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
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
