import { canonicalJson, sha256 } from "./markdown-storage-profile.js";

export const preservationProfileVersion = "miku-confluence.markdown-preservation/v1" as const;
export const pageAttributesSchemaVersion = "miku-confluence.markdown-page-attributes/v2" as const;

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

export function parsePreservationBody(markdown: string): readonly PreservationNormalizedBlock[] {
  const lines = markdown.replace(/\r\n?/gu, "\n").replace(/^\uFEFF/u, "").split("\n");
  const blocks: PreservationNormalizedBlock[] = [];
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
      blocks.push(normalizedBlock("fencedCode", chunk.join("\n")));
      continue;
    }
    if (/^(#{1,6})[ \t]+/u.test(line)) {
      blocks.push(normalizedBlock("heading", line));
      index += 1;
      continue;
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/u.test(line)) {
      blocks.push(normalizedBlock("thematicBreak", line));
      index += 1;
      continue;
    }
    if (/^> ?/u.test(line)) {
      const chunk: string[] = [];
      while (index < lines.length && /^> ?/u.test(lines[index] ?? "")) {
        chunk.push(lines[index] ?? "");
        index += 1;
      }
      blocks.push(normalizedBlock("blockQuote", chunk.join("\n")));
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
      blocks.push(normalizedBlock("list", chunk.join("\n")));
      continue;
    }
    if (looksLikeTable(lines, index)) {
      const chunk: string[] = [];
      while (index < lines.length && (lines[index] ?? "").trim().length > 0 && /\|/u.test(lines[index] ?? "")) {
        chunk.push(lines[index] ?? "");
        index += 1;
      }
      blocks.push(normalizedBlock("table", chunk.join("\n")));
      continue;
    }
    const chunk: string[] = [];
    while (index < lines.length && (lines[index] ?? "").trim().length > 0) {
      if (chunk.length > 0 && startsPreservationBlock(lines, index)) break;
      chunk.push(lines[index] ?? "");
      index += 1;
    }
    blocks.push(normalizedBlock("paragraph", chunk.join("\n")));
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
  if (!isRecord(value) || value.schemaVersion !== pageAttributesSchemaVersion || !isPageId(value.pageId) || !isRecord(value.source) || !Array.isArray(value.blocks) || !Array.isArray(value.annotations)) {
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
      annotations,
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
function stringRecord(value: unknown): Readonly<Record<string, string>> | undefined {
  if (!isRecord(value) || Object.values(value).some((item) => typeof item !== "string")) return undefined;
  return value as Readonly<Record<string, string>>;
}
