import { preservationProfileVersion } from "../markdown/preservation.js";
import type { Diagnostic, WorkflowExecutionEnvelope } from "../types.js";

export const operationName = "page.inspect-markdown-preservation" as const;

export interface InspectMarkdownPreservationInput {
  readonly outputDirectory: string;
  readonly pageId: string;
  readonly preservationProfile: typeof preservationProfileVersion;
  readonly snapshotDirectory: string;
  readonly workingMarkdownPath: string;
}

export function parseInspectMarkdownPreservationInput(value: unknown): { readonly ok: true; readonly value: InspectMarkdownPreservationInput } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value)) return invalidInput("$", "must be a JSON object");
  const allowed = new Set(["snapshotDirectory", "pageId", "workingMarkdownPath", "preservationProfile", "outputDirectory"]);
  for (const key of Object.keys(value)) if (!allowed.has(key)) return invalidInput(`$.${key}`, "is not allowed for this operation");
  const snapshotDirectory = validPath(value.snapshotDirectory, "$.snapshotDirectory");
  if (snapshotDirectory.ok === false) return snapshotDirectory;
  const pageId = value.pageId;
  if (typeof pageId !== "string" || !/^[0-9]+$/u.test(pageId)) return invalidInput("$.pageId", "must be a decimal page ID");
  const workingMarkdownPath = validPath(value.workingMarkdownPath, "$.workingMarkdownPath");
  if (workingMarkdownPath.ok === false) return workingMarkdownPath;
  if (value.preservationProfile !== preservationProfileVersion) return invalidInput("$.preservationProfile", `must equal ${preservationProfileVersion}`);
  const outputDirectory = validPath(value.outputDirectory, "$.outputDirectory");
  if (outputDirectory.ok === false) return outputDirectory;
  return {
    ok: true,
    value: {
      snapshotDirectory: snapshotDirectory.value,
      pageId,
      workingMarkdownPath: workingMarkdownPath.value,
      preservationProfile: preservationProfileVersion,
      outputDirectory: outputDirectory.value,
    },
  };
}

export function inspectMarkdownPreservationDryRun(input: InspectMarkdownPreservationInput): WorkflowExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: true,
    dryRun: true,
    plan: {
      inputDirectory: input.snapshotDirectory,
      outputDirectory: input.outputDirectory,
      artifacts: [
        "preservation-inspection.json",
        "artifacts/block-mapping.json",
        "artifacts/preservation-ledger.json",
        "artifacts/diagnostics.json",
      ],
    },
    diagnostics: [],
  };
}

export function inspectMarkdownPreservationFailure(diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, diagnostics };
}

function validPath(value: unknown, path: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) return invalidInput(path, "must be a non-empty path without NUL");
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

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
