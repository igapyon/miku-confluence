import { createHash } from "node:crypto";
import { DOMParser, Node, type Element } from "@xmldom/xmldom";

export const markdownStorageProfileVersion = "miku-confluence.markdown-storage-profile/v1" as const;
export const normalizedMarkdownSchemaVersion = "miku-confluence.normalized-markdown/v1" as const;

export interface NormalizedMarkdownDocument {
  readonly schemaVersion: typeof normalizedMarkdownSchemaVersion;
  readonly profileVersion: typeof markdownStorageProfileVersion;
  readonly title: string;
  readonly blocks: readonly NormalizedBlock[];
}

export type NormalizedBlock = ParagraphBlock | HeadingBlock | ThematicBreakBlock | ListBlock | BlockQuoteBlock | CodeBlock | TableBlock;

export interface ParagraphBlock {
  readonly type: "paragraph";
  readonly children: readonly NormalizedInline[];
}

export interface HeadingBlock {
  readonly type: "heading";
  readonly level: 1 | 2 | 3 | 4 | 5 | 6;
  readonly children: readonly NormalizedInline[];
}

export interface ThematicBreakBlock {
  readonly type: "thematicBreak";
}

export interface ListBlock {
  readonly type: "list";
  readonly ordered: boolean;
  readonly start: 1 | null;
  readonly items: readonly ListItem[];
}

export interface ListItem {
  readonly children: readonly NormalizedInline[];
  readonly nestedList?: ListBlock;
}

export interface BlockQuoteBlock {
  readonly type: "blockQuote";
  readonly children: readonly ParagraphBlock[];
}

export interface CodeBlock {
  readonly type: "codeBlock";
  readonly language: null;
  readonly value: string;
}

export interface TableBlock {
  readonly type: "table";
  readonly header: TableRow;
  readonly rows: readonly TableRow[];
}

export interface TableRow {
  readonly cells: readonly TableCell[];
}

export interface TableCell {
  readonly children: readonly NormalizedInline[];
}

export type NormalizedInline = TextInline | ContainerInline | InlineCode | HardBreakInline | LinkInline;

export interface TextInline {
  readonly type: "text";
  readonly value: string;
}

export interface ContainerInline {
  readonly type: "strong" | "emphasis" | "strike";
  readonly children: readonly NormalizedInline[];
}

export interface InlineCode {
  readonly type: "inlineCode";
  readonly value: string;
}

export interface HardBreakInline {
  readonly type: "hardBreak";
}

export interface LinkInline {
  readonly type: "link";
  readonly destination: string;
  readonly children: readonly NormalizedInline[];
}

export interface ProfileProblem {
  readonly code:
    | "INVALID_MARKDOWN"
    | "INVALID_STORAGE_XML"
    | "TITLE_CHANGE_NOT_SUPPORTED"
    | "UNSUPPORTED_MARKDOWN_NODE"
    | "UNSUPPORTED_STORAGE_NODE"
    | "UNSUPPORTED_STORAGE_ATTRIBUTE"
    | "UNSAFE_EXTERNAL_LINK"
    | "LIST_NESTING_LIMIT"
    | "TABLE_SHAPE_UNSUPPORTED"
    | "ROUND_TRIP_INVALID";
  readonly message: string;
  readonly nodePath?: string;
}

export type ProfileParseResult =
  | { readonly ok: true; readonly value: NormalizedMarkdownDocument }
  | { readonly ok: false; readonly problem: ProfileProblem };

export interface StructuralDifference {
  readonly kind: "block-structure" | "formatting";
  readonly leftPath: string;
  readonly rightPath: string;
  readonly material: boolean;
  readonly summary: string;
}

export interface StructuralComparison {
  readonly classification: "byte-identical" | "structurally-equivalent" | "material-difference";
  readonly structurallyEquivalent: boolean;
  readonly materialDifference: boolean;
  readonly normalizationNotes: readonly ("blank-lines" | "soft-line-wrap" | "list-marker-style" | "emphasis-marker-style" | "storage-alias")[];
  readonly differences: readonly StructuralDifference[];
}

const maxListDepth = 4;

export function parseWorkingMarkdown(markdown: string, expectedTitle: string): ProfileParseResult {
  try {
    const normalized = normalizeLineEndings(markdown).replace(/^\uFEFF/u, "");
    const lines = normalized.split("\n");
    const titleLine = lines[0] ?? "";
    const titleMatch = /^# (.*)$/u.exec(titleLine);
    if (titleMatch?.[1] === undefined) fail("TITLE_CHANGE_NOT_SUPPORTED", "Working Markdown must begin with the unchanged page title as one level-one heading.", "$.title");
    const titleChildren = parseInline(titleMatch[1], "$.title", false);
    if (!titleChildren.every((child) => child.type === "text")) {
      fail("TITLE_CHANGE_NOT_SUPPORTED", "The document title heading must contain plain text only.", "$.title");
    }
    const title = titleChildren.map((child) => child.type === "text" ? child.value : "").join("");
    if (title !== expectedTitle) {
      fail("TITLE_CHANGE_NOT_SUPPORTED", "The document title differs from the snapshot page title.", "$.title");
    }
    let index = 1;
    if (index < lines.length && lines[index]?.trim().length !== 0) {
      fail("INVALID_MARKDOWN", "A blank line must follow the document title heading.", "$.blocks");
    }
    while (index < lines.length && lines[index]?.trim().length === 0) index += 1;
    const blocks = parseBlocks(lines, index);
    return { ok: true, value: documentFor(title, blocks.value) };
  } catch (error) {
    return { ok: false, problem: toProblem(error) };
  }
}

export function parseStorageToNormalized(storage: string, title: string): ProfileParseResult {
  try {
    const document = parseStorageFragment(storage);
    const root = document.documentElement;
    if (root === null) fail("INVALID_STORAGE_XML", "The Storage XML fragment could not be parsed.");
    const blocks: NormalizedBlock[] = [];
    for (let index = 0; index < root.childNodes.length; index += 1) {
      const node = root.childNodes.item(index);
      if (node === null) continue;
      const path = `$[${index}]`;
      if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
        if ((node.nodeValue ?? "").trim().length === 0) continue;
        fail("UNSUPPORTED_STORAGE_NODE", "Non-whitespace text is not allowed directly in the Storage XML fragment.", path);
      }
      if (node.nodeType === Node.COMMENT_NODE || node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) {
        fail("UNSUPPORTED_STORAGE_NODE", "Comments and processing instructions are not writable in profile v1.", path);
      }
      if (node.nodeType !== Node.ELEMENT_NODE) fail("UNSUPPORTED_STORAGE_NODE", "The Storage XML fragment contains an unsupported node.", path);
      blocks.push(parseBlockElement(node as Element, path, 0));
    }
    return { ok: true, value: documentFor(title, blocks) };
  } catch (error) {
    return { ok: false, problem: toProblem(error) };
  }
}

export function renderStorage(document: NormalizedMarkdownDocument): string {
  return document.blocks.map(renderBlockStorage).join("");
}

export function renderMarkdown(document: NormalizedMarkdownDocument): string {
  const title = escapeMarkdownText(document.title);
  if (document.blocks.length === 0) return `# ${title}\n`;
  return `# ${title}\n\n${document.blocks.map(renderBlockMarkdown).join("\n\n").trimEnd()}\n`;
}

export function normalizedDigest(document: NormalizedMarkdownDocument): string {
  return sha256(canonicalJson(document));
}

export function sha256(value: string | Uint8Array): string {
  const hash = createHash("sha256");
  if (typeof value === "string") hash.update(value, "utf8");
  else hash.update(value);
  return hash.digest("hex");
}

export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) throw new Error("Only finite safe integer values are supported in canonical JSON.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(",")}}`;
  }
  throw new Error("Unsupported canonical JSON value.");
}

export function compareNormalized(
  left: NormalizedMarkdownDocument,
  right: NormalizedMarkdownDocument,
  leftArtifactSha256: string,
  rightArtifactSha256: string,
): StructuralComparison {
  if (canonicalJson(left) === canonicalJson(right)) {
    return {
      classification: leftArtifactSha256 === rightArtifactSha256 ? "byte-identical" : "structurally-equivalent",
      structurallyEquivalent: true,
      materialDifference: false,
      normalizationNotes: leftArtifactSha256 === rightArtifactSha256 ? [] : ["blank-lines", "soft-line-wrap", "list-marker-style", "emphasis-marker-style", "storage-alias"],
      differences: [],
    };
  }
  return {
    classification: "material-difference",
    structurallyEquivalent: false,
    materialDifference: true,
    normalizationNotes: [],
    differences: [{
      kind: "block-structure",
      leftPath: "$.blocks",
      rightPath: "$.blocks",
      material: true,
      summary: "The normalized Markdown structures differ.",
    }],
  };
}

function documentFor(title: string, blocks: readonly NormalizedBlock[]): NormalizedMarkdownDocument {
  return { schemaVersion: normalizedMarkdownSchemaVersion, profileVersion: markdownStorageProfileVersion, title, blocks };
}

function parseBlocks(lines: readonly string[], start: number): { readonly value: readonly NormalizedBlock[] } {
  const blocks: NormalizedBlock[] = [];
  let index = start;
  while (index < lines.length) {
    while (index < lines.length && lines[index]?.trim().length === 0) index += 1;
    if (index >= lines.length) break;
    const line = lines[index] ?? "";
    if (isFence(line)) {
      const parsed = parseFencedCode(lines, index);
      blocks.push(parsed.block);
      index = parsed.nextIndex;
      continue;
    }
    if (isIndentedCode(line)) {
      const parsed = parseIndentedCode(lines, index);
      blocks.push(parsed.block);
      index = parsed.nextIndex;
      continue;
    }
    if (isTableStart(lines, index)) {
      const parsed = parseTable(lines, index);
      blocks.push(parsed.block);
      index = parsed.nextIndex;
      continue;
    }
    const heading = /^(#{1,6})[ \t]+(.+?)\s*$/u.exec(line);
    if (heading?.[1] !== undefined && heading[2] !== undefined) {
      const level = heading[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ type: "heading", level, children: requireInline(parseInline(stripClosingHeadingHashes(heading[2]), `$.blocks[${blocks.length}]`), `$.blocks[${blocks.length}]`) });
      index += 1;
      continue;
    }
    if (isThematicBreak(line)) {
      blocks.push({ type: "thematicBreak" });
      index += 1;
      continue;
    }
    if (/^> ?/u.test(line)) {
      const parsed = parseBlockQuote(lines, index, blocks.length);
      blocks.push(parsed.block);
      index = parsed.nextIndex;
      continue;
    }
    if (listMarker(line, 0) !== undefined) {
      const parsed = parseList(lines, index, 0, 1, blocks.length);
      blocks.push(parsed.block);
      index = parsed.nextIndex;
      continue;
    }
    if (/^\s*</u.test(line)) fail("UNSUPPORTED_MARKDOWN_NODE", "Raw HTML is not writable in profile v1.", `$.blocks[${blocks.length}]`);
    const parsed = parseParagraph(lines, index, blocks.length);
    blocks.push(parsed.block);
    index = parsed.nextIndex;
  }
  return { value: blocks };
}

function parseParagraph(lines: readonly string[], start: number, blockIndex: number): { readonly block: ParagraphBlock; readonly nextIndex: number } {
  const children: NormalizedInline[] = [];
  let index = start;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (line.trim().length === 0) break;
    if (index !== start && startsBlock(lines, index)) break;
    const hard = hardBreakLine(line);
    appendInlineChildren(children, parseInline(hard.value, `$.blocks[${blockIndex}].children`));
    if (hard.hard) children.push({ type: "hardBreak" });
    else if (index + 1 < lines.length && (lines[index + 1] ?? "").trim().length !== 0 && !startsBlock(lines, index + 1)) appendText(children, " ");
    index += 1;
  }
  return { block: { type: "paragraph", children: requireInline(children, `$.blocks[${blockIndex}]`) }, nextIndex: index };
}

function parseFencedCode(lines: readonly string[], start: number): { readonly block: CodeBlock; readonly nextIndex: number } {
  const opening = /^\s*(`{3,}|~{3,})(.*)$/u.exec(lines[start] ?? "");
  if (opening?.[1] === undefined || opening[2] === undefined) fail("INVALID_MARKDOWN", "Invalid fenced code block.");
  if (opening[2].trim().length !== 0) fail("UNSUPPORTED_MARKDOWN_NODE", "Code block language and info strings are not writable in profile v1.", `$.blocks[${start}]`);
  const fence = opening[1];
  const character = fence[0] ?? "`";
  let index = start + 1;
  const content: string[] = [];
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (new RegExp(`^\\s*${escapeRegExp(character)}{${fence.length},}\\s*$`, "u").test(line)) {
      return { block: { type: "codeBlock", language: null, value: content.join("\n") }, nextIndex: index + 1 };
    }
    content.push(line);
    index += 1;
  }
  fail("INVALID_MARKDOWN", "Fenced code block has no closing fence.", `$.blocks[${start}]`);
}

function parseIndentedCode(lines: readonly string[], start: number): { readonly block: CodeBlock; readonly nextIndex: number } {
  const content: string[] = [];
  let index = start;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (line.startsWith("    ")) {
      content.push(line.slice(4));
      index += 1;
      continue;
    }
    if (line.length === 0) {
      content.push("");
      index += 1;
      continue;
    }
    break;
  }
  while (content.length > 0 && content[content.length - 1] === "") content.pop();
  return { block: { type: "codeBlock", language: null, value: content.join("\n") }, nextIndex: index };
}

function parseBlockQuote(lines: readonly string[], start: number, blockIndex: number): { readonly block: BlockQuoteBlock; readonly nextIndex: number } {
  const quoted: string[] = [];
  let index = start;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const match = /^> ?(.*)$/u.exec(line);
    if (match?.[1] === undefined) break;
    if (/^>/u.test(match[1])) fail("UNSUPPORTED_MARKDOWN_NODE", "Nested block quotes are not writable in profile v1.", `$.blocks[${blockIndex}]`);
    quoted.push(match[1]);
    index += 1;
  }
  const children: ParagraphBlock[] = [];
  let quotedIndex = 0;
  while (quotedIndex < quoted.length) {
    while (quotedIndex < quoted.length && (quoted[quotedIndex] ?? "").trim().length === 0) quotedIndex += 1;
    if (quotedIndex >= quoted.length) break;
    const inline: NormalizedInline[] = [];
    while (quotedIndex < quoted.length && (quoted[quotedIndex] ?? "").trim().length !== 0) {
      const line = quoted[quotedIndex] ?? "";
      if (startsBlock(quoted, quotedIndex)) fail("UNSUPPORTED_MARKDOWN_NODE", "Only paragraph content is writable inside a block quote.", `$.blocks[${blockIndex}]`);
      const hard = hardBreakLine(line);
      appendInlineChildren(inline, parseInline(hard.value, `$.blocks[${blockIndex}].children[${children.length}]`));
      if (hard.hard) inline.push({ type: "hardBreak" });
      else if (quotedIndex + 1 < quoted.length && (quoted[quotedIndex + 1] ?? "").trim().length !== 0) appendText(inline, " ");
      quotedIndex += 1;
    }
    children.push({ type: "paragraph", children: requireInline(inline, `$.blocks[${blockIndex}].children[${children.length}]`) });
  }
  if (children.length === 0) fail("INVALID_MARKDOWN", "A block quote must contain at least one paragraph.", `$.blocks[${blockIndex}]`);
  return { block: { type: "blockQuote", children }, nextIndex: index };
}

function parseList(lines: readonly string[], start: number, indent: number, depth: number, blockIndex: number): { readonly block: ListBlock; readonly nextIndex: number } {
  if (depth > maxListDepth) fail("LIST_NESTING_LIMIT", "List nesting exceeds the profile v1 limit of four levels.", `$.blocks[${blockIndex}]`);
  const first = listMarker(lines[start] ?? "", indent);
  if (first === undefined) fail("INVALID_MARKDOWN", "Invalid list item.", `$.blocks[${blockIndex}]`);
  if (first.ordered && first.number !== 1) fail("UNSUPPORTED_MARKDOWN_NODE", "Ordered lists must begin at 1 in profile v1.", `$.blocks[${blockIndex}]`);
  const items: ListItem[] = [];
  let index = start;
  while (index < lines.length) {
    const marker = listMarker(lines[index] ?? "", indent);
    if (marker === undefined || marker.ordered !== first.ordered) break;
    if (/^\[[ xX]\][ \t]+/u.test(marker.content)) fail("UNSUPPORTED_MARKDOWN_NODE", "Task list items are not writable in profile v1.", `$.blocks[${blockIndex}].items[${items.length}]`);
    const children = requireInline(parseInline(marker.content, `$.blocks[${blockIndex}].items[${items.length}]`), `$.blocks[${blockIndex}].items[${items.length}]`);
    index += 1;
    let nestedList: ListBlock | undefined;
    const next = lines[index];
    if (next !== undefined) {
      const nested = listMarker(next, indent + 2);
      if (nested !== undefined) {
        const parsed = parseList(lines, index, indent + 2, depth + 1, blockIndex);
        nestedList = parsed.block;
        index = parsed.nextIndex;
      } else if (leadingSpaces(next) > indent) {
        fail("UNSUPPORTED_MARKDOWN_NODE", "List items may contain only inline content and one nested list.", `$.blocks[${blockIndex}].items[${items.length}]`);
      }
    }
    items.push(nestedList === undefined ? { children } : { children, nestedList });
  }
  return { block: { type: "list", ordered: first.ordered, start: first.ordered ? 1 : null, items }, nextIndex: index };
}

function parseTable(lines: readonly string[], start: number): { readonly block: TableBlock; readonly nextIndex: number } {
  const headerCells = splitTableRow(lines[start] ?? "");
  const separatorCells = splitTableRow(lines[start + 1] ?? "");
  if (headerCells.length === 0 || headerCells.length !== separatorCells.length || !separatorCells.every((value) => /^-{3,}$/u.test(value.trim()))) {
    fail("TABLE_SHAPE_UNSUPPORTED", "A writable table requires a simple unaligned Markdown header separator.");
  }
  const header: TableRow = { cells: headerCells.map((cell, index) => ({ children: parseTableCell(cell, `$.blocks.table.header[${index}]`) })) };
  const rows: TableRow[] = [];
  let index = start + 2;
  while (index < lines.length && isPipeTableLine(lines[index] ?? "")) {
    const values = splitTableRow(lines[index] ?? "");
    if (values.length !== header.cells.length) fail("TABLE_SHAPE_UNSUPPORTED", "Every table row must have the header column count.");
    rows.push({ cells: values.map((cell, cellIndex) => ({ children: parseTableCell(cell, `$.blocks.table.rows[${rows.length}][${cellIndex}]`) })) });
    index += 1;
  }
  if (rows.length === 0 || header.cells.length > 20) fail("TABLE_SHAPE_UNSUPPORTED", "A writable table needs one or more body rows and at most twenty columns.");
  return { block: { type: "table", header, rows }, nextIndex: index };
}

function parseTableCell(value: string, path: string): readonly NormalizedInline[] {
  const children = parseInline(value.trim(), path);
  if (children.some((child) => child.type === "hardBreak")) fail("TABLE_SHAPE_UNSUPPORTED", "Table cells cannot contain hard breaks.", path);
  return children;
}

function parseInline(value: string, path: string, allowLinks = true): NormalizedInline[] {
  const result: NormalizedInline[] = [];
  let index = 0;
  while (index < value.length) {
    const character = value[index] ?? "";
    if (character === "\\") {
      const escaped = value[index + 1];
      if (escaped === undefined) fail("INVALID_MARKDOWN", "A trailing Markdown escape is invalid.", path);
      appendText(result, escaped);
      index += 2;
      continue;
    }
    if (value.startsWith("![", index)) fail("UNSUPPORTED_MARKDOWN_NODE", "Images and attachment references are not writable in profile v1.", path);
    if (character === "[") {
      if (!allowLinks) fail("UNSUPPORTED_MARKDOWN_NODE", "Nested links are not writable in profile v1.", path);
      const link = parseLink(value, index, path);
      if (link !== undefined) {
        const children = requireInline(parseInline(link.label, path, false), path);
        result.push({ type: "link", destination: validateExternalLink(link.destination, path), children });
        index = link.nextIndex;
        continue;
      }
    }
    if (value.startsWith("**", index) || value.startsWith("__", index)) {
      const delimiter = value.slice(index, index + 2);
      const closing = findUnescaped(value, delimiter, index + 2);
      if (closing >= 0) {
        result.push({ type: "strong", children: requireInline(parseInline(value.slice(index + 2, closing), path, allowLinks), path) });
        index = closing + 2;
        continue;
      }
    }
    if (value.startsWith("~~", index)) {
      const closing = findUnescaped(value, "~~", index + 2);
      if (closing >= 0) {
        result.push({ type: "strike", children: requireInline(parseInline(value.slice(index + 2, closing), path, allowLinks), path) });
        index = closing + 2;
        continue;
      }
    }
    if (character === "*" || character === "_") {
      const closing = findUnescaped(value, character, index + 1);
      if (closing >= 0) {
        result.push({ type: "emphasis", children: requireInline(parseInline(value.slice(index + 1, closing), path, allowLinks), path) });
        index = closing + 1;
        continue;
      }
    }
    if (character === "`") {
      const run = backtickRun(value, index);
      const delimiter = "`".repeat(run);
      const closing = value.indexOf(delimiter, index + run);
      if (closing < 0) fail("INVALID_MARKDOWN", "An inline code span has no closing fence.", path);
      const code = value.slice(index + run, closing);
      if (code.includes("\n")) fail("UNSUPPORTED_MARKDOWN_NODE", "Inline code cannot span lines in profile v1.", path);
      result.push({ type: "inlineCode", value: code });
      index = closing + run;
      continue;
    }
    if (character === "<" && /^<\/?[A-Za-z]/u.test(value.slice(index))) {
      fail("UNSUPPORTED_MARKDOWN_NODE", "Raw HTML and autolinks are not writable in profile v1.", path);
    }
    appendText(result, character);
    index += 1;
  }
  return result;
}

function parseLink(value: string, start: number, path: string): { readonly label: string; readonly destination: string; readonly nextIndex: number } | undefined {
  let index = start + 1;
  while (index < value.length) {
    if (value[index] === "\\") {
      index += 2;
      continue;
    }
    if (value.startsWith("](", index)) break;
    index += 1;
  }
  if (!value.startsWith("](", index)) return undefined;
  const label = value.slice(start + 1, index);
  let destinationEnd = index + 2;
  while (destinationEnd < value.length) {
    if (value[destinationEnd] === "\\") {
      destinationEnd += 2;
      continue;
    }
    if (value[destinationEnd] === ")") break;
    destinationEnd += 1;
  }
  if (value[destinationEnd] !== ")") fail("INVALID_MARKDOWN", "An inline link has no closing parenthesis.", path);
  const destination = value.slice(index + 2, destinationEnd);
  if (destination.length === 0 || /\s/u.test(destination) || destination.includes('"') || destination.includes("'")) {
    fail("UNSUPPORTED_MARKDOWN_NODE", "Link titles and whitespace in destinations are not writable in profile v1.", path);
  }
  return { label, destination: unescapeMarkdown(destination), nextIndex: destinationEnd + 1 };
}

function parseStorageFragment(storage: string) {
  const parser = new DOMParser({
    locator: false,
    onError(level, message) {
      if (level === "warning") return;
      throw new ProfileError("INVALID_STORAGE_XML", `Storage XML could not be parsed: ${message}`);
    },
  });
  return parser.parseFromString(
    `<miku-root xmlns:ac="http://atlassian.com/content" xmlns:ri="http://atlassian.com/resource/identifier">${storage}</miku-root>`,
    "application/xml",
  );
}

function parseBlockElement(element: Element, path: string, listDepth: number): NormalizedBlock {
  const tag = storageTag(element, path);
  if (tag === "p") return { type: "paragraph", children: requireInline(parseInlineChildren(element, path), path) };
  if (/^h[1-6]$/u.test(tag)) {
    return { type: "heading", level: Number.parseInt(tag.slice(1), 10) as 1 | 2 | 3 | 4 | 5 | 6, children: requireInline(parseInlineChildren(element, path), path) };
  }
  if (tag === "hr") {
    requireNoAttributes(element, path);
    requireNoChildContent(element, path);
    return { type: "thematicBreak" };
  }
  if (tag === "ul" || tag === "ol") return parseStorageList(element, path, listDepth + 1);
  if (tag === "blockquote") return parseStorageQuote(element, path);
  if (tag === "pre") {
    requireNoAttributes(element, path);
    return { type: "codeBlock", language: null, value: textOnly(element, path).replace(/\r\n?/gu, "\n") };
  }
  if (tag === "table") return parseStorageTable(element, path);
  fail("UNSUPPORTED_STORAGE_NODE", `Storage element <${element.nodeName}> is outside writable profile v1.`, path);
}

function parseInlineChildren(element: Element, path: string): readonly NormalizedInline[] {
  const result: NormalizedInline[] = [];
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const node = element.childNodes.item(index);
    if (node === null) continue;
    const nodePath = `${path}.children[${index}]`;
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
      appendText(result, (node.nodeValue ?? "").replace(/\r\n?|\n/gu, " "));
      continue;
    }
    if (node.nodeType === Node.COMMENT_NODE || node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) fail("UNSUPPORTED_STORAGE_NODE", "Comments and processing instructions are not writable in profile v1.", nodePath);
    if (node.nodeType !== Node.ELEMENT_NODE) fail("UNSUPPORTED_STORAGE_NODE", "The Storage XML contains an unsupported inline node.", nodePath);
    const child = node as Element;
    const tag = storageTag(child, nodePath);
    if (tag === "strong" || tag === "b") {
      requireNoAttributes(child, nodePath);
      result.push({ type: "strong", children: requireInline(parseInlineChildren(child, nodePath), nodePath) });
      continue;
    }
    if (tag === "em" || tag === "i") {
      requireNoAttributes(child, nodePath);
      result.push({ type: "emphasis", children: requireInline(parseInlineChildren(child, nodePath), nodePath) });
      continue;
    }
    if (tag === "span") {
      requireExactAttributes(child, { style: "text-decoration: line-through;" }, nodePath);
      result.push({ type: "strike", children: requireInline(parseInlineChildren(child, nodePath), nodePath) });
      continue;
    }
    if (tag === "del" || tag === "s" || tag === "strike") {
      requireNoAttributes(child, nodePath);
      result.push({ type: "strike", children: requireInline(parseInlineChildren(child, nodePath), nodePath) });
      continue;
    }
    if (tag === "code") {
      requireNoAttributes(child, nodePath);
      result.push({ type: "inlineCode", value: textOnly(child, nodePath) });
      continue;
    }
    if (tag === "br") {
      requireNoAttributes(child, nodePath);
      requireNoChildContent(child, nodePath);
      result.push({ type: "hardBreak" });
      continue;
    }
    if (tag === "a") {
      requireExactAttributeNames(child, ["href"], nodePath);
      const href = child.getAttribute("href");
      if (href === null) fail("UNSAFE_EXTERNAL_LINK", "An external link requires href.", nodePath);
      result.push({ type: "link", destination: validateExternalLink(href, nodePath), children: requireInline(parseInlineChildren(child, nodePath), nodePath) });
      continue;
    }
    fail("UNSUPPORTED_STORAGE_NODE", `Storage inline element <${child.nodeName}> is outside writable profile v1.`, nodePath);
  }
  return result;
}

function parseStorageList(element: Element, path: string, depth: number): ListBlock {
  if (depth > maxListDepth) fail("LIST_NESTING_LIMIT", "List nesting exceeds the profile v1 limit of four levels.", path);
  requireNoAttributes(element, path);
  const ordered = storageTag(element, path) === "ol";
  const items: ListItem[] = [];
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const node = element.childNodes.item(index);
    if (node === null) continue;
    const nodePath = `${path}.items[${items.length}]`;
    if (isWhitespaceNode(node)) continue;
    if (node.nodeType !== Node.ELEMENT_NODE || storageTag(node as Element, nodePath) !== "li") fail("UNSUPPORTED_STORAGE_NODE", "A writable list contains only li elements.", nodePath);
    const item = node as Element;
    requireNoAttributes(item, nodePath);
    const inlineNodes: Node[] = [];
    let nestedList: ListBlock | undefined;
    for (let itemIndex = 0; itemIndex < item.childNodes.length; itemIndex += 1) {
      const child = item.childNodes.item(itemIndex);
      if (child === null) continue;
      if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = storageTag(child as Element, `${nodePath}.children[${itemIndex}]`);
        if (tag === "ul" || tag === "ol") {
          if (nestedList !== undefined || itemIndex !== item.childNodes.length - 1) fail("UNSUPPORTED_STORAGE_NODE", "A list item may end with one nested list only.", nodePath);
          nestedList = parseStorageList(child as Element, `${nodePath}.nestedList`, depth + 1);
          continue;
        }
      }
      inlineNodes.push(child);
    }
    const children = requireInline(parseInlineNodeList(inlineNodes, nodePath), nodePath);
    items.push(nestedList === undefined ? { children } : { children, nestedList });
  }
  if (items.length === 0) fail("INVALID_STORAGE_XML", "A writable list must contain one or more list items.", path);
  return { type: "list", ordered, start: ordered ? 1 : null, items };
}

function parseStorageQuote(element: Element, path: string): BlockQuoteBlock {
  requireNoAttributes(element, path);
  const children: ParagraphBlock[] = [];
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const node = element.childNodes.item(index);
    if (node === null || isWhitespaceNode(node)) continue;
    const nodePath = `${path}.children[${children.length}]`;
    if (node.nodeType !== Node.ELEMENT_NODE || storageTag(node as Element, nodePath) !== "p") fail("UNSUPPORTED_STORAGE_NODE", "A writable block quote contains paragraphs only.", nodePath);
    const paragraph = node as Element;
    children.push({ type: "paragraph", children: requireInline(parseInlineChildren(paragraph, nodePath), nodePath) });
  }
  if (children.length === 0) fail("INVALID_STORAGE_XML", "A writable block quote must contain one or more paragraphs.", path);
  return { type: "blockQuote", children };
}

function parseStorageTable(element: Element, path: string): TableBlock {
  requireNoAttributes(element, path);
  const direct = meaningfulElementChildren(element, path);
  const tbody = direct.length === 1 && storageTag(direct[0]!, `${path}.tbody`) === "tbody"
    ? direct[0]!
    : undefined;
  if (tbody !== undefined) requireNoAttributes(tbody, `${path}.tbody`);
  const rowContainer = tbody === undefined ? direct : meaningfulElementChildren(tbody, `${path}.tbody`);
  if (rowContainer.length < 2) fail("TABLE_SHAPE_UNSUPPORTED", "A writable table requires one header row and one or more body rows.", path);
  const rows = rowContainer.map((row, rowIndex) => parseStorageTableRow(row, `${path}.rows[${rowIndex}]`, rowIndex === 0));
  const width = rows[0]?.cells.length ?? 0;
  if (width === 0 || width > 20 || rows.some((row) => row.cells.length !== width)) fail("TABLE_SHAPE_UNSUPPORTED", "Every writable table row must have the same one-to-twenty column count.", path);
  return { type: "table", header: rows[0]!, rows: rows.slice(1) };
}

function parseStorageTableRow(element: Element, path: string, header: boolean): TableRow {
  if (storageTag(element, path) !== "tr") fail("TABLE_SHAPE_UNSUPPORTED", "A writable table contains tr rows only.", path);
  requireNoAttributes(element, path);
  const expectedTag = header ? "th" : "td";
  const cells: TableCell[] = [];
  for (const child of meaningfulElementChildren(element, path)) {
    const cellPath = `${path}.cells[${cells.length}]`;
    if (storageTag(child, cellPath) !== expectedTag) fail("TABLE_SHAPE_UNSUPPORTED", "Table header and body cells cannot be mixed.", cellPath);
    requireNoAttributes(child, cellPath);
    const children = parseInlineChildren(child, cellPath);
    if (children.some((inline) => inline.type === "hardBreak")) fail("TABLE_SHAPE_UNSUPPORTED", "Table cells cannot contain hard breaks.", cellPath);
    cells.push({ children });
  }
  if (cells.length === 0) fail("TABLE_SHAPE_UNSUPPORTED", "A writable table row must have cells.", path);
  return { cells };
}

function parseInlineNodeList(nodes: readonly Node[], path: string): readonly NormalizedInline[] {
  const holder = { childNodes: nodes };
  const result: NormalizedInline[] = [];
  for (let index = 0; index < holder.childNodes.length; index += 1) {
    const node = holder.childNodes[index];
    if (node === undefined) continue;
    const temporary = parseInlineNode(node, `${path}.children[${index}]`);
    if (temporary.type === "text") appendText(result, temporary.value);
    else result.push(temporary);
  }
  return result;
}

function parseInlineNode(node: Node, path: string): NormalizedInline {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) return { type: "text", value: (node.nodeValue ?? "").replace(/\r\n?|\n/gu, " ") };
  if (node.nodeType !== Node.ELEMENT_NODE) fail("UNSUPPORTED_STORAGE_NODE", "The Storage XML contains an unsupported inline node.", path);
  const holder = node.ownerDocument?.createElement("miku-inline-holder");
  if (holder === undefined) fail("INVALID_STORAGE_XML", "The Storage XML node has no owner document.", path);
  holder.appendChild(node.cloneNode(true));
  const children = parseInlineChildren(holder, path);
  if (children.length !== 1) fail("UNSUPPORTED_STORAGE_NODE", "The Storage XML inline node could not be normalized.", path);
  return children[0]!;
}

function renderBlockStorage(block: NormalizedBlock): string {
  if (block.type === "paragraph") return `<p>${renderInlineStorage(block.children)}</p>`;
  if (block.type === "heading") return `<h${block.level}>${renderInlineStorage(block.children)}</h${block.level}>`;
  if (block.type === "thematicBreak") return "<hr />";
  if (block.type === "list") return renderListStorage(block);
  if (block.type === "blockQuote") return `<blockquote>${block.children.map(renderBlockStorage).join("")}</blockquote>`;
  if (block.type === "codeBlock") return `<pre>${escapeXmlText(block.value)}</pre>`;
  return `<table><tbody><tr>${block.header.cells.map((cell) => `<th>${renderInlineStorage(cell.children)}</th>`).join("")}</tr>${block.rows.map((row) => `<tr>${row.cells.map((cell) => `<td>${renderInlineStorage(cell.children)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function renderListStorage(list: ListBlock): string {
  const tag = list.ordered ? "ol" : "ul";
  return `<${tag}>${list.items.map((item) => `<li>${renderInlineStorage(item.children)}${item.nestedList === undefined ? "" : renderListStorage(item.nestedList)}</li>`).join("")}</${tag}>`;
}

function renderInlineStorage(children: readonly NormalizedInline[]): string {
  return children.map((child) => {
    if (child.type === "text") return escapeXmlText(child.value);
    if (child.type === "strong") return `<strong>${renderInlineStorage(child.children)}</strong>`;
    if (child.type === "emphasis") return `<em>${renderInlineStorage(child.children)}</em>`;
    if (child.type === "strike") return `<span style="text-decoration: line-through;">${renderInlineStorage(child.children)}</span>`;
    if (child.type === "inlineCode") return `<code>${escapeXmlText(child.value)}</code>`;
    if (child.type === "hardBreak") return "<br />";
    if (child.type === "link") return `<a href="${escapeXmlAttribute(child.destination)}">${renderInlineStorage(child.children)}</a>`;
    throw new Error("Unknown normalized inline node.");
  }).join("");
}

function renderBlockMarkdown(block: NormalizedBlock): string {
  if (block.type === "paragraph") return renderInlineMarkdown(block.children);
  if (block.type === "heading") return `${"#".repeat(block.level)} ${renderInlineMarkdown(block.children)}`;
  if (block.type === "thematicBreak") return "---";
  if (block.type === "list") return renderListMarkdown(block, 0);
  if (block.type === "blockQuote") return block.children.map((paragraph) => renderInlineMarkdown(paragraph.children).split("\n").map((line) => `> ${line}`).join("\n")).join("\n>\n");
  if (block.type === "codeBlock") {
    const fence = `\`${"`".repeat(Math.max(2, longestBacktickRun(block.value)))}`;
    return `${fence}\n${block.value}\n${fence}`;
  }
  const header = `| ${block.header.cells.map((cell) => renderInlineMarkdown(cell.children)).join(" | ")} |`;
  const separator = `| ${block.header.cells.map(() => "---").join(" | ")} |`;
  const rows = block.rows.map((row) => `| ${row.cells.map((cell) => renderInlineMarkdown(cell.children)).join(" | ")} |`);
  return [header, separator, ...rows].join("\n");
}

function renderListMarkdown(list: ListBlock, depth: number): string {
  const lines: string[] = [];
  for (let index = 0; index < list.items.length; index += 1) {
    const item = list.items[index]!;
    lines.push(`${"  ".repeat(depth)}${list.ordered ? `${index + 1}.` : "-"} ${renderInlineMarkdown(item.children)}`);
    if (item.nestedList !== undefined) lines.push(renderListMarkdown(item.nestedList, depth + 1));
  }
  return lines.join("\n");
}

function renderInlineMarkdown(children: readonly NormalizedInline[]): string {
  return children.map((child) => {
    if (child.type === "text") return escapeMarkdownText(child.value);
    if (child.type === "strong") return `**${renderInlineMarkdown(child.children)}**`;
    if (child.type === "emphasis") return `*${renderInlineMarkdown(child.children)}*`;
    if (child.type === "strike") return `~~${renderInlineMarkdown(child.children)}~~`;
    if (child.type === "inlineCode") {
      const fence = "`".repeat(Math.max(1, longestBacktickRun(child.value) + 1));
      return `${fence}${child.value}${fence}`;
    }
    if (child.type === "hardBreak") return "\\\n";
    if (child.type === "link") return `[${renderInlineMarkdown(child.children)}](${child.destination})`;
    throw new Error("Unknown normalized inline node.");
  }).join("");
}

function storageTag(element: Element, path: string): string {
  const name = element.nodeName.toLowerCase();
  if (name.includes(":")) fail("UNSUPPORTED_STORAGE_NODE", `Namespaced Storage element <${element.nodeName}> is outside writable profile v1.`, path);
  return name;
}

function requireNoAttributes(element: Element, path: string): void {
  if (element.attributes.length !== 0) fail("UNSUPPORTED_STORAGE_ATTRIBUTE", `Storage element <${element.nodeName}> has unsupported attributes.`, path);
}

function requireExactAttributes(element: Element, expected: Readonly<Record<string, string>>, path: string): void {
  const names = Object.keys(expected);
  requireExactAttributeNames(element, names, path);
  for (const name of names) {
    if (element.getAttribute(name) !== expected[name]) fail("UNSUPPORTED_STORAGE_ATTRIBUTE", `Storage attribute ${name} has an unsupported value.`, path);
  }
}

function requireExactAttributeNames(element: Element, expected: readonly string[], path: string): void {
  if (element.attributes.length !== expected.length) fail("UNSUPPORTED_STORAGE_ATTRIBUTE", `Storage element <${element.nodeName}> has unsupported attributes.`, path);
  for (const name of expected) {
    if (!element.hasAttribute(name)) fail("UNSUPPORTED_STORAGE_ATTRIBUTE", `Storage element <${element.nodeName}> is missing required attribute ${name}.`, path);
  }
}

function requireNoChildContent(element: Element, path: string): void {
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes.item(index);
    if (child !== null && !isWhitespaceNode(child)) fail("UNSUPPORTED_STORAGE_NODE", `Storage element <${element.nodeName}> cannot contain child content.`, path);
  }
}

function textOnly(element: Element, path: string): string {
  let output = "";
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes.item(index);
    if (child === null) continue;
    if (child.nodeType !== Node.TEXT_NODE && child.nodeType !== Node.CDATA_SECTION_NODE) fail("UNSUPPORTED_STORAGE_NODE", `Storage element <${element.nodeName}> cannot contain nested elements.`, path);
    output += child.nodeValue ?? "";
  }
  return output;
}

function meaningfulElementChildren(element: Element, path: string): Element[] {
  const result: Element[] = [];
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes.item(index);
    if (child === null || isWhitespaceNode(child)) continue;
    if (child.nodeType !== Node.ELEMENT_NODE) fail("UNSUPPORTED_STORAGE_NODE", "The Storage XML contains unsupported table content.", path);
    result.push(child as Element);
  }
  return result;
}

function isWhitespaceNode(node: Node): boolean {
  return (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) && (node.nodeValue ?? "").trim().length === 0;
}

function validateExternalLink(value: string, path: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    fail("UNSAFE_EXTERNAL_LINK", "External links must use an absolute HTTPS URL.", path);
  }
  if (parsed.protocol !== "https:" || parsed.hostname.length === 0 || parsed.username.length !== 0 || parsed.password.length !== 0) {
    fail("UNSAFE_EXTERNAL_LINK", "External links must use HTTPS without user information.", path);
  }
  return value;
}

function requireInline(children: readonly NormalizedInline[], path: string): readonly NormalizedInline[] {
  if (children.length === 0) fail("INVALID_MARKDOWN", "Content must not be empty in writable profile v1.", path);
  return children;
}

function appendText(children: NormalizedInline[], value: string): void {
  if (value.length === 0) return;
  const previous = children[children.length - 1];
  if (previous?.type === "text") children[children.length - 1] = { type: "text", value: previous.value + value };
  else children.push({ type: "text", value });
}

function appendInlineChildren(target: NormalizedInline[], source: readonly NormalizedInline[]): void {
  for (const child of source) {
    if (child.type === "text") appendText(target, child.value);
    else target.push(child);
  }
}

function startsBlock(lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? "";
  return isFence(line)
    || isIndentedCode(line)
    || isTableStart(lines, index)
    || /^(#{1,6})[ \t]+/u.test(line)
    || isThematicBreak(line)
    || /^> ?/u.test(line)
    || listMarker(line, 0) !== undefined;
}

function isFence(line: string): boolean {
  return /^\s*(`{3,}|~{3,})/u.test(line);
}

function isIndentedCode(line: string): boolean {
  return line.startsWith("    ");
}

function isThematicBreak(line: string): boolean {
  return /^(?:\s*-\s*){3,}$/u.test(line) || /^(?:\s*\*\s*){3,}$/u.test(line) || /^(?:\s*_\s*){3,}$/u.test(line);
}

function isTableStart(lines: readonly string[], index: number): boolean {
  return isPipeTableLine(lines[index] ?? "") && isPipeTableLine(lines[index + 1] ?? "") && splitTableRow(lines[index + 1] ?? "").every((value) => /^\s*-{3,}\s*$/u.test(value));
}

function isPipeTableLine(line: string): boolean {
  return line.includes("|");
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const body = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const withoutTrailing = body.endsWith("|") ? body.slice(0, -1) : body;
  const values: string[] = [];
  let current = "";
  let escaped = false;
  for (const character of withoutTrailing) {
    if (escaped) {
      current += `\\${character}`;
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (character === "|") {
      values.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  if (escaped) current += "\\";
  values.push(current);
  return values;
}

function listMarker(line: string, indent: number): { readonly ordered: boolean; readonly number: number | undefined; readonly content: string } | undefined {
  const match = new RegExp(`^ {${indent}}(?:([-+*])|([0-9]+)\\.)[ \\t]+(.*)$`, "u").exec(line);
  if (match?.[3] === undefined) return undefined;
  return { ordered: match[2] !== undefined, number: match[2] === undefined ? undefined : Number.parseInt(match[2], 10), content: match[3] };
}

function leadingSpaces(value: string): number {
  return /^ */u.exec(value)?.[0].length ?? 0;
}

function hardBreakLine(line: string): { readonly hard: boolean; readonly value: string } {
  if (/ {2,}$/u.test(line)) return { hard: true, value: line.replace(/ {2,}$/u, "") };
  let backslashes = 0;
  for (let index = line.length - 1; index >= 0 && line[index] === "\\"; index -= 1) backslashes += 1;
  return backslashes % 2 === 1 ? { hard: true, value: line.slice(0, -1) } : { hard: false, value: line };
}

function stripClosingHeadingHashes(value: string): string {
  return value.replace(/[ \t]+#+[ \t]*$/u, "");
}

function findUnescaped(value: string, delimiter: string, start: number): number {
  for (let index = start; index <= value.length - delimiter.length; index += 1) {
    if (value[index] === "\\") {
      index += 1;
      continue;
    }
    if (value.startsWith(delimiter, index)) return index;
  }
  return -1;
}

function backtickRun(value: string, start: number): number {
  let run = 0;
  while (value[start + run] === "`") run += 1;
  return run;
}

function longestBacktickRun(value: string): number {
  return Math.max(0, ...[...value.matchAll(/`+/gu)].map((match) => match[0].length));
}

function normalizeLineEndings(value: string): string {
  return value.replace(/\r\n?/gu, "\n");
}

function unescapeMarkdown(value: string): string {
  return value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/gu, "$1");
}

function escapeMarkdownText(value: string): string {
  return value.replace(/([\\`*_[\]~<>|])/gu, "\\$1");
}

function escapeXmlText(value: string): string {
  return value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
}

function escapeXmlAttribute(value: string): string {
  return escapeXmlText(value).replace(/"/gu, "&quot;");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

class ProfileError extends Error {
  constructor(
    readonly code: ProfileProblem["code"],
    message: string,
    readonly nodePath?: string,
  ) {
    super(message);
  }
}

function fail(code: ProfileProblem["code"], message: string, nodePath?: string): never {
  throw new ProfileError(code, message, nodePath);
}

function toProblem(error: unknown): ProfileProblem {
  if (error instanceof ProfileError) {
    return error.nodePath === undefined ? { code: error.code, message: error.message } : { code: error.code, message: error.message, nodePath: error.nodePath };
  }
  return { code: "INVALID_STORAGE_XML", message: "The Markdown or Storage XML representation could not be normalized." };
}
