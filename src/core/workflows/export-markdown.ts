import type { Diagnostic, WorkflowExecutionEnvelope } from "../types.js";

const operationName = "snapshot.export-markdown" as const;

export interface ExportMarkdownInput {
  readonly inputDirectory: string;
  readonly outputDirectory: string;
}

export function parseExportMarkdownInput(value: unknown): { readonly ok: true; readonly value: ExportMarkdownInput } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  if (!isRecord(value)) return invalidInput("$", "must be a JSON object");
  const allowed = new Set(["inputDirectory", "outputDirectory"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return invalidInput(`$.${key}`, "is not allowed for this operation");
  }
  const inputDirectory = value.inputDirectory;
  if (typeof inputDirectory !== "string" || inputDirectory.length === 0 || inputDirectory.includes("\0")) {
    return invalidInput("$.inputDirectory", "must be a non-empty path without NUL");
  }
  const outputDirectory = value.outputDirectory;
  if (typeof outputDirectory !== "string" || outputDirectory.length === 0 || outputDirectory.includes("\0")) {
    return invalidInput("$.outputDirectory", "must be a non-empty path without NUL");
  }
  return { ok: true, value: { inputDirectory, outputDirectory } };
}

export function exportMarkdownDryRun(input: ExportMarkdownInput): WorkflowExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: true,
    dryRun: true,
    plan: {
      inputDirectory: input.inputDirectory,
      outputDirectory: input.outputDirectory,
      artifacts: [
        "markdown-export.json",
        "index.md",
        "tree.json",
        "pages/<pageId>/page.md",
        "pages/<pageId>/page.metadata.json",
        "pages/<pageId>/diagnostics.json",
        "pages/<pageId>/attachments/<attachmentId>/attachment.metadata.json",
        "pages/<pageId>/attachments/<attachmentId>/content.<ext>",
      ],
    },
    diagnostics: [],
  };
}

export function exportMarkdownFailure(diagnostics: readonly Diagnostic[]): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, diagnostics };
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
