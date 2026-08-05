import type { Diagnostic, WorkflowExecutionEnvelope } from "../types.js";

export const operationName = "article.prepare-confluence-create" as const;

export interface PrepareArticleConfluenceCreateInput {
  readonly articleMarkdownPath: string;
  readonly expectedArticleMarkdownSha256?: string;
  readonly outputDirectory: string;
  readonly parentPageId: string;
  readonly spaceId: string;
}

export function parsePrepareArticleConfluenceCreateInput(value: unknown): { readonly ok: true; readonly value: PrepareArticleConfluenceCreateInput } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value)) return invalidInput("$", "must be a JSON object");
  const allowed = new Set(["spaceId", "parentPageId", "articleMarkdownPath", "outputDirectory", "expectedArticleMarkdownSha256"]);
  for (const key of Object.keys(value)) if (!allowed.has(key)) return invalidInput(`$.${key}`, "is not allowed for this operation");
  const spaceId = decimalId(value.spaceId, "$.spaceId", "space");
  if (spaceId.ok === false) return spaceId;
  const parentPageId = decimalId(value.parentPageId, "$.parentPageId", "parent page");
  if (parentPageId.ok === false) return parentPageId;
  const articleMarkdownPath = pathValue(value.articleMarkdownPath, "$.articleMarkdownPath");
  if (articleMarkdownPath.ok === false) return articleMarkdownPath;
  const outputDirectory = pathValue(value.outputDirectory, "$.outputDirectory");
  if (outputDirectory.ok === false) return outputDirectory;
  const expected = optionalDigest(value.expectedArticleMarkdownSha256, "$.expectedArticleMarkdownSha256");
  if (expected.ok === false) return expected;
  return {
    ok: true,
    value: {
      spaceId: spaceId.value,
      parentPageId: parentPageId.value,
      articleMarkdownPath: articleMarkdownPath.value,
      outputDirectory: outputDirectory.value,
      ...(expected.value === undefined ? {} : { expectedArticleMarkdownSha256: expected.value }),
    },
  };
}

export function prepareArticleConfluenceCreateDryRun(input: PrepareArticleConfluenceCreateInput): WorkflowExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: true,
    dryRun: true,
    plan: {
      outputDirectory: input.outputDirectory,
      artifacts: ["article-create-plan.json", "artifacts/article.md", "artifacts/normalized-article.json", "artifacts/candidate.storage.xml", "artifacts/task-list-candidates.json", "artifacts/attachment-manifest.json", "artifacts/attachment-transport-contract.json", "artifacts/image-candidates.json", "artifacts/diagnostics.json"],
    },
    diagnostics: [],
  };
}

export function prepareArticleConfluenceCreateFailure(diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, diagnostics };
}

function decimalId(value: unknown, path: string, label: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || !/^[0-9]+$/u.test(value)) return invalidInput(path, `must be a decimal ${label} ID`);
  return { ok: true, value };
}

function pathValue(value: unknown, path: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) return invalidInput(path, "must be a non-empty path without NUL");
  return { ok: true, value };
}

function optionalDigest(value: unknown, path: string): { readonly ok: true; readonly value: string | undefined } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) return invalidInput(path, "must be a lowercase SHA-256 digest");
  return { ok: true, value };
}

function invalidInput(path: string, reason: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code: "INVALID_INPUT", message: `Invalid input at ${path}: ${reason}.`, operation: operationName, path } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
