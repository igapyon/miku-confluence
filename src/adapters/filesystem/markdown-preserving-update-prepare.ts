import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { DOMParser, Node, XMLSerializer, type Element } from "@xmldom/xmldom";
import { stringifyJson } from "../../core/json.js";
import { canonicalBlockStyle, canonicalInlineStyle, parseBlockPresentation, parseConservativeStyle, parseInlinePresentation, type TypedBlockPresentation, type TypedInlinePresentation } from "../../core/markdown/block-presentation.js";
import {
  canonicalJson,
  compareNormalized,
  parseStorageToNormalized,
  parseWorkingMarkdown,
  renderStorage,
  sha256,
  type NormalizedBlock,
  type NormalizedMarkdownDocument,
} from "../../core/markdown/markdown-storage-profile.js";
import {
  mapPreservationBlocks,
  parseConfluenceExtensionBlock,
  parsePreservationBodyBlocks,
  parsePreservationDocument,
  preservationProfileVersion,
  validatePreservationSidecar,
  type PreservationBaselineBlock,
  type PreservationBlockMapping,
  type PreservationDocument,
  type PreservationInlineRange,
  type PreservationOpaqueExtension,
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
  readonly category: "opaqueExtension" | "opaqueIdentifier" | "presentation" | "unreviewedPresentation";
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

interface PendingInlinePresentation {
  readonly attribute: "background-color" | "color" | "data-font-size" | "font-size";
  readonly block: PreservationBaselineBlock;
  readonly blockKey: string;
  readonly directElement: boolean;
  readonly inlineRange: PreservationInlineRange;
  readonly ledgerIndex: number;
  readonly sourceStoragePath: string;
  readonly targetIndex: number;
  readonly typed: TypedInlinePresentation;
}

interface PendingOpaqueExtension {
  readonly extension: PreservationOpaqueExtension;
  readonly insertionIndex: number;
  readonly ledgerIndex: number;
  readonly workingIndex: number;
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
      for (const extension of source.value.sidecar.extensions) {
        ledger.push({ blockKey: extension.blockKey, sourceStoragePath: extension.storagePath, category: "opaqueExtension", attribute: extension.kind, sourceValue: extension.storageFragmentSha256, disposition: "preserved-exact", blocking: false, message: "The source Storage is retained byte-for-byte because the visible Markdown is a no-op." });
      }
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

    const baseDocument = parseStorageFragment(source.value.baseStorage);
    const opaqueProjection = projectOpaqueExtensions(source.value, mappingByKey, baseDocument, ledger, addDiagnostic);
    if (opaqueProjection.ok === false) {
      return await writePreservingOutcome({ source: source.value, writer, mapped, ledger, diagnostics, blockerCount, candidateEligible: false, action: "blocked", outputDirectory: input.outputDirectory });
    }
    const profileMarkdown = workingProfileMarkdown(source.value.title, opaqueProjection.value.profileBody);
    const workingProfile = parseWorkingMarkdown(profileMarkdown, source.value.title);
    if (workingProfile.ok === false) {
      addDiagnostic(workingProfile.problem.code, workingProfile.problem.message, workingProfile.problem.nodePath);
      return await writePreservingOutcome({ source: source.value, writer, mapped, ledger, diagnostics, blockerCount, candidateEligible: false, action: "blocked", outputDirectory: input.outputDirectory });
    }
    const alignment = verifyProfileAlignment(opaqueProjection.value.profileBlocks, workingProfile.value.blocks);
    if (alignment.ok === false) {
      addDiagnostic("PRESERVATION_PROFILE_AST_MISMATCH", alignment.reason);
      return await writePreservingOutcome({ source: source.value, writer, mapped, ledger, diagnostics, blockerCount, candidateEligible: false, action: "blocked", outputDirectory: input.outputDirectory });
    }

    const pending: PendingBlockPresentation[] = [];
    const pendingInline: PendingInlinePresentation[] = [];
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
        const workingIndex = markdownPathIndex(mapping.targetMarkdownPath);
        const targetIndex = workingIndex === undefined ? undefined : opaqueProjection.value.profileIndexByWorkingIndex.get(workingIndex);
        const sourceElement = sourceElementAt(baseDocument, annotation.storagePath);
        if (isInlinePresentationAttribute(attribute)) {
          const inlineRange = source.value.sidecar.inlineRanges.find((candidate) => candidate.blockKey === annotation.blockKey && candidate.storagePath === annotation.storagePath && candidate.attribute === attribute);
          const sourceStyle = sourceElement === undefined ? undefined : inspectSourceElementPresentation(sourceElement);
          const sourceBlockElement = sourceElementAt(baseDocument, block.storagePath);
          const inlineFailure = targetIndex === undefined || sourceElement === undefined || sourceBlockElement === undefined || inlineRange === undefined || !isSupportedBlockElement(block.nodeName) || !matchesProfileElement(block.nodeName, workingProfile.value.blocks[targetIndex]) || sourceStyle === undefined || sourceStyle.ok === false || sourceStyle.value[attribute] !== value || !isSupportedInlineSourceElement(sourceElement, block, annotation.storagePath) || !matchesSourceInlineBaseline(sourceElement, sourceBlockElement, inlineRange, attribute, value);
          if (inlineFailure) {
            const lost = inlineMappingLostLedger(annotation.blockKey, annotation.storagePath, attribute, value, mapping.targetMarkdownPath, sourceStyle !== undefined && sourceStyle.ok === false ? sourceStyle.reason : "The inline presentation lacks a supported source element, range baseline, or compatible mapped parent block.");
            ledger.push(lost);
            addDiagnostic(lost.code!, lost.message, mapping.targetMarkdownPath);
            continue;
          }
          if (inlineRange.sourceRange === undefined || inlineRange.sourceTextOccurrenceCount !== 1 || inlineRange.sourceText.length === 0) {
            const lost = inlineMappingLostLedger(annotation.blockKey, annotation.storagePath, attribute, value, mapping.targetMarkdownPath, "The source inline presentation does not have one exact normalized-text range.");
            ledger.push(lost);
            addDiagnostic(lost.code!, lost.message, mapping.targetMarkdownPath);
            continue;
          }
          const typed = parseInlinePresentation(attribute, value);
          if (typed.ok === false) {
            const unsupported = unsupportedLedger(annotation.blockKey, annotation.storagePath, attribute, value, mapping.targetMarkdownPath, typed.reason);
            ledger.push(unsupported);
            addDiagnostic(unsupported.code!, unsupported.message, mapping.targetMarkdownPath);
            continue;
          }
          const ledgerIndex = ledger.length;
          ledger.push({
            sourceStoragePath: annotation.storagePath,
            blockKey: annotation.blockKey!,
            targetMarkdownPath: mapping.targetMarkdownPath!,
            targetStoragePath: `$.children[${targetIndex}]`,
            category: "presentation",
            attribute,
            sourceValue: value,
            disposition: "unsupported",
            blocking: false,
            message: "The exact inline presentation range is pending candidate reconstruction.",
          });
          pendingInline.push({
            attribute: typed.value.name,
            block,
            blockKey: annotation.blockKey!,
            directElement: annotation.storagePath === block.storagePath,
            inlineRange,
            ledgerIndex,
            sourceStoragePath: annotation.storagePath,
            targetIndex,
            typed: typed.value,
          });
          continue;
        }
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

    const ordinaryCandidate = applyPreservedPresentation(renderStorage(workingProfile.value), pending, pendingInline);
    const candidate = ordinaryCandidate.ok === false ? ordinaryCandidate : applyOpaqueExtensions(ordinaryCandidate.value.storage, opaqueProjection.value.pendingExtensions);
    if (candidate.ok === false) {
      const candidateCode = pendingInline.length > 0 ? "PRESERVATION_INLINE_MAPPING_LOST" : "PRESERVATION_CANDIDATE_INVALID";
      addDiagnostic(candidateCode, candidate.reason);
      for (const item of pending) ledger[item.ledgerIndex] = unsupportedLedger(item.blockKey, item.sourceStoragePath, item.attribute, item.typed.value, `$.blocks[${item.targetIndex}]`, "The candidate Storage could not receive the reviewed block presentation.");
      for (const item of pendingInline) ledger[item.ledgerIndex] = inlineMappingLostLedger(item.blockKey, item.sourceStoragePath, item.attribute, item.typed.value, `$.blocks[${item.targetIndex}]`, "The candidate Storage could not receive the exact inline presentation range.");
      for (const item of opaqueProjection.value.pendingExtensions) ledger[item.ledgerIndex] = extensionChangedLedger(item.extension, "The candidate Storage could not reinsert the exact opaque extension fragment.");
      return await writePreservingOutcome({ source: source.value, writer, mapped, ledger, diagnostics, blockerCount: blockerCount + pending.length + pendingInline.length + opaqueProjection.value.pendingExtensions.length, candidateEligible: false, action: "blocked", outputDirectory: input.outputDirectory });
    }
    const projected = validateCandidateProjection(candidate.value.storage, pending, pendingInline, opaqueProjection.value.pendingExtensions, source.value.title);
    if (projected.ok === false) {
      addDiagnostic("PRESERVATION_CANDIDATE_INVALID", projected.reason);
      for (const item of pending) ledger[item.ledgerIndex] = unsupportedLedger(item.blockKey, item.sourceStoragePath, item.attribute, item.typed.value, `$.blocks[${item.targetIndex}]`, "The candidate Storage presentation does not satisfy the typed preservation contract.");
      for (const item of pendingInline) ledger[item.ledgerIndex] = inlineMappingLostLedger(item.blockKey, item.sourceStoragePath, item.attribute, item.typed.value, `$.blocks[${item.targetIndex}]`, "The candidate Storage does not satisfy the exact inline presentation contract.");
      for (const item of opaqueProjection.value.pendingExtensions) ledger[item.ledgerIndex] = extensionChangedLedger(item.extension, "The candidate Storage opaque extension fragment differs from the reviewed source fragment.");
      return await writePreservingOutcome({ source: source.value, writer, mapped, ledger, diagnostics, blockerCount: blockerCount + pending.length + pendingInline.length + opaqueProjection.value.pendingExtensions.length, candidateStorage: candidate.value.storage, candidateEligible: false, action: "blocked", outputDirectory: input.outputDirectory });
    }
    const roundTrip = compareNormalized(workingProfile.value, projected.value.document, sha256(profileMarkdown), sha256(projected.value.visibleStorage));
    if (!roundTrip.structurallyEquivalent) addDiagnostic("ROUND_TRIP_INVALID", "The candidate Storage does not project to structurally equivalent working Markdown.");
    for (const item of pending) {
      const candidateIndex = candidateIndexForProfileBlock(item.targetIndex, opaqueProjection.value.pendingExtensions);
      ledger[item.ledgerIndex] = {
        blockKey: item.blockKey,
        sourceStoragePath: item.sourceStoragePath,
        targetMarkdownPath: `$.blocks[${item.targetIndex}]`,
        targetStoragePath: `$.children[${candidateIndex}]`,
        category: "presentation",
        attribute: item.attribute,
        sourceValue: item.typed.value,
        disposition: "preserved-equivalent",
        blocking: false,
        message: "The typed block presentation appears in the local candidate with its canonical equivalent value.",
      };
    }
    for (const item of pendingInline) {
      const candidateIndex = candidateIndexForProfileBlock(item.targetIndex, opaqueProjection.value.pendingExtensions);
      ledger[item.ledgerIndex] = {
        blockKey: item.blockKey,
        sourceStoragePath: item.sourceStoragePath,
        targetMarkdownPath: `$.blocks[${item.targetIndex}]`,
        targetStoragePath: `$.children[${candidateIndex}]`,
        category: "presentation",
        attribute: item.attribute,
        sourceValue: item.typed.value,
        disposition: "preserved-equivalent",
        blocking: false,
        message: "The typed inline presentation appears at one exact normalized-text range in the local candidate.",
      };
    }
    for (const [ordinal, item] of orderedOpaqueExtensions(opaqueProjection.value.pendingExtensions).entries()) {
      const candidateIndex = item.insertionIndex + ordinal;
      ledger[item.ledgerIndex] = { blockKey: item.extension.blockKey, sourceStoragePath: item.extension.storagePath, targetMarkdownPath: `$.blocks[${item.workingIndex}]`, targetStoragePath: `$.children[${candidateIndex}]`, category: "opaqueExtension", attribute: item.extension.kind, sourceValue: item.extension.storageFragmentSha256, disposition: "preserved-exact", blocking: false, message: "The unchanged opaque extension fragment was reinserted byte-for-byte into the local candidate." };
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
      previewMarkdown: workingProfileMarkdown(source.value.title, source.value.working.body),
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

function projectOpaqueExtensions(
  source: PreservingSource,
  mappingByKey: ReadonlyMap<string, PreservationBlockMapping>,
  baseDocument: ReturnType<typeof parseStorageFragment>,
  ledger: LedgerItem[],
  addDiagnostic: (code: string, message: string, path?: string) => void,
): { readonly ok: true; readonly value: { readonly pendingExtensions: readonly PendingOpaqueExtension[]; readonly profileBlocks: readonly { readonly kind: string }[]; readonly profileBody: string; readonly profileIndexByWorkingIndex: ReadonlyMap<number, number> } } | { readonly ok: false } {
  const records = parsePreservationBodyBlocks(source.working.body);
  if (records.length !== source.working.blocks.length) {
    addDiagnostic("PRESERVATION_EXTENSION_CHANGED", "The working Markdown extension blocks could not be aligned with the preservation block map.");
    return { ok: false };
  }
  const extensionByTarget = new Map<number, { readonly extension: PreservationOpaqueExtension; readonly ledgerIndex: number }>();
  const seenExtensionKeys = new Set<string>();
  let valid = true;
  const reject = (extension: PreservationOpaqueExtension, message: string, path?: string): void => {
    ledger.push(extensionChangedLedger(extension, message));
    addDiagnostic("PRESERVATION_EXTENSION_CHANGED", message, path);
    valid = false;
  };
  for (const extension of source.sidecar.extensions) {
    const mapping = mappingByKey.get(extension.blockKey);
    const block = source.sidecar.blocks.find((candidate) => candidate.blockKey === extension.blockKey);
    const targetIndex = markdownPathIndex(mapping?.targetMarkdownPath);
    const sourceElement = sourceElementAt(baseDocument, extension.storagePath);
    if (block === undefined || block.storagePath !== extension.storagePath || sourceElement === undefined || serializeElement(sourceElement) !== extension.storageFragment || sha256(extension.storageFragment) !== extension.storageFragmentSha256 || opaqueKindForElement(sourceElement) !== extension.kind) {
      reject(extension, "The opaque extension sidecar fragment no longer matches the canonical source Storage.", mapping?.sourceMarkdownPath);
      continue;
    }
    if (mapping === undefined || (mapping.state !== "unchanged" && mapping.state !== "moved") || targetIndex === undefined || seenExtensionKeys.has(extension.blockKey)) {
      reject(extension, "The opaque extension was deleted, edited, duplicated, or has no unique mapped destination.", mapping?.sourceMarkdownPath);
      continue;
    }
    const parsed = parseConfluenceExtensionBlock(records[targetIndex]?.source ?? "");
    if (!parsed.extension || parsed.ok === false || parsed.value.blockKey !== extension.blockKey || parsed.value.kind !== extension.kind || parsed.value.label !== extension.label) {
      reject(extension, "The compact opaque extension block was changed or does not match its sidecar fragment.", mapping?.targetMarkdownPath);
      continue;
    }
    seenExtensionKeys.add(extension.blockKey);
    extensionByTarget.set(targetIndex, { extension, ledgerIndex: ledger.length });
    ledger.push({ blockKey: extension.blockKey, sourceStoragePath: extension.storagePath, ...(mapping.targetMarkdownPath === undefined ? {} : { targetMarkdownPath: mapping.targetMarkdownPath }), category: "opaqueExtension", attribute: extension.kind, sourceValue: extension.storageFragmentSha256, disposition: "unsupported", blocking: false, message: "The unchanged opaque extension is pending exact candidate reinsertion." });
  }
  for (let index = 0; index < records.length; index += 1) {
    const parsed = parseConfluenceExtensionBlock(records[index]?.source ?? "");
    if (parsed.extension && (parsed.ok === false || !extensionByTarget.has(index))) {
      const synthetic: PreservationOpaqueExtension = { blockKey: parsed.extension && parsed.ok ? parsed.value.blockKey : "b-unknown", kind: parsed.extension && parsed.ok ? parsed.value.kind : "storage-node", label: parsed.extension && parsed.ok ? parsed.value.label : "extension", storagePath: "$", storageFragment: "", storageFragmentSha256: "" };
      reject(synthetic, "The working Markdown contains an unknown, duplicate, or malformed compact opaque extension block.", `$.blocks[${index}]`);
    }
  }
  if (!valid) return { ok: false };
  const profileIndexByWorkingIndex = new Map<number, number>();
  const pendingExtensions: PendingOpaqueExtension[] = [];
  const profileRecords: Array<{ readonly kind: string; readonly source: string }> = [];
  for (let index = 0; index < records.length; index += 1) {
    const extension = extensionByTarget.get(index);
    if (extension !== undefined) {
      pendingExtensions.push({ extension: extension.extension, insertionIndex: profileRecords.length, ledgerIndex: extension.ledgerIndex, workingIndex: index });
      continue;
    }
    const record = records[index];
    if (record === undefined) continue;
    profileIndexByWorkingIndex.set(index, profileRecords.length);
    profileRecords.push({ kind: record.normalized.kind, source: record.source });
  }
  return { ok: true, value: { pendingExtensions, profileBlocks: profileRecords.map((record) => ({ kind: record.kind })), profileBody: profileRecords.map((record) => record.source).join("\n\n"), profileIndexByWorkingIndex } };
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

function inlineMappingLostLedger(blockKey: string | undefined, storagePath: string, attribute: string, value: string, targetMarkdownPath: string | undefined, reason: string): LedgerItem {
  return { ...(blockKey === undefined ? {} : { blockKey }), sourceStoragePath: storagePath, ...(targetMarkdownPath === undefined ? {} : { targetMarkdownPath }), category: "presentation", attribute, sourceValue: value, disposition: "mapping-lost", blocking: true, code: "PRESERVATION_INLINE_MAPPING_LOST", message: reason };
}

function extensionChangedLedger(extension: PreservationOpaqueExtension, reason: string): LedgerItem {
  return { blockKey: extension.blockKey, sourceStoragePath: extension.storagePath, category: "opaqueExtension", attribute: extension.kind, sourceValue: extension.storageFragmentSha256, disposition: "mapping-lost", blocking: true, code: "PRESERVATION_EXTENSION_CHANGED", message: reason };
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
function isInlinePresentationAttribute(value: string): value is PendingInlinePresentation["attribute"] { return value === "background-color" || value === "color" || value === "data-font-size" || value === "font-size"; }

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

function applyPreservedPresentation(storage: string, blockItems: readonly PendingBlockPresentation[], inlineItems: readonly PendingInlinePresentation[]): { readonly ok: true; readonly value: { readonly storage: string } } | { readonly ok: false; readonly reason: string } {
  const blocks = applyBlockPresentation(storage, blockItems);
  return blocks.ok === false ? blocks : applyInlinePresentation(blocks.value.storage, inlineItems);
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

function applyInlinePresentation(storage: string, items: readonly PendingInlinePresentation[]): { readonly ok: true; readonly value: { readonly storage: string } } | { readonly ok: false; readonly reason: string } {
  try {
    const document = parseStorageFragment(storage);
    const root = document.documentElement;
    if (root === null) return { ok: false, reason: "The generated candidate Storage has no root." };
    const elements = topLevelElements(root);
    const direct = new Map<number, PendingInlinePresentation[]>();
    const wrapped = new Map<string, PendingInlinePresentation[]>();
    for (const item of items) {
      if (item.directElement) direct.set(item.targetIndex, [...(direct.get(item.targetIndex) ?? []), item]);
      else {
        const key = `${item.targetIndex}\u0000${item.sourceStoragePath}`;
        wrapped.set(key, [...(wrapped.get(key) ?? []), item]);
      }
    }
    for (const [targetIndex, targetItems] of direct) {
      const element = elements[targetIndex];
      if (element === undefined || !targetItems.every((item) => element.nodeName.toLowerCase() === item.block.nodeName.toLowerCase())) return { ok: false, reason: "A mapped inline presentation does not retain its reviewed top-level element kind." };
      const range = exactCandidateRange(element, targetItems[0]?.inlineRange);
      if (range === undefined || range.start !== 0 || range.end !== range.text.length) return { ok: false, reason: "An element-scoped presentation no longer covers one exact unchanged text range." };
      if (!mergePresentationOnElement(element, targetItems.map((item) => item.typed))) return { ok: false, reason: "Multiple source presentation items conflict on one candidate element." };
    }
    const ranges: Array<{ readonly end: number; readonly items: readonly PendingInlinePresentation[]; readonly start: number; readonly targetIndex: number }> = [];
    for (const targetItems of wrapped.values()) {
      const targetIndex = targetItems[0]?.targetIndex;
      if (targetIndex === undefined) return { ok: false, reason: "A mapped inline presentation has no candidate parent." };
      const element = targetIndex === undefined ? undefined : elements[targetIndex];
      if (element === undefined || !targetItems.every((item) => !item.directElement && item.targetIndex === targetIndex && item.block.nodeName.toLowerCase() === element.nodeName.toLowerCase())) return { ok: false, reason: "A mapped inline presentation does not retain its reviewed parent element." };
      const range = exactCandidateRange(element, targetItems[0]?.inlineRange);
      if (range === undefined || !targetItems.every((item) => sameInlineRange(item.inlineRange, targetItems[0]!.inlineRange))) return { ok: false, reason: "An inline presentation range is no longer unique and exact in the candidate." };
      ranges.push({ targetIndex, start: range.start, end: range.end, items: targetItems });
    }
    ranges.sort((left, right) => left.targetIndex - right.targetIndex || right.start - left.start || right.end - left.end);
    for (let index = 1; index < ranges.length; index += 1) {
      const previous = ranges[index - 1];
      const current = ranges[index];
      if (previous !== undefined && current !== undefined && previous.targetIndex === current.targetIndex && current.end > previous.start) return { ok: false, reason: "Two independent inline presentation ranges overlap in the candidate." };
    }
    for (const range of ranges) {
      const element = elements[range.targetIndex];
      if (element === undefined || !wrapExactTextRange(element, range.start, range.end, range.items.map((item) => item.typed))) return { ok: false, reason: "An exact inline presentation range does not fit within one candidate text node." };
    }
    return { ok: true, value: { storage: serializeFragment(root) } };
  } catch {
    return { ok: false, reason: "The generated candidate Storage could not be parsed for inline presentation reconstruction." };
  }
}

function applyOpaqueExtensions(storage: string, items: readonly PendingOpaqueExtension[]): { readonly ok: true; readonly value: { readonly storage: string } } | { readonly ok: false; readonly reason: string } {
  try {
    const document = parseStorageFragment(storage);
    const root = document.documentElement;
    if (root === null) return { ok: false, reason: "The generated candidate Storage has no root for opaque extension insertion." };
    let inserted = 0;
    for (const item of orderedOpaqueExtensions(items)) {
      const fragment = singleFragmentElement(item.extension.storageFragment);
      if (fragment === undefined || sha256(item.extension.storageFragment) !== item.extension.storageFragmentSha256) return { ok: false, reason: "An opaque extension fragment is not one validated Storage element." };
      const candidateIndex = item.insertionIndex + inserted;
      const reference = topLevelElements(root)[candidateIndex];
      const copy = fragment.cloneNode(true);
      if (reference === undefined) root.appendChild(copy);
      else root.insertBefore(copy, reference);
      inserted += 1;
    }
    return { ok: true, value: { storage: serializeFragment(root) } };
  } catch {
    return { ok: false, reason: "The generated candidate Storage could not reinsert opaque extension fragments." };
  }
}

function validateCandidateProjection(storage: string, blockItems: readonly PendingBlockPresentation[], inlineItems: readonly PendingInlinePresentation[], opaqueItems: readonly PendingOpaqueExtension[], title: string): { readonly ok: true; readonly value: { readonly document: NormalizedMarkdownDocument; readonly visibleStorage: string } } | { readonly ok: false; readonly reason: string } {
  try {
    const document = parseStorageFragment(storage);
    const root = document.documentElement;
    if (root === null) return { ok: false, reason: "The candidate Storage has no root." };
    const elements = topLevelElements(root);
    const blockByTarget = new Map<number, PendingBlockPresentation[]>();
    const directByTarget = new Map<number, PendingInlinePresentation[]>();
    for (const item of blockItems) blockByTarget.set(item.targetIndex, [...(blockByTarget.get(item.targetIndex) ?? []), item]);
    for (const item of inlineItems.filter((candidate) => candidate.directElement)) directByTarget.set(item.targetIndex, [...(directByTarget.get(item.targetIndex) ?? []), item]);
    const targetIndexes = new Set([...blockByTarget.keys(), ...directByTarget.keys()]);
    for (const targetIndex of targetIndexes) {
      const element = elements[targetIndex];
      if (element === undefined) return { ok: false, reason: "A candidate presentation target is missing." };
      const targetItems = blockByTarget.get(targetIndex) ?? [];
      const directItems = directByTarget.get(targetIndex) ?? [];
      const actual = element.getAttribute("style");
      const expected = canonicalMergedStyle(targetItems.map((item) => item.typed), directItems.map((item) => item.typed));
      if ((expected.length === 0 ? null : expected) !== actual) return { ok: false, reason: "A candidate presentation style differs from its canonical typed value." };
      if (expected.length > 0) element.removeAttribute("style");
      const dataFont = directItems.find((item) => item.typed.name === "data-font-size")?.typed.value;
      if ((dataFont ?? null) !== element.getAttribute("data-font-size")) return { ok: false, reason: "A candidate data-font-size differs from its canonical typed value." };
      if (dataFont !== undefined) element.removeAttribute("data-font-size");
    }
    for (const items of groupWrappedInlineItems(inlineItems)) {
      const target = elements[items[0]!.targetIndex];
      if (target === undefined || !unwrapExactInlineSpan(target, items)) return { ok: false, reason: "A candidate inline presentation range differs from its canonical typed value." };
    }
    const opaqueElements: Array<{ readonly element: Element; readonly item: PendingOpaqueExtension }> = [];
    let inserted = 0;
    for (const item of orderedOpaqueExtensions(opaqueItems)) {
      const candidateIndex = item.insertionIndex + inserted;
      const element = topLevelElements(root)[candidateIndex];
      if (element === undefined || serializeElement(element) !== item.extension.storageFragment || sha256(item.extension.storageFragment) !== item.extension.storageFragmentSha256) return { ok: false, reason: "A candidate opaque extension fragment differs from the reviewed source fragment." };
      opaqueElements.push({ element, item });
      inserted += 1;
    }
    for (const opaque of opaqueElements.reverse()) {
      if (opaque.element.parentNode === null) return { ok: false, reason: "A candidate opaque extension fragment is detached from its expected parent." };
      opaque.element.parentNode.removeChild(opaque.element);
    }
    const visibleStorage = serializeFragment(root);
    const parsed = parseStorageToNormalized(visibleStorage, title);
    if (parsed.ok === false) return { ok: false, reason: `The candidate Storage outside preserved attributes is not writable: ${parsed.problem.message}` };
    return { ok: true, value: { document: parsed.value, visibleStorage } };
  } catch {
    return { ok: false, reason: "The candidate Storage could not be validated after removing reviewed presentation attributes." };
  }
}

function exactCandidateRange(element: Element, baseline: PreservationInlineRange | undefined): { readonly end: number; readonly start: number; readonly text: string } | undefined {
  if (baseline === undefined || baseline.sourceRange === undefined || baseline.sourceTextOccurrenceCount !== 1 || baseline.sourceText.length === 0) return undefined;
  const text = element.textContent ?? "";
  if (normalizeInlineText(text) !== text) return undefined;
  const occurrences = countOccurrences(text, baseline.sourceText);
  if (occurrences !== 1) return undefined;
  const start = text.indexOf(baseline.sourceText);
  return start < 0 ? undefined : { start, end: start + baseline.sourceText.length, text };
}

function sameInlineRange(left: PreservationInlineRange, right: PreservationInlineRange): boolean {
  return left.itemKey === right.itemKey || (left.storagePath === right.storagePath && left.sourceTextSha256 === right.sourceTextSha256 && left.sourceRange?.start === right.sourceRange?.start && left.sourceRange?.end === right.sourceRange?.end);
}

function mergePresentationOnElement(element: Element, items: readonly TypedInlinePresentation[]): boolean {
  if (new Set(items.map((item) => item.name)).size !== items.length) return false;
  const existingStyle = element.getAttribute("style");
  const parsed = existingStyle === null ? { ok: true as const, declarations: [] } : parseConservativeStyle(existingStyle);
  if (parsed.ok === false) return false;
  const declarations = new Map(parsed.declarations.map((item) => [item.name, item.value]));
  for (const item of items) {
    if (item.name === "data-font-size") continue;
    if (declarations.has(item.name)) return false;
    declarations.set(item.name, item.value);
  }
  const dataFont = items.find((item) => item.name === "data-font-size")?.value;
  if (dataFont !== undefined && element.getAttribute("data-font-size") !== null) return false;
  const style = [...declarations.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([name, value]) => `${name}: ${value};`).join(" ");
  if (style.length > 0) element.setAttribute("style", style);
  if (dataFont !== undefined) element.setAttribute("data-font-size", dataFont);
  return true;
}

function wrapExactTextRange(element: Element, start: number, end: number, items: readonly TypedInlinePresentation[]): boolean {
  if (new Set(items.map((item) => item.name)).size !== items.length || start < 0 || end <= start) return false;
  let offset = 0;
  for (const textNode of textNodes(element)) {
    const value = textNode.nodeValue ?? "";
    const nodeStart = offset;
    const nodeEnd = offset + value.length;
    if (start >= nodeStart && end <= nodeEnd) {
      const parent = textNode.parentNode;
      const owner = textNode.ownerDocument;
      if (parent === null || owner === null) return false;
      const localStart = start - nodeStart;
      const localEnd = end - nodeStart;
      const before = value.slice(0, localStart);
      const selected = value.slice(localStart, localEnd);
      const after = value.slice(localEnd);
      if (selected.length === 0) return false;
      const span = owner.createElement("span");
      const style = canonicalInlineStyle(items);
      const dataFont = items.find((item) => item.name === "data-font-size")?.value;
      if (style.length > 0) span.setAttribute("style", style);
      if (dataFont !== undefined) span.setAttribute("data-font-size", dataFont);
      span.appendChild(owner.createTextNode(selected));
      if (before.length > 0) parent.insertBefore(owner.createTextNode(before), textNode);
      parent.insertBefore(span, textNode);
      if (after.length > 0) parent.insertBefore(owner.createTextNode(after), textNode);
      parent.removeChild(textNode);
      return true;
    }
    offset = nodeEnd;
  }
  return false;
}

function groupWrappedInlineItems(items: readonly PendingInlinePresentation[]): readonly (readonly PendingInlinePresentation[])[] {
  const grouped = new Map<string, PendingInlinePresentation[]>();
  for (const item of items) {
    if (item.directElement) continue;
    const key = `${item.targetIndex}\u0000${item.sourceStoragePath}`;
    grouped.set(key, [...(grouped.get(key) ?? []), item]);
  }
  return [...grouped.values()];
}

function unwrapExactInlineSpan(target: Element, items: readonly PendingInlinePresentation[]): boolean {
  const expectedStyle = canonicalInlineStyle(items.map((item) => item.typed));
  const expectedDataFont = items.find((item) => item.typed.name === "data-font-size")?.typed.value;
  const expectedText = items[0]?.inlineRange.sourceText;
  const matches = descendantElements(target).filter((element) => element.nodeName.toLowerCase() === "span"
    && element.getAttribute("style") === (expectedStyle.length === 0 ? null : expectedStyle)
    && element.getAttribute("data-font-size") === (expectedDataFont ?? null)
    && element.textContent === expectedText);
  const span = matches[0];
  if (span === undefined || matches.length !== 1 || span.parentNode === null) return false;
  const parent = span.parentNode;
  while (span.firstChild !== null) parent.insertBefore(span.firstChild, span);
  parent.removeChild(span);
  return true;
}

function canonicalMergedStyle(blockItems: readonly TypedBlockPresentation[], inlineItems: readonly TypedInlinePresentation[]): string {
  const declarations = [
    ...blockItems.map((item) => ({ name: item.name, value: item.value })),
    ...inlineItems.filter((item) => item.name !== "data-font-size").map((item) => ({ name: item.name, value: item.value })),
  ];
  if (new Set(declarations.map((item) => item.name)).size !== declarations.length) return "";
  return declarations.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0).map((item) => `${item.name}: ${item.value};`).join(" ");
}

function textNodes(root: Node): Node[] {
  const result: Node[] = [];
  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
      result.push(node);
      return;
    }
    for (let index = 0; index < node.childNodes.length; index += 1) {
      const child = node.childNodes.item(index);
      if (child !== null) visit(child);
    }
  };
  visit(root);
  return result;
}

function descendantElements(root: Element): Element[] {
  const result: Element[] = [];
  const visit = (node: Node): void => {
    for (let index = 0; index < node.childNodes.length; index += 1) {
      const child = node.childNodes.item(index);
      if (child === null) continue;
      if (child.nodeType === Node.ELEMENT_NODE) result.push(child as Element);
      visit(child);
    }
  };
  visit(root);
  return result;
}

function normalizeInlineText(value: string): string { return value.replace(/\r\n?/gu, "\n").replace(/[\t\n ]+/gu, " ").trim(); }
function countOccurrences(value: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let offset = 0;
  while (offset <= value.length - needle.length) {
    const index = value.indexOf(needle, offset);
    if (index < 0) break;
    count += 1;
    offset = index + needle.length;
  }
  return count;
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

function orderedOpaqueExtensions(items: readonly PendingOpaqueExtension[]): readonly PendingOpaqueExtension[] {
  return [...items].sort((left, right) => left.insertionIndex - right.insertionIndex || left.workingIndex - right.workingIndex);
}

function candidateIndexForProfileBlock(profileIndex: number, extensions: readonly PendingOpaqueExtension[]): number {
  return profileIndex + extensions.filter((item) => item.insertionIndex <= profileIndex).length;
}

function singleFragmentElement(storage: string): Element | undefined {
  const root = parseStorageFragment(storage).documentElement;
  if (root === null) return undefined;
  const elements = topLevelElements(root);
  if (elements.length !== 1) return undefined;
  for (let index = 0; index < root.childNodes.length; index += 1) {
    const node = root.childNodes.item(index);
    if (node !== null && node.nodeType !== Node.ELEMENT_NODE && (node.nodeValue ?? "").trim().length > 0) return undefined;
  }
  return elements[0];
}

function serializeElement(element: Element): string { return serializer.serializeToString(element); }
function opaqueKindForElement(element: Element): PreservationOpaqueExtension["kind"] {
  const tag = element.nodeName.toLowerCase();
  return tag === "table" ? "complex-table" : tag === "ac:structured-macro" ? "structured-macro" : "storage-node";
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
function isSupportedInlineSourceElement(element: Element, block: PreservationBaselineBlock, storagePath: string): boolean {
  if (storagePath === block.storagePath) return element.nodeName.toLowerCase() === block.nodeName.toLowerCase() && isSupportedBlockElement(block.nodeName);
  if (element.nodeName.toLowerCase() !== "span") return false;
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes.item(index);
    if (child !== null && child.nodeType !== Node.TEXT_NODE && child.nodeType !== Node.CDATA_SECTION_NODE) return false;
  }
  return (element.textContent ?? "").trim().length > 0;
}
function matchesSourceInlineBaseline(element: Element, blockElement: Element, baseline: PreservationInlineRange, attribute: string, value: string): boolean {
  const sourceText = normalizeInlineText(element.textContent ?? "");
  const blockText = normalizeInlineText(blockElement.textContent ?? "");
  const occurrenceCount = countOccurrences(blockText, sourceText);
  const expectedItemKey = `i-${sha256(canonicalJson({ attribute, blockKey: baseline.blockKey, sourceTextSha256: sha256(sourceText), storagePath: baseline.storagePath, value }))}`;
  if (baseline.itemKey !== expectedItemKey || sourceText !== baseline.sourceText || sha256(sourceText) !== baseline.sourceTextSha256 || occurrenceCount !== baseline.sourceTextOccurrenceCount) return false;
  if (occurrenceCount !== 1 || baseline.sourceRange === undefined) return false;
  const start = blockText.indexOf(sourceText);
  return start >= 0 && baseline.sourceRange.start === start && baseline.sourceRange.end === start + sourceText.length;
}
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
