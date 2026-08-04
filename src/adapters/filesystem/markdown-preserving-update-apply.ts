import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { DOMParser, Node, XMLSerializer, type Element } from "@xmldom/xmldom";
import { stringifyJson } from "../../core/json.js";
import { canonicalJson, sha256 } from "../../core/markdown/markdown-storage-profile.js";
import type { ApiExecutionEnvelope, Diagnostic, WorkflowExecutionEnvelope } from "../../core/types.js";
import type { ApplyMarkdownUpdateInput } from "../../core/workflows/apply-markdown-update.js";
import { planSnapshotOutput, type SnapshotWriterPlan } from "./snapshot-writer.js";
import type { MarkdownUpdateApiPort } from "./markdown-update-apply.js";

const operationName = "page.apply-markdown-update" as const;
const serializer = new XMLSerializer();

interface ArtifactReference {
  readonly path: string;
  readonly sha256: string;
}

interface OpaqueExpectation {
  readonly blockKey: string;
  readonly kind: "complex-table" | "storage-node" | "structured-macro";
  readonly storagePath: string;
  readonly storageFragmentSha256: string;
}

interface PreservingPlan {
  readonly baseStorage: string;
  readonly baseStorageSha256: string;
  readonly baseVersion: number;
  readonly candidateStorage: string;
  readonly nextVersion: number;
  readonly opaqueExpectations: readonly OpaqueExpectation[];
  readonly pageId: string;
  readonly planDigest: string;
  readonly title: string;
}

export interface PreservingMarkdownUpdateApplyInspection {
  readonly outputPlan: SnapshotWriterPlan;
  readonly plan: PreservingPlan;
}

interface RemotePage {
  readonly id: string;
  readonly status: "current";
  readonly storage: string;
  readonly title: string;
  readonly version: number;
}

/**
 * Test-only preserving apply inspection. This is deliberately not wired to the
 * public CLI, so a preserving review plan cannot initiate a live request.
 */
export async function inspectPreservingMarkdownUpdateApplyForTest(input: ApplyMarkdownUpdateInput): Promise<{ readonly ok: true; readonly value: PreservingMarkdownUpdateApplyInspection } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const plan = await loadPlan(input);
  if (plan.ok === false) return plan;
  const outputPlan = await planSnapshotOutput(input.attemptDirectory, operationName);
  if (outputPlan.ok === false) return outputPlan;
  return { ok: true, value: { plan: plan.value, outputPlan: outputPlan.value } };
}

/**
 * Executes only against an injected fake API port in unit tests. No product or
 * CLI entry point calls this function.
 */
export async function applyInspectedPreservingMarkdownUpdateForTest(
  inspection: PreservingMarkdownUpdateApplyInspection,
  api: MarkdownUpdateApiPort,
): Promise<WorkflowExecutionEnvelope> {
  let writer: PreservingAttemptWriter;
  try {
    writer = await PreservingAttemptWriter.create(inspection.outputPlan);
  } catch {
    return failure(inspection.plan, "unresolved", 0, [diagnostic("FILESYSTEM_ERROR", "The preserving apply attempt directory could not be created.", inspection.plan)], inspection.outputPlan.outputDirectory);
  }
  try {
    const candidateCheck = verifyOpaqueExpectations(inspection.plan.candidateStorage, inspection.plan.opaqueExpectations);
    if (candidateCheck.ok === false) {
      const diagnostics = [diagnostic("PRESERVATION_CANDIDATE_INVALID", candidateCheck.reason, inspection.plan)];
      await writer.writeAttempt(attemptRecord(inspection.plan, "blocked", 0, diagnostics));
      await writer.finalize();
      return failure(inspection.plan, "blocked", 0, diagnostics, inspection.outputPlan.outputDirectory);
    }
    return await applyAndVerify(inspection.plan, inspection.outputPlan.outputDirectory, writer, api, candidateCheck.value);
  } catch {
    await writer.abort();
    return failure(inspection.plan, "unresolved", 0, [diagnostic("FILESYSTEM_ERROR", "The preserving apply attempt artifacts could not be written safely.", inspection.plan)], inspection.outputPlan.outputDirectory);
  }
}

async function applyAndVerify(
  plan: PreservingPlan,
  attemptDirectory: string,
  writer: PreservingAttemptWriter,
  api: MarkdownUpdateApiPort,
  candidate: readonly { readonly expectation: OpaqueExpectation; readonly serialized: string }[],
): Promise<WorkflowExecutionEnvelope> {
  const before = await api.getPageById(plan.pageId);
  if (!before.success) return await stop(writer, plan, "unresolved", 1, apiFailure("REMOTE_PRECONDITION_READ_FAILED", "The current page could not be re-read before the update; no PUT was issued.", plan, before.diagnostics), attemptDirectory);
  const current = remotePage(before, plan);
  if (current.ok === false) return await stop(writer, plan, "unresolved", 1, [current.diagnostic], attemptDirectory);
  await writer.writeArtifact("remote-before.storage.xml", current.value.storage);
  if (current.value.version !== plan.baseVersion) return await stop(writer, plan, "blocked", 1, [diagnostic("VERSION_CONFLICT", "The current page version differs from the reviewed base version; no PUT was issued.", plan)], attemptDirectory, current.value);
  if (sha256(current.value.storage) !== plan.baseStorageSha256) return await stop(writer, plan, "blocked", 1, [diagnostic("BASE_STORAGE_CONFLICT", "The current Storage XML digest differs from the reviewed base; no PUT was issued.", plan)], attemptDirectory, current.value);

  const updated = await api.updatePage({
    path: { id: plan.pageId },
    body: {
      id: plan.pageId,
      status: "current",
      title: plan.title,
      body: { representation: "storage", value: plan.candidateStorage },
      version: { number: plan.nextVersion },
    },
  });
  if (!updated.success) return await stop(writer, plan, "unresolved", 2, apiFailure("UPDATE_REQUEST_FAILED", "The update request did not return success. The outcome is unresolved and was not retried.", plan, updated.diagnostics), attemptDirectory, current.value);

  const after = await api.getPageById(plan.pageId);
  if (!after.success) return await stop(writer, plan, "unresolved", 3, apiFailure("POSTCONDITION_READ_FAILED", "The page could not be re-read after a successful PUT. The update outcome is unresolved and was not retried.", plan, after.diagnostics), attemptDirectory, current.value);
  const accepted = remotePage(after, plan);
  if (accepted.ok === false) return await stop(writer, plan, "unresolved", 3, [accepted.diagnostic], attemptDirectory, current.value);
  await writer.writeArtifact("accepted.storage.xml", accepted.value.storage);
  const preservation = verifyAcceptedOpaqueExpectations(candidate, accepted.value.storage);
  const postcondition = {
    schemaVersion: "miku-confluence.markdown-preserving-update-postcondition/v1",
    page: { id: accepted.value.id, title: accepted.value.title, status: accepted.value.status, version: accepted.value.version },
    planDigest: plan.planDigest,
    acceptedStorageSha256: sha256(accepted.value.storage),
    opaqueExtensions: preservation.ok ? preservation.value : { verified: false, reason: preservation.reason },
  };
  await writer.writeArtifact("preservation-postcondition.json", `${stringifyJson(postcondition)}\n`);
  const divergent = accepted.value.title !== plan.title || accepted.value.version !== plan.nextVersion || preservation.ok === false;
  const diagnostics = divergent
    ? [diagnostic("PRESERVATION_POSTCONDITION_DIVERGENCE", "The re-read page does not retain every reviewed opaque extension at its expected candidate location.", plan)]
    : [info("PRESERVATION_POSTCONDITION_VERIFIED", "The fake re-read page retains every reviewed opaque extension at its expected candidate location.", plan)];
  return await stop(writer, plan, divergent ? "unresolved" : "updated", 3, diagnostics, attemptDirectory, current.value, accepted.value, postcondition);
}

async function stop(
  writer: PreservingAttemptWriter,
  plan: PreservingPlan,
  outcome: "blocked" | "unresolved" | "updated",
  requestCount: number,
  diagnostics: readonly Diagnostic[],
  attemptDirectory: string,
  before?: RemotePage,
  after?: RemotePage,
  postcondition?: unknown,
): Promise<WorkflowExecutionEnvelope> {
  await writer.writeAttempt(attemptRecord(plan, outcome, requestCount, diagnostics, before, after, postcondition));
  await writer.finalize();
  return outcome === "updated"
    ? success(plan, outcome, requestCount, diagnostics, attemptDirectory)
    : failure(plan, outcome, requestCount, diagnostics, attemptDirectory);
}

async function loadPlan(input: ApplyMarkdownUpdateInput): Promise<{ readonly ok: true; readonly value: PreservingPlan } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const directory = resolve(input.planDirectory);
  const stat = await safeLstat(directory);
  if (stat === undefined || !stat.isDirectory() || stat.isSymbolicLink()) return invalidPlan("The plan directory must be a non-symbolic-link directory.");
  const raw = await readJsonFile(resolve(directory, "update-plan.json"));
  if (!isRecord(raw)) return invalidPlan("update-plan.json is missing or invalid.");
  const planDigest = digestValue(raw.planDigest);
  if (planDigest === undefined || planDigest !== input.expectedPlanDigest) return planDigestMismatch("The supplied plan digest does not match the immutable plan.");
  const { planDigest: _ignored, ...covered } = raw;
  try {
    if (sha256(canonicalJson(covered)) !== planDigest) return planDigestMismatch("The plan digest does not match its immutable content.");
  } catch {
    return invalidPlan("The plan cannot be canonicalized safely.");
  }
  const page = raw.page;
  const source = raw.source;
  const assessment = raw.assessment;
  const safety = raw.safety;
  const artifacts = raw.artifacts;
  if (raw.schemaVersion !== "miku-confluence.markdown-preserving-update-plan/v1" || raw.profileVersion !== "miku-confluence.markdown-preservation/v1" || !isRecord(page) || !isRecord(source) || !isRecord(assessment) || !isRecord(safety) || !isRecord(artifacts)) return invalidPlan("The plan is not a supported preserving review plan.");
  const pageId = decimalId(page.id);
  const title = stringValue(page.title);
  const baseVersion = integerValue(page.baseVersion);
  const baseStorageSha256 = stringValue(source.baseStorageSha256);
  if (pageId === undefined || title === undefined || title.length === 0 || baseVersion === undefined || baseVersion < 1 || page.status !== "current" || !isDigest(baseStorageSha256) || source.snapshotSchemaVersion !== "miku-confluence.export/v1" || !isDigest(source.sidecarSha256)) return invalidPlan("The preserving review plan identity or provenance is invalid.");
  if (assessment.candidateGeneration !== "complete" || assessment.candidateEligible !== true || assessment.applyAction !== "review" || assessment.applyEligible !== false || assessment.blockerCount !== 0 || safety.requiredPermission !== "READ" || safety.applyAvailable !== false || safety.automaticRetry !== false || safety.automaticMerge !== false) return invalidPlan("The plan is not an eligible local preserving review candidate.");
  const loaded = await loadArtifacts(directory, artifacts);
  if (loaded.ok === false) return loaded;
  const baseStorage = loaded.value.contents.baseStorage;
  const candidateStorage = loaded.value.contents.candidateStorage;
  const candidatePreservation = loaded.value.contents.candidatePreservation;
  if (baseStorage === undefined || candidateStorage === undefined || candidatePreservation === undefined || sha256(baseStorage) !== baseStorageSha256) return invalidPlan("The preserving base or candidate artifacts are invalid.");
  const opaqueExpectations = parseOpaqueExpectations(candidatePreservation, pageId, source.sidecarSha256, sha256(candidateStorage));
  if (opaqueExpectations.ok === false) return invalidPlan(opaqueExpectations.reason);
  return { ok: true, value: { baseStorage, baseStorageSha256, baseVersion, candidateStorage, nextVersion: baseVersion + 1, opaqueExpectations: opaqueExpectations.value, pageId, planDigest, title } };
}

function parseOpaqueExpectations(value: string, pageId: string, sidecarSha256: unknown, candidateStorageSha256: string): { readonly ok: true; readonly value: readonly OpaqueExpectation[] } | { readonly ok: false; readonly reason: string } {
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { return { ok: false, reason: "The candidate preservation artifact is not JSON." }; }
  if (!isRecord(parsed) || parsed.schemaVersion !== "miku-confluence.markdown-candidate-preservation/v1" || parsed.profileVersion !== "miku-confluence.markdown-preservation/v1" || parsed.pageId !== pageId || parsed.sourceSidecarSha256 !== sidecarSha256 || parsed.candidateStorageSha256 !== candidateStorageSha256 || !Array.isArray(parsed.items)) return { ok: false, reason: "The candidate preservation artifact does not match the reviewed plan." };
  const expectations: OpaqueExpectation[] = [];
  const paths = new Set<string>();
  for (const item of parsed.items) {
    if (!isRecord(item) || item.category !== "opaqueExtension") continue;
    const blockKey = stringValue(item.blockKey);
    const storagePath = stringValue(item.targetStoragePath);
    const storageFragmentSha256 = stringValue(item.sourceValue);
    if (blockKey === undefined || !/^b-[a-f0-9]{64}$/u.test(blockKey) || !isOpaqueKind(item.attribute) || !isTopLevelStoragePath(storagePath) || !isDigest(storageFragmentSha256) || item.disposition !== "preserved-exact" || item.blocking !== false || paths.has(storagePath)) return { ok: false, reason: "The candidate preservation artifact has an invalid opaque extension expectation." };
    paths.add(storagePath);
    expectations.push({ blockKey, kind: item.attribute, storagePath, storageFragmentSha256 });
  }
  return expectations.length === 0
    ? { ok: false, reason: "The preserving review candidate has no verified opaque extension expectation." }
    : { ok: true, value: expectations };
}

function verifyOpaqueExpectations(storage: string, expectations: readonly OpaqueExpectation[]): { readonly ok: true; readonly value: readonly { readonly expectation: OpaqueExpectation; readonly serialized: string }[] } | { readonly ok: false; readonly reason: string } {
  try {
    const root = parseStorageFragment(storage).documentElement;
    if (root === null) return { ok: false, reason: "The candidate Storage has no XML root." };
    const verified = expectations.map((expectation) => {
      const element = elementAtStoragePath(root, expectation.storagePath);
      const serialized = element === undefined ? undefined : serializer.serializeToString(element);
      return { expectation, serialized };
    });
    if (verified.some((item) => item.serialized === undefined || sha256(item.serialized) !== item.expectation.storageFragmentSha256 || opaqueKind(item.serialized === undefined ? undefined : elementAtStoragePath(root, item.expectation.storagePath)) !== item.expectation.kind)) return { ok: false, reason: "The candidate Storage does not retain every digest-bound opaque extension at its reviewed location." };
    if (!hasExpectedFragmentCounts(root, verified.map((item) => ({ digest: item.expectation.storageFragmentSha256, expected: item.serialized! })))) return { ok: false, reason: "The candidate Storage contains a duplicate or missing digest-bound opaque extension." };
    return { ok: true, value: verified.map((item) => ({ expectation: item.expectation, serialized: item.serialized! })) };
  } catch {
    return { ok: false, reason: "The candidate Storage could not be parsed for opaque preservation verification." };
  }
}

function verifyAcceptedOpaqueExpectations(candidate: readonly { readonly expectation: OpaqueExpectation; readonly serialized: string }[], acceptedStorage: string): { readonly ok: true; readonly value: { readonly normalization: "xml-serializer-exact/v1"; readonly verified: true; readonly items: readonly { readonly blockKey: string; readonly storagePath: string; readonly storageFragmentSha256: string }[] } } | { readonly ok: false; readonly reason: string } {
  try {
    const root = parseStorageFragment(acceptedStorage).documentElement;
    if (root === null) return { ok: false, reason: "The accepted Storage has no XML root." };
    for (const item of candidate) {
      const accepted = elementAtStoragePath(root, item.expectation.storagePath);
      if (accepted === undefined || serializer.serializeToString(accepted) !== item.serialized) return { ok: false, reason: "A required opaque extension is missing, relocated, or changed in accepted Storage." };
    }
    if (!hasExpectedFragmentCounts(root, candidate.map((item) => ({ digest: item.expectation.storageFragmentSha256, expected: item.serialized })))) return { ok: false, reason: "Accepted Storage contains a duplicate or missing required opaque extension." };
    return { ok: true, value: { normalization: "xml-serializer-exact/v1", verified: true, items: candidate.map((item) => ({ blockKey: item.expectation.blockKey, storagePath: item.expectation.storagePath, storageFragmentSha256: item.expectation.storageFragmentSha256 })) } };
  } catch {
    return { ok: false, reason: "The accepted Storage could not be parsed for opaque preservation verification." };
  }
}

function hasExpectedFragmentCounts(root: Element, expected: readonly { readonly digest: string; readonly expected: string }[]): boolean {
  const required = new Map<string, number>();
  for (const item of expected) required.set(item.digest, (required.get(item.digest) ?? 0) + 1);
  for (const [digest, count] of required) {
    const actual = topLevelElements(root).filter((element) => sha256(serializer.serializeToString(element)) === digest).length;
    if (actual !== count) return false;
  }
  return true;
}

async function loadArtifacts(directory: string, artifacts: Record<string, unknown>): Promise<{ readonly ok: true; readonly value: { readonly contents: Readonly<Record<string, string>> } } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const required = ["baseStorage", "workingMarkdown", "blockMapping", "preservationLedger", "candidateStorage", "previewMarkdown", "candidatePreservation", "diagnostics"];
  if (Object.keys(artifacts).length !== required.length || required.some((role) => !(role in artifacts))) return invalidPlan("The preserving review plan artifact roles are invalid.");
  const contents: Record<string, string> = {};
  for (const role of required) {
    const reference = artifactReference(artifacts[role]);
    const target = reference === undefined ? undefined : artifactTarget(directory, reference.path);
    const content = target === undefined ? undefined : await readRegularTextFile(target);
    if (reference === undefined || content === undefined || sha256(content) !== reference.sha256) return artifactMismatch(`The ${role} artifact no longer matches the reviewed digest.`);
    contents[role] = content;
  }
  return { ok: true, value: { contents } };
}

function remotePage(envelope: ApiExecutionEnvelope, plan: PreservingPlan): { readonly ok: true; readonly value: RemotePage } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  const body = envelope.response?.body;
  if (!isRecord(body)) return { ok: false, diagnostic: diagnostic("REMOTE_PAGE_INVALID", "The re-read page response is not an object.", plan) };
  const id = decimalId(body.id);
  const title = stringValue(body.title);
  const version = isRecord(body.version) ? integerValue(body.version.number) : undefined;
  const storage = isRecord(body.body) && isRecord(body.body.storage) ? stringValue(body.body.storage.value) : undefined;
  if (id !== plan.pageId || title === undefined || body.status !== "current" || version === undefined || version < 1 || storage === undefined) return { ok: false, diagnostic: diagnostic("REMOTE_PAGE_INVALID", "The re-read page response is missing the expected current page identity, version, or Storage XML.", plan) };
  return { ok: true, value: { id, title, status: "current", storage, version } };
}

function attemptRecord(plan: PreservingPlan, outcome: "blocked" | "unresolved" | "updated", requestCount: number, diagnostics: readonly Diagnostic[], before?: RemotePage, after?: RemotePage, postcondition?: unknown) {
  return {
    schemaVersion: "miku-confluence.markdown-preserving-update-attempt/v1",
    operation: operationName,
    testOnly: true,
    plan: { digest: plan.planDigest, pageId: plan.pageId, action: "review" },
    outcome,
    requestCount,
    ...(before === undefined ? {} : { before: { version: before.version, storageSha256: sha256(before.storage) } }),
    ...(after === undefined ? {} : { after: { version: after.version, storageSha256: sha256(after.storage) } }),
    ...(postcondition === undefined ? {} : { postcondition }),
    diagnostics,
  };
}

function success(plan: PreservingPlan, outcome: "updated", requestCount: number, diagnostics: readonly Diagnostic[], attemptDirectory: string): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: true, result: { attemptDirectory, outcome, pageId: plan.pageId, planDigest: plan.planDigest, requestCount }, diagnostics };
}

function failure(plan: PreservingPlan, outcome: "blocked" | "unresolved", requestCount: number, diagnostics: readonly Diagnostic[], attemptDirectory: string): WorkflowExecutionEnvelope {
  return { schemaVersion: 1, operation: operationName, kind: "workflow", success: false, result: { attemptDirectory, outcome, pageId: plan.pageId, planDigest: plan.planDigest, requestCount }, diagnostics };
}

function apiFailure(code: string, message: string, plan: PreservingPlan, apiDiagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
  return [diagnostic(code, message, plan), ...apiDiagnostics.map((item) => ({ ...item, operation: operationName, pageId: plan.pageId }))];
}

function diagnostic(code: string, message: string, plan: PreservingPlan): Diagnostic { return { severity: "error", code, message, operation: operationName, pageId: plan.pageId }; }
function info(code: string, message: string, plan: PreservingPlan): Diagnostic { return { severity: "info", code, message, operation: operationName, pageId: plan.pageId }; }
function invalidPlan(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } { return { ok: false, diagnostic: { severity: "error", code: "INVALID_UPDATE_PLAN", message, operation: operationName } }; }
function planDigestMismatch(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } { return { ok: false, diagnostic: { severity: "error", code: "PLAN_DIGEST_MISMATCH", message, operation: operationName } }; }
function artifactMismatch(message: string): { readonly ok: false; readonly diagnostic: Diagnostic } { return { ok: false, diagnostic: { severity: "error", code: "PLAN_ARTIFACT_MISMATCH", message, operation: operationName } }; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function stringValue(value: unknown): string | undefined { return typeof value === "string" ? value : undefined; }
function decimalId(value: unknown): string | undefined { return typeof value === "string" && /^[0-9]+$/u.test(value) ? value : undefined; }
function isDigest(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value); }
function integerValue(value: unknown): number | undefined { return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined; }
function isOpaqueKind(value: unknown): value is OpaqueExpectation["kind"] { return value === "complex-table" || value === "storage-node" || value === "structured-macro"; }
function isTopLevelStoragePath(value: string | undefined): value is string { return value !== undefined && /^\$\.children\[[0-9]+\]$/u.test(value); }
function artifactReference(value: unknown): ArtifactReference | undefined { return isRecord(value) && typeof value.path === "string" && isDigest(value.sha256) ? { path: value.path, sha256: value.sha256 } : undefined; }
function artifactTarget(directory: string, path: string): string | undefined { if (!/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/u.test(path)) return undefined; const target = resolve(directory, path); return target.startsWith(`${directory}/`) ? target : undefined; }
function digestValue(value: unknown): string | undefined { return isRecord(value) && value.algorithm === "sha256" && value.canonicalization === "RFC8785" && isDigest(value.value) ? value.value : undefined; }

function parseStorageFragment(storage: string) {
  const parser = new DOMParser({ locator: false, onError(level, message) { if (level !== "warning") throw new Error(message); } });
  return parser.parseFromString(`<miku-root xmlns:ac="http://atlassian.com/content" xmlns:ri="http://atlassian.com/resource/identifier">${storage}</miku-root>`, "application/xml");
}

function elementAtStoragePath(root: Element, storagePath: string): Element | undefined {
  const index = Number(/^\$\.children\[([0-9]+)\]$/u.exec(storagePath)?.[1]);
  if (!Number.isSafeInteger(index)) return undefined;
  const child = root.childNodes.item(index);
  return child?.nodeType === Node.ELEMENT_NODE ? child as Element : undefined;
}

function topLevelElements(root: Element): readonly Element[] {
  const elements: Element[] = [];
  for (let index = 0; index < root.childNodes.length; index += 1) {
    const child = root.childNodes.item(index);
    if (child?.nodeType === Node.ELEMENT_NODE) elements.push(child as Element);
  }
  return elements;
}

function opaqueKind(element: Element | undefined): OpaqueExpectation["kind"] | undefined {
  const tag = element?.nodeName.toLowerCase();
  return tag === undefined ? undefined : tag === "table" ? "complex-table" : tag === "ac:structured-macro" ? "structured-macro" : "storage-node";
}

async function safeLstat(path: string) { try { return await lstat(path); } catch { return undefined; } }
async function readRegularTextFile(path: string): Promise<string | undefined> { const stat = await safeLstat(path); if (stat === undefined || !stat.isFile() || stat.isSymbolicLink()) return undefined; try { return await readFile(path, "utf8"); } catch { return undefined; } }
async function readJsonFile(path: string): Promise<unknown | undefined> { const text = await readRegularTextFile(path); if (text === undefined) return undefined; try { return JSON.parse(text); } catch { return undefined; } }

class PreservingAttemptWriter {
  private constructor(private readonly plan: SnapshotWriterPlan, private readonly stagingDirectory: string) {}
  static async create(plan: SnapshotWriterPlan): Promise<PreservingAttemptWriter> { return new PreservingAttemptWriter(plan, await mkdtemp(resolve(dirname(plan.finalDirectory), `.${basename(plan.finalDirectory)}.miku-confluence-staging-`))); }
  async writeArtifact(path: "accepted.storage.xml" | "preservation-postcondition.json" | "remote-before.storage.xml", value: string): Promise<void> { const target = resolve(this.stagingDirectory, "artifacts", path); await mkdir(dirname(target), { recursive: true }); await writeFile(target, value, "utf8"); }
  async writeAttempt(value: unknown): Promise<void> { await writeFile(resolve(this.stagingDirectory, "attempt.json"), `${stringifyJson(value)}\n`, "utf8"); }
  async finalize(): Promise<void> { if (await safeLstat(this.plan.finalDirectory) !== undefined) throw new Error("final output exists"); await rename(this.stagingDirectory, this.plan.finalDirectory); }
  async abort(): Promise<void> { await rm(this.stagingDirectory, { recursive: true, force: true }); }
}
