#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import type { ConfluenceEnvironment } from "./adapters/confluence-v2/access-context.js";
import type { FetchLike } from "./adapters/confluence-v2/http-client.js";
import { initializeEnvTemplate } from "./adapters/filesystem/env-template.js";
import { stringifyJson } from "./core/json.js";
import { parsePermissionSet } from "./core/permissions.js";
import type { CatalogEntry, Diagnostic, WorkflowExecutionEnvelope } from "./core/types.js";
import { callHelpText, configHelpText, helpText, operationsHelpText } from "./help.js";
import { describeOperation, listOperationSummaries, listOperations, operationNotImplemented, runApiOperation, runApplyArticleConfluenceCreateWorkflow, runApplyMarkdownCreateWorkflow, runApplyMarkdownUpdateWorkflow, runApplySnapshotImportWorkflow, runExportMarkdownWorkflow, runExportSubtreeWorkflow, runInspectMarkdownPreservationWorkflow, runPrepareArticleConfluenceCreateWorkflow, runPrepareMarkdownCreateWorkflow, runPrepareMarkdownUpdateWorkflow, runPrepareSnapshotImportWorkflow } from "./product.js";

const packageVersion = "0.4.2";

type Readable = NodeJS.ReadableStream;
type Writable = Pick<NodeJS.WriteStream, "write">;

export interface CliDependencies {
  readonly environment?: ConfluenceEnvironment;
  readonly fetch?: FetchLike;
  readonly workingDirectory?: string;
}

interface CallOptions {
  readonly allow: string | undefined;
  readonly confirmDestructive: boolean;
  readonly dryRun: boolean;
  readonly inputSource: string;
  readonly verbose: boolean;
}

interface CallParseFailure {
  readonly message: string;
  readonly ok: false;
}

interface CallParseSuccess {
  readonly ok: true;
  readonly value: CallOptions;
}

type CallParseResult = CallParseFailure | CallParseSuccess;

function writeJson(stdout: Writable, value: unknown): void {
  stdout.write(`${stringifyJson(value)}\n`);
}

function usageError(stderr: Writable, message: string): number {
  stderr.write(`${message}\n`);
  stderr.write("usage: miku-confluence [--version|--help|-h|config init|operations list|operations describe <operation>|call <operation>]\n");
  stderr.write("run miku-confluence --help for command discovery.\n");
  return 2;
}

export async function main(
  argv: readonly string[] = process.argv,
  stdin: Readable = process.stdin,
  stdout: Writable = process.stdout,
  stderr: Writable = process.stderr,
  dependencies: CliDependencies = {},
): Promise<number> {
  const args = argv.slice(2);

  if (args.length === 1 && args[0] === "--version") {
    stdout.write(`${packageVersion}\n`);
    return 0;
  }
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    stdout.write(helpText());
    return 0;
  }
  if (args[0] === "config") {
    if (args.length === 2 && isHelp(args[1])) {
      stdout.write(configHelpText());
      return 0;
    }
    if (args.length === 3 && args[1] === "init" && isHelp(args[2])) {
      stdout.write(configHelpText());
      return 0;
    }
  }
  if (args.length === 2 && args[0] === "config" && args[1] === "init") {
    const result = await initializeEnvTemplate(dependencies.workingDirectory ?? process.cwd());
    writeJson(stdout, result);
    return result.success ? 0 : 1;
  }
  if (args[0] === "operations") return runOperations(args.slice(1), stdout, stderr);
  if (args[0] === "call") {
    if ((args.length === 2 && isHelp(args[1])) || (args.length === 3 && isHelp(args[2]))) {
      stdout.write(callHelpText());
      return 0;
    }
    return runCall(args.slice(1), stdin, stdout, stderr, dependencies);
  }
  return usageError(stderr, "invalid command");
}

function runOperations(args: readonly string[], stdout: Writable, stderr: Writable): number {
  if (args.length === 1 && isHelp(args[0])) {
    stdout.write(operationsHelpText());
    return 0;
  }
  if (args.length === 2 && (args[0] === "list" || args[0] === "describe") && isHelp(args[1])) {
    stdout.write(operationsHelpText());
    return 0;
  }
  if (args.length === 1 && args[0] === "list") {
    writeJson(stdout, listOperations());
    return 0;
  }
  if (args.length === 2 && args[0] === "list" && args[1] === "--summary") {
    writeJson(stdout, listOperationSummaries());
    return 0;
  }
  if (args.length === 2 && args[0] === "describe") {
    const operation = describeOperation(args[1] ?? "");
    if (operation === undefined) return usageError(stderr, `unknown operation: ${args[1] ?? ""}`);
    writeJson(stdout, operation);
    return 0;
  }
  return usageError(stderr, "invalid operations command");
}

function isHelp(value: string | undefined): boolean {
  return value === "--help" || value === "-h";
}

async function runCall(
  args: readonly string[],
  stdin: Readable,
  stdout: Writable,
  stderr: Writable,
  dependencies: CliDependencies,
): Promise<number> {
  const name = args[0] ?? "";
  if (name.length === 0) return usageError(stderr, "missing operation");
  const entry = describeOperation(name);
  if (entry === undefined) return usageError(stderr, `unknown operation: ${name}`);

  const options = parseCallOptions(args.slice(1));
  if (options.ok === false) {
    writeJson(stdout, resolvedOperationFailure(entry, "INVALID_INPUT", options.message));
    return 2;
  }
  if (!entry.executable) {
    writeJson(stdout, operationNotImplemented(name, entry));
    return 2;
  }
  const callPermissions = parsePermissionSet(options.value.allow, "--allow");
  if (callPermissions.ok === false) {
    writeJson(stdout, resolvedOperationFailure(entry, callPermissions.diagnostic.code, callPermissions.diagnostic.message));
    return 2;
  }
  const input = await readOperationInput(options.value.inputSource, stdin);
  if (input.ok === false) {
    writeJson(stdout, resolvedOperationFailure(entry, input.diagnostic.code, input.diagnostic.message));
    return 2;
  }

  const result = entry.kind === "api" && entry.api !== undefined
    ? await runApiOperation({
      operationName: name,
      input: input.value,
      dryRun: options.value.dryRun,
      confirmDestructive: options.value.confirmDestructive,
      callPermissions: callPermissions.value,
      environment: dependencies.environment ?? process.env,
      fetch: dependencies.fetch ?? (globalThis.fetch as FetchLike),
    })
    : await runWorkflow(name, input.value, options.value, callPermissions.value, dependencies);
  writeJson(stdout, result);
  if (options.value.verbose) writeVerbose(stderr, entry, result.kind === "api" ? result.response?.status : undefined, options.value.dryRun, result.success);
  if (result.success) return 0;
  return result.diagnostics.some((diagnostic) => diagnostic.code === "INVALID_INPUT") ? 2 : 1;
}

async function runWorkflow(
  name: string,
  input: unknown,
  options: CallOptions,
  callPermissions: ReadonlySet<"CREATE" | "DELETE" | "READ" | "UPDATE">,
  dependencies: CliDependencies,
): Promise<WorkflowExecutionEnvelope> {
  if (name !== "page.export-subtree") {
    if (name === "snapshot.export-markdown") {
      return runExportMarkdownWorkflow({ input, dryRun: options.dryRun, callPermissions });
    }
    if (name === "page.prepare-markdown-update") {
      return runPrepareMarkdownUpdateWorkflow({ input, dryRun: options.dryRun, callPermissions });
    }
    if (name === "page.inspect-markdown-preservation") {
      return runInspectMarkdownPreservationWorkflow({ input, dryRun: options.dryRun, callPermissions });
    }
    if (name === "page.prepare-markdown-create") {
      return runPrepareMarkdownCreateWorkflow({ input, dryRun: options.dryRun, callPermissions });
    }
    if (name === "article.prepare-confluence-create") {
      return runPrepareArticleConfluenceCreateWorkflow({ input, dryRun: options.dryRun, callPermissions });
    }
    if (name === "article.apply-confluence-create") {
      return runApplyArticleConfluenceCreateWorkflow({
        input,
        dryRun: options.dryRun,
        confirmDestructive: options.confirmDestructive,
        callPermissions,
        environment: dependencies.environment ?? process.env,
        fetch: dependencies.fetch ?? (globalThis.fetch as FetchLike),
      });
    }
    if (name === "page.apply-markdown-update") {
      return runApplyMarkdownUpdateWorkflow({
        input,
        dryRun: options.dryRun,
        confirmDestructive: options.confirmDestructive,
        callPermissions,
        environment: dependencies.environment ?? process.env,
        fetch: dependencies.fetch ?? (globalThis.fetch as FetchLike),
      });
    }
    if (name === "page.apply-markdown-create") {
      return runApplyMarkdownCreateWorkflow({
        input,
        dryRun: options.dryRun,
        confirmDestructive: options.confirmDestructive,
        callPermissions,
        environment: dependencies.environment ?? process.env,
        fetch: dependencies.fetch ?? (globalThis.fetch as FetchLike),
      });
    }
    if (name === "snapshot.prepare-import") {
      return runPrepareSnapshotImportWorkflow({ input, dryRun: options.dryRun, callPermissions });
    }
    if (name === "snapshot.apply-import") {
      return runApplySnapshotImportWorkflow({
        input,
        dryRun: options.dryRun,
        confirmDestructive: options.confirmDestructive,
        callPermissions,
        environment: dependencies.environment ?? process.env,
        fetch: dependencies.fetch ?? (globalThis.fetch as FetchLike),
      });
    }
    return { schemaVersion: 1, operation: name, kind: "workflow", success: false, diagnostics: [{ severity: "error", code: "OPERATION_NOT_IMPLEMENTED", message: "The operation is not implemented in this release.", operation: name }] };
  }
  return runExportSubtreeWorkflow({
    input,
    dryRun: options.dryRun,
    callPermissions,
    environment: dependencies.environment ?? process.env,
    fetch: dependencies.fetch ?? (globalThis.fetch as FetchLike),
  });
}

function parseCallOptions(args: readonly string[]): CallParseResult {
  let allow: string | undefined;
  let confirmDestructive = false;
  let dryRun = false;
  let inputSource = "-";
  let verbose = false;
  const seen = new Set<string>();

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--input" || argument === "--allow") {
      if (seen.has(argument)) return { ok: false, message: `Duplicate option: ${argument}.` };
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) return { ok: false, message: `Missing value for ${argument}.` };
      seen.add(argument);
      if (argument === "--input") inputSource = value;
      if (argument === "--allow") allow = value;
      index += 1;
      continue;
    }
    if (argument === "--dry-run" || argument === "--confirm-destructive" || argument === "--verbose") {
      if (seen.has(argument)) return { ok: false, message: `Duplicate option: ${argument}.` };
      seen.add(argument);
      if (argument === "--dry-run") dryRun = true;
      if (argument === "--confirm-destructive") confirmDestructive = true;
      if (argument === "--verbose") verbose = true;
      continue;
    }
    return { ok: false, message: `Unknown option: ${argument}.` };
  }
  return { ok: true, value: { allow, confirmDestructive, dryRun, inputSource, verbose } };
}

interface InputReadFailure {
  readonly diagnostic: Diagnostic;
  readonly ok: false;
}

interface InputReadSuccess {
  readonly ok: true;
  readonly value: unknown;
}

type InputReadResult = InputReadFailure | InputReadSuccess;

async function readOperationInput(source: string, stdin: Readable): Promise<InputReadResult> {
  let text: string;
  try {
    text = source === "-" ? await readStdin(stdin) : await readFile(source, "utf8");
  } catch {
    return invalidInput("Operation input could not be read.");
  }
  if (text.trim().length === 0) return invalidInput("Operation input must contain one JSON object.");
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return invalidInput("Operation input must contain one valid JSON value.");
  }
}

async function readStdin(stdin: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString("utf8");
}

function invalidInput(message: string): InputReadFailure {
  return {
    ok: false,
    diagnostic: { severity: "error", code: "INVALID_INPUT", message },
  };
}

function resolvedOperationFailure(entry: CatalogEntry, code: string, message: string): Record<string, unknown> {
  const result: Record<string, unknown> = {
    schemaVersion: 1,
    operation: entry.name,
    kind: entry.kind,
    success: false,
    diagnostics: [{ severity: "error", code, message, operation: entry.name }],
  };
  if (entry.api !== undefined) {
    result.api = {
      version: "v2",
      operationId: entry.api.operationId,
      method: entry.api.method,
      pathTemplate: entry.api.pathTemplate,
    };
  }
  return result;
}

function writeVerbose(stderr: Writable, entry: CatalogEntry, httpStatus: number | undefined, dryRun: boolean, success: boolean): void {
  const event: Record<string, unknown> = {
    event: dryRun ? "dry-run" : "api-call",
    operation: entry.name,
    kind: entry.kind,
    success,
  };
  if (entry.api !== undefined) {
    event.operationId = entry.api.operationId;
    event.method = entry.api.method;
    event.pathTemplate = entry.api.pathTemplate;
  }
  if (httpStatus !== undefined) event.httpStatus = httpStatus;
  stderr.write(`verbose: ${stringifyJson(event)}\n`);
}

const isBundleEntry = (globalThis as typeof globalThis & { __MIKU_CONFLUENCE_BUNDLE_ENTRY__?: boolean }).__MIKU_CONFLUENCE_BUNDLE_ENTRY__ === true;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && !isBundleEntry) {
  process.exitCode = await main();
}
