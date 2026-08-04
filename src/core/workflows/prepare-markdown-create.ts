import type { Diagnostic, WorkflowExecutionEnvelope } from "../types.js";

export const operationName = "page.prepare-markdown-create" as const;

export interface PrepareMarkdownCreateInput {
  readonly expectedWorkingMarkdownSha256?: string;
  readonly outputDirectory: string;
  readonly parentPageId: string;
  readonly spaceId: string;
  readonly title: string;
  readonly workingMarkdownPath: string;
}

export function parsePrepareMarkdownCreateInput(value: unknown): { readonly ok: true; readonly value: PrepareMarkdownCreateInput } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value)) return invalidInput("$", "must be a JSON object");
  const allowed = new Set(["spaceId", "parentPageId", "title", "workingMarkdownPath", "outputDirectory", "expectedWorkingMarkdownSha256"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return invalidInput(`$.${key}`, "is not allowed for this operation");
  }
  const spaceId = decimalId(value.spaceId, "$.spaceId", "space");
  if (spaceId.ok === false) return spaceId;
  const parentPageId = decimalId(value.parentPageId, "$.parentPageId", "parent page");
  if (parentPageId.ok === false) return parentPageId;
  const title = nonEmptyString(value.title, "$.title");
  if (title.ok === false) return title;
  const workingMarkdownPath = validPath(value.workingMarkdownPath, "$.workingMarkdownPath");
  if (workingMarkdownPath.ok === false) return workingMarkdownPath;
  const outputDirectory = validPath(value.outputDirectory, "$.outputDirectory");
  if (outputDirectory.ok === false) return outputDirectory;
  const expectedWorkingMarkdownSha256 = optionalDigest(value.expectedWorkingMarkdownSha256, "$.expectedWorkingMarkdownSha256");
  if (expectedWorkingMarkdownSha256.ok === false) return expectedWorkingMarkdownSha256;
  return {
    ok: true,
    value: {
      spaceId: spaceId.value,
      parentPageId: parentPageId.value,
      title: title.value,
      workingMarkdownPath: workingMarkdownPath.value,
      outputDirectory: outputDirectory.value,
      ...(expectedWorkingMarkdownSha256.value === undefined ? {} : { expectedWorkingMarkdownSha256: expectedWorkingMarkdownSha256.value }),
    },
  };
}

export function prepareMarkdownCreateDryRun(input: PrepareMarkdownCreateInput): WorkflowExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: true,
    dryRun: true,
    plan: {
      outputDirectory: input.outputDirectory,
      artifacts: ["create-plan.json", "artifacts/working.md", "artifacts/candidate.storage.xml", "artifacts/preview.md", "artifacts/equivalence.json", "artifacts/diagnostics.json"],
    },
    diagnostics: [],
  };
}

export function prepareMarkdownCreateFailure(diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, diagnostics };
}

function decimalId(value: unknown, path: string, label: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || !/^[0-9]+$/u.test(value)) return invalidInput(path, `must be a decimal ${label} ID`);
  return { ok: true, value };
}

function nonEmptyString(value: unknown, path: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || value.length === 0 || /[\r\n]/u.test(value)) return invalidInput(path, "must be a non-empty single-line string");
  return { ok: true, value };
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
  return { ok: false, diagnostic: { severity: "error", code: "INVALID_INPUT", message: `Invalid input at ${path}: ${reason}.`, operation: operationName, path } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
