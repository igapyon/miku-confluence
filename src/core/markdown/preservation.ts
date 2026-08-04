import { DOMParser, Node, type Element } from "@xmldom/xmldom";
import { canonicalJson, sha256 } from "./markdown-storage-profile.js";

export const preservationProfileVersion = "miku-confluence.markdown-preservation/v1" as const;
export const pageAttributesSchemaVersion = "miku-confluence.markdown-page-attributes/v4" as const;

export type PreservationBlockKind = "blockQuote" | "fencedCode" | "heading" | "list" | "paragraph" | "table" | "thematicBreak";
export type PreservationMappingState = "ambiguous" | "deleted" | "edited" | "incompatible" | "moved" | "unchanged";

export interface PreservationRenderedBlock {
  readonly markdown: string;
  readonly nodeName: string;
  readonly storagePath: string;
  readonly storageSubtree: string;
}

export interface PreservationNormalizedBlock {
  readonly kind: PreservationBlockKind;
  readonly value: string;
}

export interface PreservationBaselineBlock {
  readonly blockKey: string;
  readonly nodeName: string;
  readonly storagePath: string;
  readonly storageSubtreeSha256: string;
  readonly baseline: {
    readonly kind: PreservationBlockKind;
    readonly markdownPath: string;
    readonly normalized: PreservationNormalizedBlock;
    readonly normalizedSha256: string;
    readonly parentKey: null;
    readonly previousKey?: string;
    readonly nextKey?: string;
    readonly occurrence: number;
  };
}

export interface PreservationAnnotation {
  readonly blockKey?: string;
  readonly nodeName: string;
  readonly opaqueIdentifiers?: Readonly<Record<string, string>>;
  readonly presentation?: Readonly<Record<string, string>>;
  readonly storagePath: string;
}

/** A source inline presentation item bound to one top-level Markdown block. */
export interface PreservationInlineRange {
  readonly itemKey: string;
  readonly attribute: "background-color" | "color" | "data-font-size" | "font-size";
  readonly blockKey: string;
  readonly normalizedInlinePath: string;
  readonly sourceRange?: {
    readonly end: number;
    readonly start: number;
  };
  readonly sourceText: string;
  readonly sourceTextSha256: string;
  readonly sourceTextOccurrenceCount: number;
  readonly storagePath: string;
}

/** A raw, read-only Storage fragment selected only by its generated extension block. */
export interface PreservationOpaqueExtension {
  readonly blockKey: string;
  readonly kind: "complex-table" | "storage-node" | "structured-macro";
  readonly label: string;
  readonly storageFragment: string;
  readonly storageFragmentSha256: string;
  readonly storagePath: string;
}

export interface PreservationSidecar {
  readonly schemaVersion: typeof pageAttributesSchemaVersion;
  readonly pageId: string;
  readonly source: {
    readonly storageSha256: string;
    readonly version?: number;
    readonly markdownBodySha256: string;
    readonly mappingProfile: "miku-confluence.markdown-block-map/v1";
  };
  readonly blocks: readonly PreservationBaselineBlock[];
  readonly extensions: readonly PreservationOpaqueExtension[];
  readonly inlineRanges: readonly PreservationInlineRange[];
  readonly annotations: readonly PreservationAnnotation[];
}

export interface PreservationFrontMatter {
  readonly attributesPath: string;
  readonly attributesSha256: string;
  readonly pageId: string;
  readonly spaceId?: string;
  readonly storageSha256: string;
  readonly version?: number;
}

export interface PreservationDocument {
  readonly body: string;
  readonly blocks: readonly PreservationNormalizedBlock[];
  readonly frontMatter: PreservationFrontMatter;
}

export interface PreservationBlockMapping {
  readonly blockKey: string;
  readonly sourceMarkdownPath: string;
  readonly sourceStoragePath: string;
  readonly state: PreservationMappingState;
  readonly targetMarkdownPath?: string;
  readonly rule?: "body-identical" | "unique-normalized-subtree" | "unique-anchored-edit";
}

export interface PreservationMappingResult {
  readonly mappings: readonly PreservationBlockMapping[];
  readonly newWorkingMarkdownPaths: readonly string[];
}

export function buildPreservationBaseline(pageId: string, renderedBlocks: readonly PreservationRenderedBlock[]): readonly PreservationBaselineBlock[] {
  const pending: Array<{
    readonly normalized: PreservationNormalizedBlock;
    readonly nodeName: string;
    readonly storagePath: string;
    readonly storageSubtreeSha256: string;
  }> = [];
  for (const rendered of renderedBlocks) {
    for (const normalized of parsePreservationBody(rendered.markdown)) {
      pending.push({
        normalized,
        nodeName: rendered.nodeName,
        storagePath: rendered.storagePath,
        storageSubtreeSha256: sha256(rendered.storageSubtree),
      });
    }
  }
  const occurrences = new Map<string, number>();
  const keys = pending.map((block, index) => {
    const markdownPath = `$.blocks[${index}]`;
    const occurrenceKey = `${block.storagePath}\u0000${block.nodeName}`;
    const occurrence = (occurrences.get(occurrenceKey) ?? 0) + 1;
    occurrences.set(occurrenceKey, occurrence);
    return {
      key: `b-${sha256(canonicalJson({ markdownPath, nodeName: block.nodeName, pageId, storagePath: block.storagePath, storageSubtreeSha256: block.storageSubtreeSha256 }))}`,
      markdownPath,
      occurrence,
    };
  });
  return pending.map((block, index) => {
    const key = keys[index];
    if (key === undefined) throw new Error("Missing preservation block key.");
    const normalizedSha256 = sha256(canonicalJson(block.normalized));
    const previousKey = index === 0 ? undefined : keys[index - 1]?.key;
    const nextKey = index + 1 >= keys.length ? undefined : keys[index + 1]?.key;
    return {
      blockKey: key.key,
      nodeName: block.nodeName,
      storagePath: block.storagePath,
      storageSubtreeSha256: block.storageSubtreeSha256,
      baseline: {
        kind: block.normalized.kind,
        markdownPath: key.markdownPath,
        normalized: block.normalized,
        normalizedSha256,
        parentKey: null,
        ...(previousKey === undefined ? {} : { previousKey }),
        ...(nextKey === undefined ? {} : { nextKey }),
        occurrence: key.occurrence,
      },
    };
  });
}

export function linkAnnotationsToBlocks(
  annotations: readonly Omit<PreservationAnnotation, "blockKey">[],
  blocks: readonly PreservationBaselineBlock[],
): readonly PreservationAnnotation[] {
  return annotations.map((annotation) => {
    const matching = blocks
      .filter((block) => annotation.storagePath === block.storagePath || annotation.storagePath.startsWith(`${block.storagePath}.children[`))
      .sort((left, right) => right.storagePath.length - left.storagePath.length);
    const block = matching[0];
    return block === undefined ? annotation : { ...annotation, blockKey: block.blockKey };
  });
}

/**
 * Build a compact inline baseline for the small typed presentation subset.
 * The range records visible, normalized text and never acts as a selector by
 * itself: later preparation also requires a unique mapped parent block and a
 * unique exact range in the generated candidate.
 */
export function buildPreservationInlineRanges(
  storage: string,
  annotations: readonly PreservationAnnotation[],
  blocks: readonly PreservationBaselineBlock[],
): readonly PreservationInlineRange[] {
  const document = parseStorageFragment(storage);
  const result: PreservationInlineRange[] = [];
  for (const annotation of annotations) {
    if (annotation.blockKey === undefined || annotation.presentation === undefined) continue;
    const block = blocks.find((item) => item.blockKey === annotation.blockKey);
    const element = sourceElementAt(document, annotation.storagePath);
    const blockElement = block === undefined ? undefined : sourceElementAt(document, block.storagePath);
    if (block === undefined || element === undefined || blockElement === undefined) continue;
    const sourceText = normalizeInlineText(element.textContent ?? "");
    const blockText = normalizeInlineText(blockElement.textContent ?? "");
    const occurrenceCount = sourceText.length === 0 ? 0 : countOccurrences(blockText, sourceText);
    const start = occurrenceCount === 1 ? blockText.indexOf(sourceText) : -1;
    for (const [attribute, value] of Object.entries(annotation.presentation)) {
      if (!isInlinePresentationAttribute(attribute)) continue;
      const sourceTextSha256 = sha256(sourceText);
      const itemKey = `i-${sha256(canonicalJson({ attribute, blockKey: annotation.blockKey, sourceTextSha256, storagePath: annotation.storagePath, value }))}`;
      result.push({
        itemKey,
        attribute,
        blockKey: annotation.blockKey,
        normalizedInlinePath: normalizedInlinePath(block, annotation.storagePath),
        ...(start < 0 ? {} : { sourceRange: { start, end: start + sourceText.length } }),
        sourceText,
        sourceTextSha256,
        sourceTextOccurrenceCount: occurrenceCount,
        storagePath: annotation.storagePath,
      });
    }
  }
  return result.sort((left, right) => left.itemKey < right.itemKey ? -1 : left.itemKey > right.itemKey ? 1 : 0);
}

export function parsePreservationDocument(markdown: string, expectedTitle: string): { readonly ok: true; readonly value: PreservationDocument } | { readonly ok: false; readonly reason: string } {
  const normalized = markdown.replace(/\r\n?/gu, "\n").replace(/^\uFEFF/u, "");
  if (!normalized.startsWith("---\n")) return { ok: false, reason: "The working Markdown must begin with generated mikuConfluence front matter." };
  const closing = normalized.indexOf("\n---\n", 4);
  if (closing < 0) return { ok: false, reason: "The generated front matter must have one closing delimiter." };
  const frontMatter = parseFrontMatter(normalized.slice(4, closing));
  if (frontMatter.ok === false) return frontMatter;
  const afterFrontMatter = normalized.slice(closing + "\n---\n".length);
  const heading = /^\n*# (.*)\n(?:\n|$)/u.exec(afterFrontMatter);
  if (heading?.[1] === undefined) return { ok: false, reason: "The front matter must be followed by the unchanged level-one page title." };
  const title = unescapeHeading(heading[1]);
  if (title !== expectedTitle) return { ok: false, reason: "The document title differs from the snapshot page title." };
  const body = afterFrontMatter.slice(heading[0].length);
  return { ok: true, value: { frontMatter: frontMatter.value, body, blocks: parsePreservationBody(body) } };
}

export interface PreservationBodyBlock {
  readonly normalized: PreservationNormalizedBlock;
  readonly source: string;
}

export interface PreservationExtensionBlock {
  readonly blockKey: string;
  readonly kind: PreservationOpaqueExtension["kind"];
  readonly label: string;
}

/** Parse only the fixed, generated compact opaque extension grammar. */
export function parseConfluenceExtensionBlock(source: string): { readonly extension: false } | { readonly extension: true; readonly ok: true; readonly value: PreservationExtensionBlock } | { readonly extension: true; readonly ok: false } {
  const lines = source.replace(/\r\n?/gu, "\n").split("\n");
  if ((lines[0] ?? "") !== "```confluence-extension") return { extension: false };
  if (lines.length !== 5 || lines[4] !== "```") return { extension: true, ok: false };
  const blockKey = /^blockKey: "(b-[a-f0-9]{64})"$/u.exec(lines[1] ?? "")?.[1];
  const kind = /^kind: "(complex-table|storage-node|structured-macro)"$/u.exec(lines[2] ?? "")?.[1];
  const labelMatch = /^label: ("(?:[^"\\]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*")$/u.exec(lines[3] ?? "");
  if (blockKey === undefined || !isOpaqueExtensionKind(kind) || labelMatch?.[1] === undefined) return { extension: true, ok: false };
  try {
    const label: unknown = JSON.parse(labelMatch[1]);
    return typeof label === "string" && label.length > 0 && !/[\r\n]/u.test(label)
      ? { extension: true, ok: true, value: { blockKey, kind, label } }
      : { extension: true, ok: false };
  } catch {
    return { extension: true, ok: false };
  }
}

export function parsePreservationBody(markdown: string): readonly PreservationNormalizedBlock[] {
  return parsePreservationBodyBlocks(markdown).map((block) => block.normalized);
}

/** Preserve each original Markdown block so opaque extension grammar can be checked exactly. */
export function parsePreservationBodyBlocks(markdown: string): readonly PreservationBodyBlock[] {
  const lines = markdown.replace(/\r\n?/gu, "\n").replace(/^\uFEFF/u, "").split("\n");
  const blocks: PreservationBodyBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    while (index < lines.length && (lines[index] ?? "").trim().length === 0) index += 1;
    if (index >= lines.length) break;
    const line = lines[index] ?? "";
    const fence = /^\s*(`{3,}|~{3,})(.*)$/u.exec(line);
    if (fence?.[1] !== undefined) {
      const marker = fence[1];
      const character = marker[0] ?? "`";
      const chunk = [line];
      index += 1;
      while (index < lines.length) {
        const current = lines[index] ?? "";
        chunk.push(current);
        index += 1;
        if (new RegExp(`^\\s*${escapeRegExp(character)}{${marker.length},}\\s*$`, "u").test(current)) break;
      }
      const source = chunk.join("\n");
      blocks.push({ source, normalized: normalizedBlock("fencedCode", source) });
      continue;
    }
    if (/^(#{1,6})[ \t]+/u.test(line)) {
      blocks.push({ source: line, normalized: normalizedBlock("heading", line) });
      index += 1;
      continue;
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/u.test(line)) {
      blocks.push({ source: line, normalized: normalizedBlock("thematicBreak", line) });
      index += 1;
      continue;
    }
    if (/^> ?/u.test(line)) {
      const chunk: string[] = [];
      while (index < lines.length && /^> ?/u.test(lines[index] ?? "")) {
        chunk.push(lines[index] ?? "");
        index += 1;
      }
      const source = chunk.join("\n");
      blocks.push({ source, normalized: normalizedBlock("blockQuote", source) });
      continue;
    }
    if (/^\s*(?:[-+*]|[0-9]+\.)[ \t]+/u.test(line)) {
      const chunk: string[] = [];
      while (index < lines.length) {
        const current = lines[index] ?? "";
        if (current.trim().length === 0) break;
        if (!/^\s*(?:[-+*]|[0-9]+\.)[ \t]+/u.test(current) && !/^\s{2,}/u.test(current)) break;
        chunk.push(current);
        index += 1;
      }
      const source = chunk.join("\n");
      blocks.push({ source, normalized: normalizedBlock("list", source) });
      continue;
    }
    if (looksLikeTable(lines, index)) {
      const chunk: string[] = [];
      while (index < lines.length && (lines[index] ?? "").trim().length > 0 && /\|/u.test(lines[index] ?? "")) {
        chunk.push(lines[index] ?? "");
        index += 1;
      }
      const source = chunk.join("\n");
      blocks.push({ source, normalized: normalizedBlock("table", source) });
      continue;
    }
    const chunk: string[] = [];
    while (index < lines.length && (lines[index] ?? "").trim().length > 0) {
      if (chunk.length > 0 && startsPreservationBlock(lines, index)) break;
      chunk.push(lines[index] ?? "");
      index += 1;
    }
    const source = chunk.join("\n");
    blocks.push({ source, normalized: normalizedBlock("paragraph", source) });
  }
  return blocks;
}

export function mapPreservationBlocks(
  baseline: readonly PreservationBaselineBlock[],
  working: readonly PreservationNormalizedBlock[],
): PreservationMappingResult {
  if (baseline.length === working.length && baseline.every((source, index) => source.baseline.normalizedSha256 === sha256(canonicalJson(working[index])))) {
    return {
      mappings: baseline.map((source, index) => ({
        blockKey: source.blockKey,
        sourceMarkdownPath: source.baseline.markdownPath,
        sourceStoragePath: source.storagePath,
        state: "unchanged",
        targetMarkdownPath: markdownPath(index),
        rule: "body-identical",
      })),
      newWorkingMarkdownPaths: [],
    };
  }
  const mappings: Array<PreservationBlockMapping | undefined> = new Array(baseline.length);
  const usedTargets = new Set<number>();
  const sourceGroups = groupIndexes(baseline.map((block) => block.baseline.normalizedSha256));
  const targetGroups = groupIndexes(working.map((block) => sha256(canonicalJson(block))));

  for (const [digest, sourceIndexes] of sourceGroups) {
    const targetIndexes = targetGroups.get(digest) ?? [];
    if (sourceIndexes.length === 1 && targetIndexes.length === 1) {
      const sourceIndex = sourceIndexes[0];
      const targetIndex = targetIndexes[0];
      if (sourceIndex === undefined || targetIndex === undefined) continue;
      const block = baseline[sourceIndex];
      if (block === undefined) continue;
      mappings[sourceIndex] = {
        blockKey: block.blockKey,
        sourceMarkdownPath: block.baseline.markdownPath,
        sourceStoragePath: block.storagePath,
        state: sourceIndex === targetIndex ? "unchanged" : "moved",
        targetMarkdownPath: markdownPath(targetIndex),
        rule: "unique-normalized-subtree",
      };
      usedTargets.add(targetIndex);
      continue;
    }
    if (sourceIndexes.length > 1 || targetIndexes.length > 1) {
      for (const sourceIndex of sourceIndexes) {
        const block = baseline[sourceIndex];
        if (block === undefined) continue;
        mappings[sourceIndex] = {
          blockKey: block.blockKey,
          sourceMarkdownPath: block.baseline.markdownPath,
          sourceStoragePath: block.storagePath,
          state: "ambiguous",
        };
      }
    }
  }

  for (let sourceIndex = 0; sourceIndex < baseline.length; sourceIndex += 1) {
    if (mappings[sourceIndex] !== undefined) continue;
    const source = baseline[sourceIndex];
    if (source === undefined) continue;
    const previousTarget = sourceIndex === 0 ? -1 : targetIndexFor(mappings[sourceIndex - 1]);
    const nextTarget = sourceIndex + 1 >= baseline.length ? working.length : targetIndexFor(mappings[sourceIndex + 1]);
    if (previousTarget === undefined || nextTarget === undefined || nextTarget <= previousTarget) continue;
    const candidates: number[] = [];
    for (let targetIndex = previousTarget + 1; targetIndex < nextTarget; targetIndex += 1) {
      if (!usedTargets.has(targetIndex) && working[targetIndex]?.kind === source.baseline.kind) candidates.push(targetIndex);
    }
    if (candidates.length !== 1) continue;
    const targetIndex = candidates[0];
    if (targetIndex === undefined) continue;
    mappings[sourceIndex] = {
      blockKey: source.blockKey,
      sourceMarkdownPath: source.baseline.markdownPath,
      sourceStoragePath: source.storagePath,
      state: "edited",
      targetMarkdownPath: markdownPath(targetIndex),
      rule: "unique-anchored-edit",
    };
    usedTargets.add(targetIndex);
  }

  for (let sourceIndex = 0; sourceIndex < baseline.length; sourceIndex += 1) {
    if (mappings[sourceIndex] !== undefined) continue;
    const source = baseline[sourceIndex];
    if (source === undefined) continue;
    const candidates = working
      .map((block, targetIndex) => ({ block, targetIndex }))
      .filter(({ block, targetIndex }) => !usedTargets.has(targetIndex) && block.kind === source.baseline.kind);
    const state: PreservationMappingState = candidates.length > 1
      ? "ambiguous"
      : candidates.length === 0 && working[sourceIndex] !== undefined && working[sourceIndex]?.kind !== source.baseline.kind
        ? "incompatible"
        : "deleted";
    mappings[sourceIndex] = {
      blockKey: source.blockKey,
      sourceMarkdownPath: source.baseline.markdownPath,
      sourceStoragePath: source.storagePath,
      state,
    };
  }

  return {
    mappings: mappings.filter((mapping): mapping is PreservationBlockMapping => mapping !== undefined),
    newWorkingMarkdownPaths: working
      .map((_block, index) => index)
      .filter((index) => !usedTargets.has(index))
      .map(markdownPath),
  };
}

export function validatePreservationSidecar(value: unknown): { readonly ok: true; readonly value: PreservationSidecar } | { readonly ok: false; readonly reason: string } {
  if (!isRecord(value) || value.schemaVersion !== pageAttributesSchemaVersion || !isPageId(value.pageId) || !isRecord(value.source) || !Array.isArray(value.blocks) || !Array.isArray(value.extensions) || !Array.isArray(value.inlineRanges) || !Array.isArray(value.annotations)) {
    return { ok: false, reason: "The attribute sidecar is not a supported preservation sidecar." };
  }
  const source = value.source;
  if (!isDigest(source.storageSha256) || !isDigest(source.markdownBodySha256) || source.mappingProfile !== "miku-confluence.markdown-block-map/v1" || (source.version !== undefined && (typeof source.version !== "number" || !Number.isSafeInteger(source.version) || source.version < 1))) {
    return { ok: false, reason: "The preservation sidecar source metadata is invalid." };
  }
  const blocks: PreservationBaselineBlock[] = [];
  const seenKeys = new Set<string>();
  for (let index = 0; index < value.blocks.length; index += 1) {
    const parsed = parseBaselineBlock(value.blocks[index], value.pageId, index);
    if (parsed.ok === false || seenKeys.has(parsed.value.blockKey)) return { ok: false, reason: parsed.ok === false ? parsed.reason : "The preservation sidecar repeats a block key." };
    seenKeys.add(parsed.value.blockKey);
    blocks.push(parsed.value);
  }
  const annotations: PreservationAnnotation[] = [];
  for (const item of value.annotations) {
    if (!isRecord(item) || typeof item.nodeName !== "string" || typeof item.storagePath !== "string") return { ok: false, reason: "The preservation sidecar has an invalid annotation." };
    if (item.blockKey !== undefined && (typeof item.blockKey !== "string" || !seenKeys.has(item.blockKey))) return { ok: false, reason: "The preservation sidecar annotation refers to an unknown block key." };
    const opaqueIdentifiers = stringRecord(item.opaqueIdentifiers);
    const presentation = stringRecord(item.presentation);
    annotations.push({
      nodeName: item.nodeName,
      storagePath: item.storagePath,
      ...(typeof item.blockKey === "string" ? { blockKey: item.blockKey } : {}),
      ...(opaqueIdentifiers === undefined ? {} : { opaqueIdentifiers }),
      ...(presentation === undefined ? {} : { presentation }),
    });
  }
  const inlineRanges: PreservationInlineRange[] = [];
  const seenInlineKeys = new Set<string>();
  for (const item of value.inlineRanges) {
    const parsed = parseInlineRange(item, seenKeys);
    if (parsed.ok === false || seenInlineKeys.has(parsed.value.itemKey)) return { ok: false, reason: parsed.ok === false ? parsed.reason : "The preservation sidecar repeats an inline item key." };
    seenInlineKeys.add(parsed.value.itemKey);
    inlineRanges.push(parsed.value);
  }
  const extensions: PreservationOpaqueExtension[] = [];
  const seenExtensionKeys = new Set<string>();
  for (const item of value.extensions) {
    const parsed = parseOpaqueExtension(item, seenKeys);
    if (parsed.ok === false || seenExtensionKeys.has(parsed.value.blockKey)) return { ok: false, reason: parsed.ok === false ? parsed.reason : "The preservation sidecar repeats an opaque extension block key." };
    seenExtensionKeys.add(parsed.value.blockKey);
    extensions.push(parsed.value);
  }
  return {
    ok: true,
    value: {
      schemaVersion: pageAttributesSchemaVersion,
      pageId: value.pageId,
      source: {
        storageSha256: source.storageSha256,
        markdownBodySha256: source.markdownBodySha256,
        mappingProfile: "miku-confluence.markdown-block-map/v1",
        ...(typeof source.version === "number" ? { version: source.version } : {}),
      },
      blocks,
      extensions,
      inlineRanges,
      annotations,
    },
  };
}

function parseOpaqueExtension(value: unknown, blockKeys: ReadonlySet<string>): { readonly ok: true; readonly value: PreservationOpaqueExtension } | { readonly ok: false; readonly reason: string } {
  if (!isRecord(value)
    || typeof value.blockKey !== "string" || !blockKeys.has(value.blockKey)
    || !isOpaqueExtensionKind(value.kind) || typeof value.label !== "string" || value.label.length === 0 || /[\r\n]/u.test(value.label)
    || typeof value.storagePath !== "string" || !/^\$\.children\[[0-9]+\]$/u.test(value.storagePath)
    || typeof value.storageFragment !== "string" || value.storageFragment.length === 0
    || typeof value.storageFragmentSha256 !== "string" || !isDigest(value.storageFragmentSha256)) {
    return { ok: false, reason: "The preservation sidecar has an invalid opaque extension." };
  }
  if (sha256(value.storageFragment) !== value.storageFragmentSha256) return { ok: false, reason: "The preservation sidecar opaque extension digest is invalid." };
  return { ok: true, value: { blockKey: value.blockKey, kind: value.kind, label: value.label, storagePath: value.storagePath, storageFragment: value.storageFragment, storageFragmentSha256: value.storageFragmentSha256 } };
}

function parseInlineRange(value: unknown, blockKeys: ReadonlySet<string>): { readonly ok: true; readonly value: PreservationInlineRange } | { readonly ok: false; readonly reason: string } {
  if (!isRecord(value)
    || typeof value.itemKey !== "string" || !/^i-[a-f0-9]{64}$/u.test(value.itemKey)
    || !isInlinePresentationAttribute(value.attribute)
    || typeof value.blockKey !== "string" || !blockKeys.has(value.blockKey)
    || typeof value.normalizedInlinePath !== "string" || !/^\$\.blocks\[[0-9]+\]\.inlineSource(?:\.children\[[0-9]+\])*$/u.test(value.normalizedInlinePath)
    || typeof value.storagePath !== "string" || !value.storagePath.startsWith("$")
    || typeof value.sourceText !== "string" || typeof value.sourceTextSha256 !== "string" || !isDigest(value.sourceTextSha256)
    || typeof value.sourceTextOccurrenceCount !== "number" || !Number.isSafeInteger(value.sourceTextOccurrenceCount) || value.sourceTextOccurrenceCount < 0) {
    return { ok: false, reason: "The preservation sidecar has an invalid inline range." };
  }
  if (value.sourceTextSha256 !== sha256(value.sourceText)) return { ok: false, reason: "The preservation sidecar inline text digest is invalid." };
  let sourceRange: PreservationInlineRange["sourceRange"];
  if (value.sourceRange !== undefined) {
    if (!isRecord(value.sourceRange) || typeof value.sourceRange.start !== "number" || typeof value.sourceRange.end !== "number" || !Number.isSafeInteger(value.sourceRange.start) || !Number.isSafeInteger(value.sourceRange.end) || value.sourceRange.start < 0 || value.sourceRange.end <= value.sourceRange.start || value.sourceRange.end - value.sourceRange.start !== value.sourceText.length || value.sourceTextOccurrenceCount !== 1) return { ok: false, reason: "The preservation sidecar inline range is invalid." };
    sourceRange = { start: value.sourceRange.start, end: value.sourceRange.end };
  } else if (value.sourceTextOccurrenceCount === 1) {
    return { ok: false, reason: "The preservation sidecar omits a unique inline range." };
  }
  return {
    ok: true,
    value: {
      itemKey: value.itemKey,
      attribute: value.attribute,
      blockKey: value.blockKey,
      normalizedInlinePath: value.normalizedInlinePath,
      ...(sourceRange === undefined ? {} : { sourceRange }),
      sourceText: value.sourceText,
      sourceTextSha256: value.sourceTextSha256,
      sourceTextOccurrenceCount: value.sourceTextOccurrenceCount,
      storagePath: value.storagePath,
    },
  };
}

function parseFrontMatter(text: string): { readonly ok: true; readonly value: PreservationFrontMatter } | { readonly ok: false; readonly reason: string } {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line === "mikuConfluence:");
  if (start < 0 || lines.filter((line) => line === "mikuConfluence:").length !== 1) return { ok: false, reason: "The front matter must contain exactly one mikuConfluence mapping." };
  const section: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.length > 0 && !line.startsWith(" ")) break;
    section.push(line);
  }
  if (section.some((line) => /(?:^|\s)(?:&|\*|<<:|!)/u.test(line))) return { ok: false, reason: "The mikuConfluence front matter may not use aliases, merge keys, or tags." };
  const expected = [
    "  schemaVersion: 1",
    "  source:",
  ];
  if (section[0] !== expected[0] || section[1] !== expected[1]) return { ok: false, reason: "The mikuConfluence front matter does not use the generated schema." };
  let index = 2;
  const source: Record<string, string | number> = {};
  while (index < section.length && /^    [A-Za-z][A-Za-z0-9]*: /u.test(section[index] ?? "")) {
    const line = section[index] ?? "";
    const match = /^    ([A-Za-z][A-Za-z0-9]*): (.+)$/u.exec(line);
    if (match?.[1] === undefined || match[2] === undefined || source[match[1]] !== undefined) return { ok: false, reason: "The source front matter contains an invalid or duplicate field." };
    const parsed = parseScalar(match[2]);
    if (parsed === undefined) return { ok: false, reason: "The source front matter contains an invalid scalar." };
    source[match[1]] = parsed;
    index += 1;
  }
  if (section[index] !== "  attributes:") return { ok: false, reason: "The mikuConfluence front matter is missing attributes." };
  index += 1;
  const attributes: Record<string, string | number> = {};
  while (index < section.length && /^    [A-Za-z][A-Za-z0-9]*: /u.test(section[index] ?? "")) {
    const line = section[index] ?? "";
    const match = /^    ([A-Za-z][A-Za-z0-9]*): (.+)$/u.exec(line);
    if (match?.[1] === undefined || match[2] === undefined || attributes[match[1]] !== undefined) return { ok: false, reason: "The attributes front matter contains an invalid or duplicate field." };
    const parsed = parseScalar(match[2]);
    if (parsed === undefined) return { ok: false, reason: "The attributes front matter contains an invalid scalar." };
    attributes[match[1]] = parsed;
    index += 1;
  }
  if (index !== section.length || !isPageId(source.pageId) || !isDigest(source.storageSha256) || (source.spaceId !== undefined && !isPageId(source.spaceId)) || (source.version !== undefined && (typeof source.version !== "number" || !Number.isSafeInteger(source.version) || source.version < 1)) || attributes.path !== "page.attributes.json" || !isDigest(attributes.sha256)) {
    return { ok: false, reason: "The mikuConfluence front matter has invalid source or attribute values." };
  }
  return {
    ok: true,
    value: {
      pageId: source.pageId,
      storageSha256: source.storageSha256,
      attributesPath: attributes.path,
      attributesSha256: attributes.sha256,
      ...(typeof source.spaceId === "string" ? { spaceId: source.spaceId } : {}),
      ...(typeof source.version === "number" ? { version: source.version } : {}),
    },
  };
}

function parseBaselineBlock(value: unknown, pageId: string, index: number): { readonly ok: true; readonly value: PreservationBaselineBlock } | { readonly ok: false; readonly reason: string } {
  if (!isRecord(value) || typeof value.blockKey !== "string" || !/^b-[a-f0-9]{64}$/u.test(value.blockKey) || typeof value.nodeName !== "string" || value.nodeName.length === 0 || typeof value.storagePath !== "string" || !isDigest(value.storageSubtreeSha256) || !isRecord(value.baseline)) return { ok: false, reason: "The preservation sidecar has an invalid baseline block." };
  const baseline = value.baseline;
  if (!isBlockKind(baseline.kind) || typeof baseline.markdownPath !== "string" || baseline.markdownPath !== markdownPath(index) || !isRecord(baseline.normalized) || !isBlockKind(baseline.normalized.kind) || typeof baseline.normalized.value !== "string" || !isDigest(baseline.normalizedSha256) || baseline.parentKey !== null || typeof baseline.occurrence !== "number" || !Number.isSafeInteger(baseline.occurrence) || baseline.occurrence < 1) return { ok: false, reason: "The preservation sidecar baseline structure is invalid." };
  const normalized: PreservationNormalizedBlock = { kind: baseline.normalized.kind, value: baseline.normalized.value };
  const normalizedSha256 = sha256(canonicalJson(normalized));
  if (baseline.kind !== normalized.kind || baseline.normalizedSha256 !== normalizedSha256) return { ok: false, reason: "The preservation sidecar baseline digest is invalid." };
  const expectedKey = `b-${sha256(canonicalJson({ markdownPath: baseline.markdownPath, nodeName: value.nodeName, pageId, storagePath: value.storagePath, storageSubtreeSha256: value.storageSubtreeSha256 }))}`;
  if (value.blockKey !== expectedKey) return { ok: false, reason: "The preservation sidecar block key is invalid." };
  if ((baseline.previousKey !== undefined && (typeof baseline.previousKey !== "string" || !/^b-[a-f0-9]{64}$/u.test(baseline.previousKey))) || (baseline.nextKey !== undefined && (typeof baseline.nextKey !== "string" || !/^b-[a-f0-9]{64}$/u.test(baseline.nextKey)))) return { ok: false, reason: "The preservation sidecar block neighbor is invalid." };
  return {
    ok: true,
    value: {
      blockKey: value.blockKey,
      nodeName: value.nodeName,
      storagePath: value.storagePath,
      storageSubtreeSha256: value.storageSubtreeSha256,
      baseline: {
        kind: baseline.kind,
        markdownPath: baseline.markdownPath,
        normalized,
        normalizedSha256,
        parentKey: null,
        ...(typeof baseline.previousKey === "string" ? { previousKey: baseline.previousKey } : {}),
        ...(typeof baseline.nextKey === "string" ? { nextKey: baseline.nextKey } : {}),
        occurrence: baseline.occurrence,
      },
    },
  };
}

function normalizedBlock(kind: PreservationBlockKind, source: string): PreservationNormalizedBlock {
  const value = kind === "fencedCode"
    ? source.replace(/\r\n?/gu, "\n").trimEnd()
    : source.replace(/[ \t]+\n/gu, "\n").split("\n").map((line) => line.trim()).join("\n").replace(/[ \t]+/gu, " ").trim();
  return { kind, value };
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
    const child = node.childNodes.item(Number(segment[1]));
    if (child === null) return undefined;
    node = child;
  }
  return node.nodeType === Node.ELEMENT_NODE ? node as Element : undefined;
}

function normalizedInlinePath(block: PreservationBaselineBlock, storagePath: string): string {
  const blockIndex = /^\$\.blocks\[([0-9]+)\]$/u.exec(block.baseline.markdownPath)?.[1];
  const suffix = storagePath.slice(block.storagePath.length);
  return `$.blocks[${blockIndex ?? "0"}].inlineSource${suffix}`;
}

function normalizeInlineText(value: string): string {
  return value.replace(/\r\n?/gu, "\n").replace(/[\t\n ]+/gu, " ").trim();
}

function countOccurrences(value: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let start = 0;
  while (start <= value.length - needle.length) {
    const index = value.indexOf(needle, start);
    if (index < 0) break;
    count += 1;
    start = index + needle.length;
  }
  return count;
}

function startsPreservationBlock(lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? "";
  return /^\s*(`{3,}|~{3,})/u.test(line)
    || /^(#{1,6})[ \t]+/u.test(line)
    || /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/u.test(line)
    || /^> ?/u.test(line)
    || /^\s*(?:[-+*]|[0-9]+\.)[ \t]+/u.test(line)
    || looksLikeTable(lines, index);
}

function looksLikeTable(lines: readonly string[], index: number): boolean {
  return /\|/u.test(lines[index] ?? "") && /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/u.test(lines[index + 1] ?? "");
}

function targetIndexFor(mapping: PreservationBlockMapping | undefined): number | undefined {
  if (mapping?.targetMarkdownPath === undefined) return undefined;
  const match = /^\$\.blocks\[([0-9]+)\]$/u.exec(mapping.targetMarkdownPath);
  return match?.[1] === undefined ? undefined : Number.parseInt(match[1], 10);
}

function groupIndexes(values: readonly string[]): Map<string, number[]> {
  const grouped = new Map<string, number[]>();
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === undefined) continue;
    const existing = grouped.get(value) ?? [];
    existing.push(index);
    grouped.set(value, existing);
  }
  return grouped;
}

function markdownPath(index: number): string { return `$.blocks[${index}]`; }

function parseScalar(value: string): string | number | undefined {
  if (/^[0-9]+$/u.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : undefined;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "string" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function unescapeHeading(value: string): string { return value.replace(/\\([\\`*_#{}\[\]<>])/gu, "$1"); }
function escapeRegExp(value: string): string { return value.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&"); }
function isPageId(value: unknown): value is string { return typeof value === "string" && /^[0-9]+$/u.test(value); }
function isDigest(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value); }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function isBlockKind(value: unknown): value is PreservationBlockKind { return value === "blockQuote" || value === "fencedCode" || value === "heading" || value === "list" || value === "paragraph" || value === "table" || value === "thematicBreak"; }
function isInlinePresentationAttribute(value: unknown): value is PreservationInlineRange["attribute"] { return value === "background-color" || value === "color" || value === "data-font-size" || value === "font-size"; }
function isOpaqueExtensionKind(value: unknown): value is PreservationOpaqueExtension["kind"] { return value === "complex-table" || value === "storage-node" || value === "structured-macro"; }
function stringRecord(value: unknown): Readonly<Record<string, string>> | undefined {
  if (!isRecord(value) || Object.values(value).some((item) => typeof item !== "string")) return undefined;
  return value as Readonly<Record<string, string>>;
}
