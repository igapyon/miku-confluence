import type { Diagnostic, WorkflowExecutionEnvelope } from "../types.js";

export const operationName = "article.apply-confluence-create" as const;

export interface ApplyArticleConfluenceCreateInput {
  readonly articleMarkdownPath: string;
  readonly attemptDirectory: string;
  readonly expectedPlanDigest: string;
  readonly planDirectory: string;
}

export function parseApplyArticleConfluenceCreateInput(value: unknown): { readonly ok: true; readonly value: ApplyArticleConfluenceCreateInput } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value)) return invalidInput("$", "must be a JSON object");
  const allowed = new Set(["planDirectory", "expectedPlanDigest", "attemptDirectory", "articleMarkdownPath"]);
  for (const key of Object.keys(value)) if (!allowed.has(key)) return invalidInput(`$.${key}`, "is not allowed for this operation");
  const planDirectory = pathValue(value.planDirectory, "$.planDirectory");
  if (planDirectory.ok === false) return planDirectory;
  const expectedPlanDigest = digest(value.expectedPlanDigest, "$.expectedPlanDigest");
  if (expectedPlanDigest.ok === false) return expectedPlanDigest;
  const attemptDirectory = pathValue(value.attemptDirectory, "$.attemptDirectory");
  if (attemptDirectory.ok === false) return attemptDirectory;
  const articleMarkdownPath = pathValue(value.articleMarkdownPath, "$.articleMarkdownPath");
  if (articleMarkdownPath.ok === false) return articleMarkdownPath;
  return { ok: true, value: { planDirectory: planDirectory.value, expectedPlanDigest: expectedPlanDigest.value, attemptDirectory: attemptDirectory.value, articleMarkdownPath: articleMarkdownPath.value } };
}

export function applyArticleConfluenceCreateDryRun(input: ApplyArticleConfluenceCreateInput): WorkflowExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: true,
    dryRun: true,
    plan: {
      planDirectory: input.planDirectory,
      expectedPlanDigest: input.expectedPlanDigest,
      outputDirectory: input.attemptDirectory,
      artifacts: ["attempt.json", "artifacts/accepted.storage.xml", "artifacts/postcondition.json"],
    },
    diagnostics: [],
  };
}

export function applyArticleConfluenceCreateFailure(diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, diagnostics };
}

function pathValue(value: unknown, path: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) return invalidInput(path, "must be a non-empty path without NUL");
  return { ok: true, value };
}

function digest(value: unknown, path: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) return invalidInput(path, "must be a lowercase SHA-256 digest");
  return { ok: true, value };
}

function invalidInput(path: string, reason: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "INVALID_INPUT", message: `Invalid input at ${path}: ${reason}.`, operation: operationName, path } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
