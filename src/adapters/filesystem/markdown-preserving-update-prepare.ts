import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { DOMParser, Node, XMLSerializer, type Element } from "@xmldom/xmldom";
import { stringifyJson } from "../../core/json.js";
import { canonicalBlockStyle, parseBlockPresentation, parseConservativeStyle, type TypedBlockPresentation } from "../../core/markdown/block-presentation.js";
import {
  canonicalJson,
  compareNormalized,
  parseStorageToNormalized,
  parseWorkingMarkdown,
  renderMarkdown,
  renderStorage,
  sha256,
  type NormalizedBlock,
  type NormalizedMarkdownDocument,
} from "../../core/markdown/markdown-storage-profile.js";
import {
  mapPreservationBlocks,
  parsePreservationDocument,
  preservationProfileVersion,
  validatePreservationSidecar,
  type PreservationBaselineBlock,
  type PreservationBlockMapping,
  type PreservationDocument,
  type PreservationSidecar,
} from "../../core/markdown/preservation.js";
import type { Diagnostic, MarkdownUpdatePrepareResult, WorkflowExecutionEnvelope } from "../../core/types.js";
import { operationName, prepareMarkdownUpdateFailure, type PrepareMarkdownUpdateInput } from "../../core/workflows/prepare-markdown-update.js";
import { planSnapshotOutput, type SnapshotWriterPlan } from "./snapshot-writer.js";

const preservingPlanSchemaVersion = "miku-confluence.markdown-preserving-update-plan/v1";
const candidatePreservationSchemaVersion = "miku-confluence.markdown-candidate-preservation/v1";
const serializer = new XMLSerializer();

interface PreservingSource {
  readonly baseStorage: string;
  readonly baseStorageSha256: string;
  readonly baseVersion: number;
  readonly openApiSha256?: string;
  readonly pageId: string;
  readonly sidecar: PreservationSidecar;
  readonly sidecarSha256: string;
  readonly title: string;
  readonly workingMarkdown: string;
  readonly working: PreservationDocument;
}

interface Artifact {
  readonly path: string;
  readonly sha256: string;
}

type ArtifactName = "baseStorage" | "workingMarkdown" | "candidateStorage" | "previewMarkdown" | "blockMapping" | "preservationLedger" | "candidatePreservation" | "diagnostics";

interface LedgerItem {
  readonly attribute: string;
  readonly blockKey?: string;
  readonly category: "opaqueIdentifier" | "presentation" | "unreviewedPresentation";
  readonly code?: string;
  readonly disposition: "mapping-lost" | "preserved-equivalent" | "preserved-exact" | "removed-pending-review" | "server-managed-pending" | "unsupported";
  readonly message: string;
  readonly sourceStoragePath: string;
  readonly sourceValue?: string;
  readonly targetMarkdownPath?: string;
  readonly targetStoragePath?: string;
  readonly blocking: boolean;
}

interface PendingBlockPresentation {
  readonly attribute: "margin-left" | "text-align";
  readonly block: PreservationBaselineBlock;
  readonly blockKey: string;
  readonly ledgerIndex: number;
  readonly sourceStoragePath: string;
  readonly targetIndex: number;
  readonly typed: TypedBlockPresentation;
}

export async function preparePreservingMarkdownUpdateFromSnapshot(input: PrepareMarkdownUpdateInput): Promise<WorkflowExecutionEnvelope> {
  const source = await readPreservingSource(input);
  if (source.ok === false) return prepareMarkdownUpdateFailure([source.diagnostic]);
  const outputPlan = await planSnapshotOutput(input.outputDirectory, operationName);
  if (outputPlan.ok === false) return prepareMarkdownUpdateFailure([outputPlan.diagnostic]);

  let writer: PreservingUpdateWriter | undefined;
  try {
    writer = await PreservingUpdateWriter.create(outputPlan.value);
    const mapped = mapPreservationBlocks(source.value.sidecar.blocks, source.value.working.blocks);
    const mappingByKey = new Map(mapped.mappings.map((mapping) => [mapping.blockKey, mapping]));
    const diagnostics: Diagnostic[] = [];
    const ledger: LedgerItem[] = [];
    let blockerCount = 0;

    const addDiagnostic = (code: string, message: string, path?: string): void => {
      blockerCount += 1;
      diagnostics.push({ severity: "error", code, message, operation: operationName, pageId: source.value.pageId, ...(path === undefined ? {} : { path }) });
    };
    for (const mapping of mapped.mappings) {
      if (mapping.state === "ambiguous") addDiagnostic("PRESERVATION_BLOCK_MAPPING_AMBIGUOUS", "A source Markdown block has more than one equally valid working Markdown destination.", mapping.sourceMarkdownPath);
      if (mapping.state === "incompatible") addDiagnostic("PRESERVATION_BLOCK_KIND_INCOMPATIBLE", "A source Markdown block changed to an incompatible working Markdown block kind.", mapping.sourceMarkdownPath);
    }

    const noOp = mapped.newWorkingMarkdownPaths.length === 0 && mapped.mappings.every((mapping) => mapping.state === "unchanged");
    if (noOp) {
      for (const annotation of source.value.sidecar.annotations) {
        for (const [attribute, value] of Object.entries(annotation.presentation ?? {})) {
          ledger.push(exactLedger(annotation.blockKey, annotation.storagePath, "presentation", attribute, value));
        }
        for (const [attribute, value] of Object.entries(annotation.opaqueIdentifiers ?? {})) {
          ledger.push(exactLedger(annotation.blockKey, annotation.storagePath, "opaqueIdentifier", attribute, value));
        }
      }
      return await writePreservingOutcome({
        source: source.value,
        writer,
        mapped,
        ledger,
        diagnostics,
        blockerCount,
        candidateStorage: source.value.baseStorage,
        previewMarkdown: workingProfileMarkdown(source.value.title, source.value.working.body),
        candidateEligible: true,
        action: "no-op",
        outputDirectory: input.outputDirectory,
      });
    }

    const profileMarkdown = workingProfileMarkdown(source.value.title, source.value.working.body);
    const workingProfile = parseWorkingMarkdown(profileMarkdown, source.value.title);
    if (workingProfile.ok === false) {
      addDiagnostic(workingProfile.problem.code, workingProfile.problem.message, workingProfile.problem.nodePath);
      return await writePreservingOutcome({ source: source.value, writer, mapped, ledger, diagnostics, blockerCount, candidateEligible: false, action: "blocked", outputDirectory: input.outputDirectory });
    }
    const alignment = verifyProfileAlignment(source.value.working.blocks, workingProfile.value.blocks);
    if (alignment.ok === false) {
      addDiagnostic("PRESERVATION_PROFILE_AST_MISMATCH", alignment.reason);
      return await writePreservingOutcome({ source: source.value, writer, mapped, ledger, diagnostics, blockerCount, candidateEligible: false, action: "blocked", outputDirectory: input.outputDirectory });
    }

    const baseDocument = parseStorageFragment(source.value.baseStorage);
    const pending: PendingBlockPresentation[] = [];
    for (const issue of unreviewedSourcePresentation(baseDocument, source.value.sidecar)) {
      const blocked: LedgerItem = {
        ...(issue.blockKey === undefined ? {} : { blockKey: issue.blockKey }),
        sourceStoragePath: issue.storagePath,
        category: "unreviewedPresentation",
        attribute: issue.attribute,
        ...(issue.value === undefined ? {} : { sourceValue: issue.value }),
        disposition: "unsupported",
        blocking: true,
        code: "PRESERVATION_ATTRIBUTE_UNSUPPORTED",
        message: issue.reason,
      };
      ledger.push(blocked);
      addDiagnostic(blocked.code!, blocked.message, issue.storagePath);
    }
    for (const annotation of source.value.sidecar.annotations) {
      const mapping = annotation.blockKey === undefined ? undefined : mappingByKey.get(annotation.blockKey);
      const block = annotation.blockKey === undefined ? undefined : source.value.sidecar.blocks.find((item) => item.blockKey === annotation.blockKey);
      for (const [attribute, value] of Object.entries(annotation.opaqueIdentifiers ?? {})) {
        const item = mappedLedger(annotation.blockKey, annotation.storagePath, mapping, "opaqueIdentifier", attribute, value);
        if (item.blocking) addDiagnostic(item.code ?? "PRESERVATION_BLOCK_MAPPING_AMBIGUOUS", item.message, mapping?.sourceMarkdownPath);
        else {
          const blocked: LedgerItem = { ...item, disposition: "server-managed-pending", blocking: true, code: "PRESERVATION_IDENTIFIER_UNVERIFIED", message: "A Confluence-managed identifier cannot be reused or normalized by this local-only preserving profile." };
          ledger.push(blocked);
          addDiagnostic(blocked.code!, blocked.message, mapping?.sourceMarkdownPath);
          continue;
        }
        ledger.push(item);
      }
      for (const [attribute, value] of Object.entries(annotation.presentation ?? {})) {
        const item = mappedLedger(annotation.blockKey, annotation.storagePath, mapping, "presentation", attribute, value);
        if (item.blocking || block === undefined || mapping === undefined) {
          ledger.push(item);
          addDiagnostic(item.code ?? "PRESERVATION_BLOCK_MAPPING_AMBIGUOUS", item.message, mapping?.sourceMarkdownPath);
          continue;
        }
        const targetIndex = markdownPathIndex(mapping.targetMarkdownPath);
        const sourceElement = sourceElementAt(baseDocument, annotation.storagePath);
        if (targetIndex === undefined || sourceElement === undefined || annotation.storagePath !== block.storagePath || annotation.nodeName.toLowerCase() !== block.nodeName.toLowerCase() || !isSupportedBlockElement(block.nodeName) || !matchesProfileElement(block.nodeName, workingProfile.value.blocks[targetIndex])) {
          const unsupported = unsupportedLedger(annotation.blockKey, annotation.storagePath, attribute, value, mapping.targetMarkdownPath, "The presentation attribute is not attached directly to a compatible top-level paragraph or heading.");
          ledger.push(unsupported);
          addDiagnostic(unsupported.code!, unsupported.message, mapping.targetMarkdownPath);
          continue;
        }
        const sourceStyle = inspectSourceElementPresentation(sourceElement);
        if (sourceStyle.ok === false || sourceStyle.value[attribute] !== value) {
          const unsupported = unsupportedLedger(annotation.blockKey, annotation.storagePath, attribute, value, mapping.targetMarkdownPath, sourceStyle.ok === false ? sourceStyle.reason : "The sidecar presentation value no longer matches the source Storage element.");
          ledger.push(unsupported);
          addDiagnostic(unsupported.code!, unsupported.message, mapping.targetMarkdownPath);
          continue;
        }
        const typed = parseBlockPresentation(attribute, value);
        if (typed.ok === false) {
          const unsupported = unsupportedLedger(annotation.blockKey, annotation.storagePath, attribute, value, mapping.targetMarkdownPath, typed.reason);
          ledger.push(unsupported);
          addDiagnostic(unsupported.code!, unsupported.message, mapping.targetMarkdownPath);
          continue;
        }
        const ledgerIndex = ledger.length;
        ledger.push({
          sourceStoragePath: annotation.storagePath,
          ...(annotation.blockKey === undefined ? {} : { blockKey: annotation.blockKey }),
          ...(mapping.targetMarkdownPath === undefined ? {} : { targetMarkdownPath: mapping.targetMarkdownPath }),
          targetStoragePath: `$.children[${targetIndex}]`,
          category: "presentation",
          attribute,
          sourceValue: value,
          disposition: "unsupported",
          blocking: false,
          message: "The typed block presentation is pending candidate reconstruction.",
        });
        pending.push({ attribute: typed.value.name, block, blockKey: annotation.blockKey!, ledgerIndex, sourceStoragePath: annotation.storagePath, targetIndex, typed: typed.value });
      }
    }

    const candidate = applyBlockPresentation(renderStorage(workingProfile.value), pending);
    if (candidate.ok === false) {
      addDiagnostic("PRESERVATION_CANDIDATE_INVALID", candidate.reason);
      for (const item of pending) ledger[item.ledgerIndex] = unsupportedLedger(item.blockKey, item.sourceStoragePath, item.attribute, item.typed.value, `$.blocks[${item.targetIndex}]`, "The candidate Storage could not receive the reviewed block presentation.");
      return await writePreservingOutcome({ source: source.value, writer, mapped, ledger, diagnostics, blockerCount: blockerCount + pending.length, candidateEligible: false, action: "blocked", outputDirectory: input.outputDirectory });
    }
    const projected = validateCandidateProjection(candidate.value.storage, pending, source.value.title);
    if (projected.ok === false) {
      addDiagnostic("PRESERVATION_CANDIDATE_INVALID", projected.reason);
      for (const item of pending) ledger[item.ledgerIndex] = unsupportedLedger(item.blockKey, item.sourceStoragePath, item.attribute, item.typed.value, `$.blocks[${item.targetIndex}]`, "The candidate Storage presentation does not satisfy the typed preservation contract.");
      return await writePreservingOutcome({ source: source.value, writer, mapped, ledger, diagnostics, blockerCount: blockerCount + pending.length, candidateStorage: candidate.value.storage, candidateEligible: false, action: "blocked", outputDirectory: input.outputDirectory });
    }
    const roundTrip = compareNormalized(workingProfile.value, projected.value.document, sha256(profileMarkdown), sha256(projected.value.visibleStorage));
    if (!roundTrip.structurallyEquivalent) addDiagnostic("ROUND_TRIP_INVALID", "The candidate Storage does not project to structurally equivalent working Markdown.");
    for (const item of pending) {
      ledger[item.ledgerIndex] = {
        blockKey: item.blockKey,
        sourceStoragePath: item.sourceStoragePath,
        targetMarkdownPath: `$.blocks[${item.targetIndex}]`,
        targetStoragePath: `$.children[${item.targetIndex}]`,
        category: "presentation",
        attribute: item.attribute,
        sourceValue: item.typed.value,
        disposition: "preserved-equivalent",
        blocking: false,
        message: "The typed block presentation appears in the local candidate with its canonical equivalent value.",
      };
    }
    const candidateEligible = blockerCount === 0 && roundTrip.structurallyEquivalent;
    return await writePreservingOutcome({
      source: source.value,
      writer,
      mapped,
      ledger,
      diagnostics,
      blockerCount,
      candidateStorage: candidate.value.storage,
      previewMarkdown: renderMarkdown(projected.value.document),
      candidateEligible,
      action: candidateEligible ? "review" : "blocked",
      outputDirectory: input.outputDirectory,
      roundTrip,
    });
  } catch {
    if (writer !== undefined) await writer.abort();
    return prepareMarkdownUpdateFailure([{ severity: "error", code: "FILESYSTEM_ERROR", message: "The preserving Markdown update artifacts could not be written safely.", operation: operationName, pageId: input.pageId }]);
  }
}

async function writePreservingOutcome(input: {
  readonly source: PreservingSource;
  readonly writer: PreservingUpdateWriter;
  readonly mapped: ReturnType<typeof mapPreservationBlocks>;
  readonly ledger: readonly LedgerItem[];
  readonly diagnostics: readonly Diagnostic[];
  readonly blockerCount: number;
  readonly candidateEligible: boolean;
  readonly candidateStorage?: string;
  readonly previewMarkdown?: string;
  readonly action: "blocked" | "no-op" | "review";
  readonly outputDirectory: string;
  readonly roundTrip?: ReturnType<typeof compareNormalized>;
}): Promise<WorkflowExecutionEnvelope> {
  const artifacts: Record<string, Artifact> = {
    baseStorage: await input.writer.writeArtifact("baseStorage", input.source.baseStorage),
    workingMarkdown: await input.writer.writeArtifact("workingMarkdown", input.source.workingMarkdown),
    blockMapping: await input.writer.writeArtifact("blockMapping", `${stringifyJson({ schemaVersion: "miku-confluence.markdown-block-mapping/v1", profileVersion: preservationProfileVersion, pageId: input.source.pageId, mappings: input.mapped.mappings, newWorkingMarkdownPaths: input.mapped.newWorkingMarkdownPaths })}\n`),
    preservationLedger: await input.writer.writeArtifact("preservationLedger", `${stringifyJson({ schemaVersion: "miku-confluence.markdown-preservation-ledger/v2", profileVersion: preservationProfileVersion, pageId: input.source.pageId, items: input.ledger })}\n`),
  };
  if (input.candidateStorage !== undefined) artifacts.candidateStorage = await input.writer.writeArtifact("candidateStorage", input.candidateStorage);
  if (input.previewMarkdown !== undefined) artifacts.previewMarkdown = await input.writer.writeArtifact("previewMarkdown", input.previewMarkdown);
  artifacts.candidatePreservation = await input.writer.writeArtifact("candidatePreservation", `${stringifyJson({ schemaVersion: candidatePreservationSchemaVersion, profileVersion: preservationProfileVersion, pageId: input.source.pageId, sourceSidecarSha256: input.source.sidecarSha256, candidateStorageSha256: input.candidateStorage === undefined ? undefined : sha256(input.candidateStorage), items: input.ledger })}\n`);
  artifacts.diagnostics = await input.writer.writeArtifact("diagnostics", `${stringifyJson(diagnosticsDocument(input.source.pageId, input.diagnostics, input.blockerCount))}\n`);
  const plan = {
    schemaVersion: preservingPlanSchemaVersion,
    profileVersion: preservationProfileVersion,
    page: { id: input.source.pageId, title: input.source.title, status: "current", baseVersion: input.source.baseVersion },
    source: {
      snapshotSchemaVersion: "miku-confluence.export/v1",
      ...(input.source.openApiSha256 === undefined ? {} : { openApiSha256: input.source.openApiSha256 }),
      baseStorageSha256: input.source.baseStorageSha256,
      sidecarSha256: input.source.sidecarSha256,
    },
    artifacts,
    assessment: {
      candidateGeneration: input.candidateStorage === undefined ? "blocked" : "complete",
      candidateEligible: input.candidateEligible,
      applyAction: input.action,
      applyEligible: false,
      blockerCount: input.blockerCount,
      ...(input.roundTrip === undefined ? {} : { roundTrip: input.roundTrip.classification }),
    },
    safety: { requiredPermission: "READ", applyAvailable: false, automaticRetry: false, automaticMerge: false },
  };
  const planDigest = sha256(canonicalJson(plan));
  await input.writer.writePlan({ ...plan, planDigest: { algorithm: "sha256", canonicalization: "RFC8785", value: planDigest } });
  await input.writer.finalize();
  const result: MarkdownUpdatePrepareResult = { pageId: input.source.pageId, outputDirectory: input.outputDirectory, action: input.action, applyEligible: false, planDigest };
  return {
    schemaVersion: 1,
    operation: operationName,
    kind: "workflow",
    success: input.action !== "blocked",
    result,
    diagnostics: input.action === "blocked" ? input.diagnostics : [],
  };
}

async function readPreservingSource(input: PrepareMarkdownUpdateInput): Promise<{ readonly ok: true; readonly value: PreservingSource } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const root = resolve(input.snapshotDirectory);
  const rootStat = await safeLstat(root);
  if (rootStat === undefined || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return invalidSnapshot();
  const manifest = await readJsonFile(resolve(root, "export.json"));
  const tree = await readJsonFile(resolve(root, "tree.json"));
  if (!isRecord(manifest) || manifest.schemaVersion !== "miku-confluence.export/v1" || manifest.complete !== true || !isRecord(tree) || tree.schemaVersion !== "miku-confluence.tree/v1" || !Array.isArray(tree.nodes)) return invalidSnapshot();
  if (!tree.nodes.some((node) => isRecord(node) && node.pageId === input.pageId && node.artifactStatus === "written")) return sourceFailure("PAGE_ID_MISMATCH", "The requested page ID is not a written page in the complete snapshot.", input.pageId);
  const pageDirectory = resolve(root, "pages", input.pageId);
  const pageDirectoryStat = await safeLstat(pageDirectory);
  if (pageDirectoryStat === undefined || !pageDirectoryStat.isDirectory() || pageDirectoryStat.isSymbolicLink()) return invalidSnapshot();
  const page = await readJsonFile(resolve(pageDirectory, "page.api-v2.json"));
  const storage = await readRegularTextFile(resolve(pageDirectory, "body.storage.xml"));
  if (!isRecord(page) || page.id !== input.pageId || page.status !== "current" || typeof page.title !== "string" || !isRecord(page.version) || typeof page.version.number !== "number" || !Number.isSafeInteger(page.version.number) || page.version.number < 1 || storage === undefined || storageValue(page) !== storage) return invalidSnapshot();
  const pageVersion = page.version.number as number;
  const baseStorageSha256 = sha256(storage);
  if (input.expectedBaseStorageSha256 !== undefined && input.expectedBaseStorageSha256 !== baseStorageSha256) return sourceFailure("SOURCE_DIGEST_MISMATCH", "The expected base Storage XML digest does not match the complete snapshot.", input.pageId, "$.expectedBaseStorageSha256");
  const workingMarkdown = await readRegularTextFile(resolve(input.workingMarkdownPath));
  if (workingMarkdown === undefined) return sourceFailure("INVALID_INPUT", "The working Markdown path must name a regular, non-symbolic-link UTF-8 file.", input.pageId, "$.workingMarkdownPath");
  if (input.expectedWorkingMarkdownSha256 !== undefined && input.expectedWorkingMarkdownSha256 !== sha256(workingMarkdown)) return sourceFailure("SOURCE_DIGEST_MISMATCH", "The expected working Markdown digest does not match the input file.", input.pageId, "$.expectedWorkingMarkdownSha256");
  const working = parsePreservationDocument(workingMarkdown, page.title);
  if (working.ok === false) return sourceFailure("PRESERVATION_FRONT_MATTER_INVALID", working.reason, input.pageId, "$.workingMarkdownPath");
  if (working.value.frontMatter.pageId !== input.pageId || working.value.frontMatter.storageSha256 !== baseStorageSha256 || working.value.frontMatter.version !== pageVersion || (working.value.frontMatter.spaceId !== undefined && working.value.frontMatter.spaceId !== page.spaceId)) return sourceFailure("PRESERVATION_BASE_MISMATCH", "The working Markdown provenance does not match the complete snapshot page.", input.pageId, "$.workingMarkdownPath");
  const workingDirectory = dirname(resolve(input.workingMarkdownPath));
  const sidecarPath = resolve(workingDirectory, working.value.frontMatter.attributesPath);
  if (sidecarPath !== resolve(workingDirectory, "page.attributes.json")) return sourceFailure("PRESERVATION_SIDECAR_MISSING", "The generated attribute sidecar path is unsafe or unsupported.", input.pageId, "$.workingMarkdownPath");
  const sidecarText = await readRegularTextFile(sidecarPath);
  if (sidecarText === undefined) return sourceFailure("PRESERVATION_SIDECAR_MISSING", "The generated attribute sidecar is missing or unsafe.", input.pageId, "$.workingMarkdownPath");
  const sidecarSha256 = sha256(sidecarText);
  if (sidecarSha256 !== working.value.frontMatter.attributesSha256) return sourceFailure("PRESERVATION_SIDECAR_DIGEST_MISMATCH", "The attribute sidecar bytes do not match the front matter digest.", input.pageId, "$.workingMarkdownPath");
  const sidecar = validatePreservationSidecar(parseJson(sidecarText));
  if (sidecar.ok === false) return sourceFailure("PRESERVATION_SIDECAR_VERSION_UNSUPPORTED", sidecar.reason, input.pageId, "$.workingMarkdownPath");
  if (sidecar.value.pageId !== input.pageId || sidecar.value.source.storageSha256 !== baseStorageSha256 || sidecar.value.source.version !== pageVersion) return sourceFailure("PRESERVATION_BASE_MISMATCH", "The attribute sidecar provenance does not match the complete snapshot page.", input.pageId, "$.workingMarkdownPath");
  const openApiSha256 = isRecord(manifest.api) && isDigest(manifest.api.openApiSha256) ? manifest.api.openApiSha256 : undefined;
  return { ok: true, value: { baseStorage: storage, baseStorageSha256, baseVersion: pageVersion, ...(openApiSha256 === undefined ? {} : { openApiSha256 }), pageId: input.pageId, sidecar: sidecar.value, sidecarSha256, title: page.title, workingMarkdown, working: working.value } };
}

function verifyProfileAlignment(working: readonly { readonly kind: string }[], profileBlocks: readonly NormalizedBlock[]): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (working.length !== profileBlocks.length) return { ok: false, reason: "The preservation block parser and writable Markdown profile do not agree on the top-level block sequence." };
  for (let index = 0; index < working.length; index += 1) {
    if (working[index]?.kind !== preservationKind(profileBlocks[index])) return { ok: false, reason: `The preservation block parser and writable Markdown profile disagree at $.blocks[${index}].` };
  }
  return { ok: true };
}

function mappedLedger(blockKey: string | undefined, storagePath: string, mapping: PreservationBlockMapping | undefined, category: LedgerItem["category"], attribute: string, value: string): LedgerItem {
  const identity = { ...(blockKey === undefined ? {} : { blockKey }), sourceStoragePath: storagePath, category, attribute, sourceValue: value };
  if (mapping === undefined || mapping.state === "ambiguous" || mapping.state === "incompatible") return { ...identity, disposition: "mapping-lost", blocking: true, code: "PRESERVATION_BLOCK_MAPPING_AMBIGUOUS", message: "The preserved item has no unique compatible Markdown block mapping." };
  if (mapping.state === "deleted") return { ...identity, disposition: "removed-pending-review", blocking: true, code: "PRESERVATION_REMOVAL_REQUIRES_REVIEW", message: "The preserved item belongs to a deleted Markdown block and needs item-scoped review." };
  return { ...identity, ...(mapping.targetMarkdownPath === undefined ? {} : { targetMarkdownPath: mapping.targetMarkdownPath }), disposition: "unsupported", blocking: false, message: "The preserved item has a unique compatible Markdown block mapping." };
}

function exactLedger(blockKey: string | undefined, storagePath: string, category: "opaqueIdentifier" | "presentation", attribute: string, value: string): LedgerItem {
  return { ...(blockKey === undefined ? {} : { blockKey }), sourceStoragePath: storagePath, category, attribute, sourceValue: value, disposition: "preserved-exact", blocking: false, message: "The source Storage is retained byte-for-byte because the visible Markdown is a no-op." };
}

function unsupportedLedger(blockKey: string | undefined, storagePath: string, attribute: string, value: string, targetMarkdownPath: string | undefined, reason: string): LedgerItem {
  return { ...(blockKey === undefined ? {} : { blockKey }), sourceStoragePath: storagePath, ...(targetMarkdownPath === undefined ? {} : { targetMarkdownPath }), category: "presentation", attribute, sourceValue: value, disposition: "unsupported", blocking: true, code: "PRESERVATION_ATTRIBUTE_UNSUPPORTED", message: reason };
}

function inspectSourceElementPresentation(element: Element): { readonly ok: true; readonly value: Readonly<Record<string, string>> } | { readonly ok: false; readonly reason: string } {
  const values: Record<string, string> = {};
  const dataFontSize = element.getAttribute("data-font-size");
  if (dataFontSize !== null && dataFontSize.length > 0) values["data-font-size"] = dataFontSize;
  const style = element.getAttribute("style");
  if (style !== null) {
    const parsed = parseConservativeStyle(style);
    if (parsed.ok === false) return parsed;
    for (const declaration of parsed.declarations) {
      if (!presentationNames.has(declaration.name)) return { ok: false, reason: `The source Storage has an unreviewed style declaration ${declaration.name}.` };
      values[declaration.name] = declaration.value;
    }
  }
  return { ok: true, value: values };
}

const presentationNames = new Set(["background-color", "color", "font-size", "margin-left", "text-align"]);

function unreviewedSourcePresentation(document: ReturnType<typeof parseStorageFragment>, sidecar: PreservationSidecar): readonly { readonly attribute: string; readonly blockKey?: string; readonly reason: string; readonly storagePath: string; readonly value?: string }[] {
  const root = document.documentElement;
  if (root === null) return [{ attribute: "style", reason: "The source Storage has no root for presentation inspection.", storagePath: "$" }];
  const annotations = new Map(sidecar.annotations.map((annotation) => [annotation.storagePath, annotation]));
  const issues: Array<{ readonly attribute: string; readonly blockKey?: string; readonly reason: string; readonly storagePath: string; readonly value?: string }> = [];
  const blockKeyAt = (storagePath: string): string | undefined => sidecar.blocks
    .filter((block) => storagePath === block.storagePath || storagePath.startsWith(`${block.storagePath}.children[`))
    .sort((left, right) => right.storagePath.length - left.storagePath.length)[0]?.blockKey;
  const visit = (node: Node, storagePath: string): void => {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      const annotation = annotations.get(storagePath);
      const blockKey = blockKeyAt(storagePath);
      const identity = blockKey === undefined ? {} : { blockKey };
      const dataFontSize = element.getAttribute("data-font-size");
      if (dataFontSize !== null && dataFontSize.length > 0 && annotation?.presentation?.["data-font-size"] !== dataFontSize) {
        issues.push({ ...identity, storagePath, attribute: "data-font-size", value: dataFontSize, reason: "The source data-font-size is not represented by the digest-bound sidecar." });
      }
      const style = element.getAttribute("style");
      if (style !== null) {
        const parsed = parseConservativeStyle(style);
        if (parsed.ok === false) {
          issues.push({ ...identity, storagePath, attribute: "style", value: style, reason: `The source style cannot be safely classified: ${parsed.reason}.` });
        } else if (!isSemanticStrikeStyle(element, parsed.declarations)) {
          for (const declaration of parsed.declarations) {
            if (!presentationNames.has(declaration.name) || annotation?.presentation?.[declaration.name] !== declaration.value) {
              issues.push({ ...identity, storagePath, attribute: declaration.name, value: declaration.value, reason: !presentationNames.has(declaration.name) ? `The source Storage has an unreviewed style declaration ${declaration.name}.` : `The source style declaration ${declaration.name} is not represented by the digest-bound sidecar.` });
            }
          }
        }
      }
    }
    for (let index = 0; index < node.childNodes.length; index += 1) {
      const child = node.childNodes.item(index);
      if (child !== null) visit(child, `${storagePath}.children[${index}]`);
    }
  };
  for (let index = 0; index < root.childNodes.length; index += 1) {
    const child = root.childNodes.item(index);
    if (child !== null) visit(child, `$.children[${index}]`);
  }
  return issues;
}

function isSemanticStrikeStyle(element: Element, declarations: readonly { readonly name: string; readonly value: string }[]): boolean {
  return element.nodeName.toLowerCase() === "span" && declarations.length === 1 && declarations[0]?.name === "text-decoration" && declarations[0]?.value === "line-through";
}

function applyBlockPresentation(storage: string, items: readonly PendingBlockPresentation[]): { readonly ok: true; readonly value: { readonly storage: string } } | { readonly ok: false; readonly reason: string } {
  try {
    const document = parseStorageFragment(storage);
    const root = document.documentElement;
    if (root === null) return { ok: false, reason: "The generated candidate Storage has no root." };
    const elements = topLevelElements(root);
    const byTarget = new Map<number, PendingBlockPresentation[]>();
    for (const item of items) byTarget.set(item.targetIndex, [...(byTarget.get(item.targetIndex) ?? []), item]);
    for (const [targetIndex, targetItems] of byTarget) {
      const element = elements[targetIndex];
      if (element === undefined || !targetItems.every((item) => element.nodeName.toLowerCase() === item.block.nodeName.toLowerCase())) return { ok: false, reason: "A mapped candidate block does not retain the reviewed top-level element kind." };
      if (new Set(targetItems.map((item) => item.attribute)).size !== targetItems.length) return { ok: false, reason: "Multiple source presentation items target the same candidate CSS property." };
      element.setAttribute("style", canonicalBlockStyle(targetItems.map((item) => item.typed)));
    }
    return { ok: true, value: { storage: serializeFragment(root) } };
  } catch {
    return { ok: false, reason: "The generated candidate Storage could not be parsed for presentation reconstruction." };
  }
}

function validateCandidateProjection(storage: string, items: readonly PendingBlockPresentation[], title: string): { readonly ok: true; readonly value: { readonly document: NormalizedMarkdownDocument; readonly visibleStorage: string } } | { readonly ok: false; readonly reason: string } {
  try {
    const document = parseStorageFragment(storage);
    const root = document.documentElement;
    if (root === null) return { ok: false, reason: "The candidate Storage has no root." };
    const elements = topLevelElements(root);
    const byTarget = new Map<number, PendingBlockPresentation[]>();
    for (const item of items) byTarget.set(item.targetIndex, [...(byTarget.get(item.targetIndex) ?? []), item]);
    for (const [targetIndex, targetItems] of byTarget) {
      const element = elements[targetIndex];
      if (element === undefined) return { ok: false, reason: "A candidate presentation target is missing." };
      const actual = element.getAttribute("style");
      const expected = canonicalBlockStyle(targetItems.map((item) => item.typed));
      if (actual !== expected) return { ok: false, reason: "A candidate presentation style differs from its canonical typed value." };
      element.removeAttribute("style");
    }
    const visibleStorage = serializeFragment(root);
    const parsed = parseStorageToNormalized(visibleStorage, title);
    if (parsed.ok === false) return { ok: false, reason: `The candidate Storage outside preserved attributes is not writable: ${parsed.problem.message}` };
    return { ok: true, value: { document: parsed.value, visibleStorage } };
  } catch {
    return { ok: false, reason: "The candidate Storage could not be validated after removing reviewed presentation attributes." };
  }
}

function parseStorageFragment(storage: string) {
  const parser = new DOMParser({ locator: false, onError(level, message) { if (level !== "warning") throw new Error(message); } });
  return parser.parseFromString(`<miku-root xmlns:ac="http://atlassian.com/content" xmlns:ri="http://atlassian.com/resource/identifier">${storage}</miku-root>`, "application/xml");
}

function sourceElementAt(document: ReturnType<typeof parseStorageFragment>, storagePath: string): Element | undefined {
  const root = document.documentElement;
  if (root === null || !storagePath.startsWith("$")) return undefined;
  let node: Node = root;
  const segments = [...storagePath.matchAll(/\.children\[([0-9]+)\]/gu)];
  if (`$${segments.map((item) => `.children[${item[1]}]`).join("")}` !== storagePath) return undefined;
  for (const segment of segments) {
    const index = Number(segment[1]);
    const child = node.childNodes.item(index);
    if (child === null) return undefined;
    node = child;
  }
  return node.nodeType === Node.ELEMENT_NODE ? node as Element : undefined;
}

function topLevelElements(root: Element): Element[] {
  const elements: Element[] = [];
  for (let index = 0; index < root.childNodes.length; index += 1) {
    const child = root.childNodes.item(index);
    if (child?.nodeType === Node.ELEMENT_NODE) elements.push(child as Element);
  }
  return elements;
}

function serializeFragment(root: Element): string {
  let output = "";
  for (let index = 0; index < root.childNodes.length; index += 1) {
    const child = root.childNodes.item(index);
    if (child !== null) output += serializer.serializeToString(child);
  }
  return output;
}

function matchesProfileElement(sourceNodeName: string, block: NormalizedBlock | undefined): boolean {
  if (block === undefined) return false;
  const source = sourceNodeName.toLowerCase();
  return source === "p" ? block.type === "paragraph" : /^h([1-6])$/u.test(source) && block.type === "heading" && source === `h${block.level}`;
}

function isSupportedBlockElement(value: string): boolean { return value.toLowerCase() === "p" || /^h[1-6]$/u.test(value.toLowerCase()); }
function preservationKind(block: NormalizedBlock | undefined): string | undefined {
  if (block === undefined) return undefined;
  if (block.type === "codeBlock") return "fencedCode";
  return block.type;
}
function markdownPathIndex(path: string | undefined): number | undefined {
  const matched = /^\$\.blocks\[([0-9]+)\]$/u.exec(path ?? "");
  return matched?.[1] === undefined ? undefined : Number(matched[1]);
}
function workingProfileMarkdown(title: string, body: string): string { return `# ${escapeHeading(title)}\n\n${body}`; }
function escapeHeading(value: string): string { return value.replace(/([\\`*_#{}\[\]<>])/gu, "\\$1").replace(/\n/gu, " "); }

function diagnosticsDocument(pageId: string, diagnostics: readonly Diagnostic[], blockerCount: number): Record<string, unknown> {
  return { schemaVersion: "miku-confluence.markdown-preserving-update-diagnostics/v1", profileVersion: preservationProfileVersion, pageId, eligible: blockerCount === 0, summary: { info: diagnostics.filter((item) => item.severity === "info").length, warning: diagnostics.filter((item) => item.severity === "warning").length, error: diagnostics.filter((item) => item.severity === "error").length, blockers: blockerCount }, items: diagnostics };
}

class PreservingUpdateWriter {
  private constructor(private readonly plan: SnapshotWriterPlan, private readonly stagingDirectory: string) {}
  static async create(plan: SnapshotWriterPlan): Promise<PreservingUpdateWriter> {
    const stagingDirectory = await mkdtemp(resolve(dirname(plan.finalDirectory), `.${basename(plan.finalDirectory)}.miku-confluence-staging-`));
    return new PreservingUpdateWriter(plan, stagingDirectory);
  }
  async writeArtifact(name: ArtifactName, value: string): Promise<Artifact> {
    const path = artifactPath(name);
    const target = resolve(this.stagingDirectory, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value, "utf8");
    return { path, sha256: sha256(value) };
  }
  async writePlan(value: unknown): Promise<void> { await writeFile(resolve(this.stagingDirectory, "update-plan.json"), `${stringifyJson(value)}\n`, "utf8"); }
  async finalize(): Promise<void> { if (await safeLstat(this.plan.finalDirectory) !== undefined) throw new Error("final output exists"); await rename(this.stagingDirectory, this.plan.finalDirectory); }
  async abort(): Promise<void> { await rm(this.stagingDirectory, { recursive: true, force: true }); }
}

function artifactPath(name: ArtifactName): string {
  const paths: Readonly<Record<ArtifactName, string>> = {
    baseStorage: "artifacts/base.storage.xml",
    workingMarkdown: "artifacts/working.md",
    candidateStorage: "artifacts/candidate.storage.xml",
    previewMarkdown: "artifacts/preview.md",
    blockMapping: "artifacts/block-mapping.json",
    preservationLedger: "artifacts/preservation-ledger.json",
    candidatePreservation: "artifacts/candidate-preservation.json",
    diagnostics: "artifacts/diagnostics.json",
  };
  return paths[name];
}

function sourceFailure(code: string, message: string, pageId: string, path?: string): { readonly ok: false; readonly diagnostic: Diagnostic } { return { ok: false, diagnostic: { severity: "error", code, message, operation: operationName, pageId, ...(path === undefined ? {} : { path }) } }; }
function invalidSnapshot(): { readonly ok: false; readonly diagnostic: Diagnostic } { return { ok: false, diagnostic: { severity: "error", code: "INVALID_SNAPSHOT", message: "The input directory is not a complete, safe miku-confluence export snapshot.", operation: operationName } }; }
async function safeLstat(path: string) { try { return await lstat(path); } catch { return undefined; } }
async function readRegularTextFile(path: string): Promise<string | undefined> { const stat = await safeLstat(path); if (stat === undefined || !stat.isFile() || stat.isSymbolicLink()) return undefined; try { return await readFile(path, "utf8"); } catch { return undefined; } }
async function readJsonFile(path: string): Promise<unknown | undefined> { const text = await readRegularTextFile(path); return text === undefined ? undefined : parseJson(text); }
function parseJson(value: string): unknown | undefined { try { return JSON.parse(value); } catch { return undefined; } }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function isDigest(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value); }
function storageValue(page: Record<string, unknown>): string | undefined { const body = page.body; return isRecord(body) && isRecord(body.storage) && typeof body.storage.value === "string" ? body.storage.value : undefined; }
