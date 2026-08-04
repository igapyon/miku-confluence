import { DOMParser, Node, XMLSerializer, type Element } from "@xmldom/xmldom";
import type { Diagnostic } from "../types.js";

export interface MarkdownAttachmentReference {
  readonly attachmentId: string;
  readonly contentPath: string;
}

export interface StorageToMarkdownOptions {
  readonly attachmentsByPageId: ReadonlyMap<string, ReadonlyMap<string, MarkdownAttachmentReference | undefined>>;
  readonly pageId: string;
  readonly pageIds: ReadonlySet<string>;
}

export interface StorageToMarkdownResult {
  readonly annotations: readonly StorageAnnotation[];
  readonly diagnostics: readonly Diagnostic[];
  readonly markdown: string;
  readonly opaqueBlocks: readonly StorageOpaqueBlock[];
  readonly renderedBlocks: readonly StorageRenderedBlock[];
}

export interface StorageRenderedBlock {
  readonly markdown: string;
  readonly nodeName: string;
  readonly storagePath: string;
  readonly storageSubtree: string;
}

export interface StorageAnnotation {
  readonly nodeName: string;
  readonly opaqueIdentifiers?: Readonly<Record<string, string>>;
  readonly presentation?: Readonly<Record<string, string>>;
  readonly storagePath: string;
}

/** A top-level Storage fragment rendered as a compact, read-only extension. */
export interface StorageOpaqueBlock {
  readonly kind: "complex-table" | "storage-node" | "structured-macro";
  readonly label: string;
  readonly placeholder: string;
  readonly storagePath: string;
  readonly storageSubtree: string;
}

interface RenderContext extends StorageToMarkdownOptions {
  readonly annotations: StorageAnnotation[];
  readonly diagnostics: Diagnostic[];
  readonly fallbackNodes: Set<Node>;
  readonly opaqueBlocks: StorageOpaqueBlock[];
}

const serializer = new XMLSerializer();

export function convertStorageToMarkdown(storage: string, options: StorageToMarkdownOptions): StorageToMarkdownResult {
  const diagnostics: Diagnostic[] = [];
  const document = parseStorageFragment(storage);
  const root = document.documentElement;
  if (root === null) throw new Error("The storage body could not be parsed as XML.");
  const context: RenderContext = { ...options, annotations: [], diagnostics, fallbackNodes: new Set<Node>(), opaqueBlocks: [] };
  const renderedBlocks: StorageRenderedBlock[] = [];
  let rendered = "";
  for (let index = 0; index < root.childNodes.length; index += 1) {
    const child = root.childNodes.item(index);
    if (child === null) continue;
    const storagePath = `$.children[${index}]`;
    const markdown = renderNode(child, context, "block", storagePath);
    rendered += markdown;
    if (child.nodeType === Node.ELEMENT_NODE && markdown.trim().length > 0) {
      const element = child as Element;
      renderedBlocks.push({
        storagePath,
        nodeName: element.nodeName,
        storageSubtree: serializer.serializeToString(element),
        markdown,
      });
    }
  }
  const markdown = normalizeMarkdown(rendered);
  return { markdown, diagnostics, annotations: context.annotations, opaqueBlocks: context.opaqueBlocks, renderedBlocks };
}

function parseStorageFragment(storage: string) {
  const parser = new DOMParser({
    locator: false,
    onError(level, message) {
      if (level === "warning") return;
      throw new Error(`Invalid Confluence storage XML: ${message}`);
    },
  });
  return parser.parseFromString(
    `<miku-root xmlns:ac="http://atlassian.com/content" xmlns:ri="http://atlassian.com/resource/identifier">${storage}</miku-root>`,
    "application/xml",
  );
}

function renderChildren(element: Element, context: RenderContext, mode: "block" | "inline", storagePath: string): string {
  let output = "";
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes.item(index);
    if (child !== null) output += renderNode(child, context, mode, `${storagePath}.children[${index}]`);
  }
  return output;
}

function renderNode(node: Node, context: RenderContext, mode: "block" | "inline", storagePath: string): string {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
    return escapeMarkdownText(node.nodeValue ?? "");
  }
  if (node.nodeType === Node.COMMENT_NODE || node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) return "";
  if (node.nodeType !== Node.ELEMENT_NODE) return "";

  const element = node as Element;
  const tag = element.nodeName.toLowerCase();
  collectStorageAnnotation(element, context, storagePath);
  if (tag === "p") return `${renderChildren(element, context, "inline", storagePath)}\n\n`;
  if (/^h[1-6]$/u.test(tag)) {
    const level = Number.parseInt(tag.slice(1), 10);
    return `${"#".repeat(level)} ${renderChildren(element, context, "inline", storagePath).trim()}\n\n`;
  }
  if (tag === "br") return "  \n";
  if (tag === "hr") return "---\n\n";
  if (tag === "strong" || tag === "b") return wrap("**", renderChildren(element, context, "inline", storagePath));
  if (tag === "em" || tag === "i") return wrap("*", renderChildren(element, context, "inline", storagePath));
  if (tag === "del" || tag === "s" || tag === "strike") return wrap("~~", renderChildren(element, context, "inline", storagePath));
  if (tag === "code") return inlineCode(element.textContent ?? "");
  if (tag === "pre") return fencedCode(element.textContent ?? "");
  if (tag === "blockquote") return blockQuote(renderChildren(element, context, "block", storagePath));
  if (tag === "ul" || tag === "ol") return renderList(element, context, tag === "ol", 0, storagePath);
  if (tag === "a") return htmlLink(element, context, storagePath);
  if (tag === "img") return htmlImage(element, context);
  if (tag === "ac:link") return confluenceLink(element, context, storagePath);
  if (tag === "ac:image") return confluenceImage(element, context, storagePath);
  if (tag === "span" || tag === "div" || tag === "section" || tag === "article" || tag === "body") {
    const rendered = renderChildren(element, context, mode, storagePath);
    return tag === "div" || tag === "section" || tag === "article" || tag === "body" ? `${rendered}\n` : rendered;
  }
  return storageFallback(element, context, storagePath);
}

function renderList(element: Element, context: RenderContext, ordered: boolean, depth: number, storagePath: string): string {
  const lines: string[] = [];
  let ordinal = 1;
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes.item(index);
    if (child === null || child.nodeType !== Node.ELEMENT_NODE || (child as Element).nodeName.toLowerCase() !== "li") continue;
    const item = child as Element;
    let body = "";
    let nested = "";
    for (let childIndex = 0; childIndex < item.childNodes.length; childIndex += 1) {
      const itemChild = item.childNodes.item(childIndex);
      if (itemChild === null) continue;
      if (itemChild.nodeType === Node.ELEMENT_NODE) {
        const itemTag = (itemChild as Element).nodeName.toLowerCase();
        if (itemTag === "ul" || itemTag === "ol") {
          nested += renderList(itemChild as Element, context, itemTag === "ol", depth + 1, `${storagePath}.children[${childIndex}]`).trimEnd();
          continue;
        }
      }
      body += renderNode(itemChild, context, "inline", `${storagePath}.children[${childIndex}]`);
    }
    const marker = ordered ? `${ordinal}. ` : "- ";
    lines.push(`${"  ".repeat(depth)}${marker}${body.trim()}`);
    if (nested.length > 0) lines.push(nested);
    ordinal += 1;
  }
  return lines.length === 0 ? "" : `${lines.join("\n")}\n\n`;
}

function htmlLink(element: Element, context: RenderContext, storagePath: string): string {
  const label = renderChildren(element, context, "inline", storagePath).trim() || element.getAttribute("href") || "link";
  const href = element.getAttribute("href");
  if (href === null || href.length === 0) return label;
  return `[${label}](${escapeMarkdownDestination(href)})`;
}

function htmlImage(element: Element, context: RenderContext): string {
  const source = element.getAttribute("src");
  const alt = element.getAttribute("alt") ?? "image";
  if (source === null || source.length === 0) return alt;
  return `![${escapeMarkdownText(alt)}](${escapeMarkdownDestination(source)})`;
}

function confluenceLink(element: Element, context: RenderContext, storagePath: string): string {
  const page = findDescendant(element, "ri:page");
  const attachment = findDescendant(element, "ri:attachment");
  const body = findDescendant(element, "ac:link-body");
  const label = (body === undefined ? "" : renderChildren(body, context, "inline", storagePath)).trim();
  if (attachment !== undefined) {
    const filename = attribute(attachment, "ri:filename", "filename");
    const attachmentPage = findDescendant(element, "ri:page");
    const attachmentPageId = attachmentPage === undefined
      ? context.pageId
      : attribute(attachmentPage, "ri:content-id", "content-id") ?? context.pageId;
    if (filename !== undefined) {
      const target = resolveAttachment(attachmentPageId, filename, context);
      return `[${label || filename}](${target})`;
    }
  }
  if (page !== undefined) {
    const pageId = attribute(page, "ri:content-id", "content-id");
    if (pageId !== undefined && /^[0-9]+$/u.test(pageId)) {
      const target = context.pageIds.has(pageId) ? `../${pageId}/page.md` : unresolvedPageTarget(pageId, context);
      return `[${label || pageId}](${target})`;
    }
  }
  return storageFallback(element, context, storagePath);
}

function confluenceImage(element: Element, context: RenderContext, storagePath: string): string {
  const attachment = findDescendant(element, "ri:attachment");
  if (attachment === undefined) return storageFallback(element, context, storagePath);
  const filename = attribute(attachment, "ri:filename", "filename");
  const page = findDescendant(element, "ri:page");
  const attachmentPageId = page === undefined
    ? context.pageId
    : attribute(page, "ri:content-id", "content-id") ?? context.pageId;
  if (filename === undefined) return storageFallback(element, context, storagePath);
  return `![${escapeMarkdownText(filename)}](${resolveAttachment(attachmentPageId, filename, context)})`;
}

function resolveAttachment(pageId: string, filename: string, context: RenderContext): string {
  const attachment = context.attachmentsByPageId.get(pageId)?.get(filename);
  if (attachment !== undefined) {
    return pageId === context.pageId
      ? `attachments/${attachment.attachmentId}/${attachment.contentPath}`
      : `../${pageId}/attachments/${attachment.attachmentId}/${attachment.contentPath}`;
  }
  context.diagnostics.push({
    severity: "warning",
    code: "UNRESOLVED_ATTACHMENT_REFERENCE",
    message: "A Confluence attachment reference could not be mapped to a copied attachment.",
    operation: "snapshot.export-markdown",
    pageId: context.pageId,
  });
  return `confluence-attachment:${encodeURIComponent(filename)}`;
}

function unresolvedPageTarget(pageId: string, context: RenderContext): string {
  context.diagnostics.push({
    severity: "warning",
    code: "UNRESOLVED_PAGE_REFERENCE",
    message: "A Confluence page reference is outside the converted snapshot.",
    operation: "snapshot.export-markdown",
    pageId: context.pageId,
  });
  return `confluence-page:${pageId}`;
}

function collectStorageAnnotation(element: Element, context: RenderContext, storagePath: string): void {
  const opaqueIdentifiers: Record<string, string> = {};
  for (let index = 0; index < element.attributes.length; index += 1) {
    const attribute = element.attributes.item(index);
    if (attribute === null) continue;
    const name = attribute.nodeName.toLowerCase();
    if (name === "local-id" || name === "ac:local-id" || name === "ac:macro-id") opaqueIdentifiers[attribute.nodeName] = attribute.nodeValue ?? "";
  }

  const presentation: Record<string, string> = {};
  const dataFontSize = element.getAttribute("data-font-size");
  if (dataFontSize !== null && dataFontSize.length > 0) presentation["data-font-size"] = dataFontSize;
  const style = element.getAttribute("style");
  if (style !== null) {
    for (const declaration of style.split(";")) {
      const separator = declaration.indexOf(":");
      if (separator < 1) continue;
      const name = declaration.slice(0, separator).trim().toLowerCase();
      const value = declaration.slice(separator + 1).trim();
      if (value.length > 0 && ["background-color", "color", "font-size", "margin-left", "text-align"].includes(name)) presentation[name] = value;
    }
  }

  const identifierNames = Object.keys(opaqueIdentifiers);
  const presentationNames = Object.keys(presentation);
  if (identifierNames.length === 0 && presentationNames.length === 0) return;
  context.annotations.push({
    nodeName: element.nodeName,
    storagePath,
    ...(identifierNames.length === 0 ? {} : { opaqueIdentifiers }),
    ...(presentationNames.length === 0 ? {} : { presentation }),
  });
  if (presentationNames.length > 0) {
    context.diagnostics.push({
      severity: "warning",
      code: "PRESENTATION_ATTRIBUTE_PRESERVED",
      message: `Confluence presentation attributes (${presentationNames.join(", ")}) were preserved in the page attribute sidecar because Markdown has no equivalent.`,
      operation: "snapshot.export-markdown",
      pageId: context.pageId,
      path: storagePath,
    });
  }
}

function storageFallback(element: Element, context: RenderContext, storagePath: string): string {
  if (!context.fallbackNodes.has(element)) {
    context.fallbackNodes.add(element);
    context.diagnostics.push({
      severity: "warning",
      code: "UNSUPPORTED_STORAGE_NODE",
      message: "A Confluence storage element was preserved as an explicit Markdown fallback or opaque extension.",
      operation: "snapshot.export-markdown",
      pageId: context.pageId,
    });
  }
  const serialized = serializer.serializeToString(element);
  if (/^\$\.children\[[0-9]+\]$/u.test(storagePath)) {
    const placeholder = `__miku_opaque_${context.opaqueBlocks.length + 1}__`;
    const tag = element.nodeName.toLowerCase();
    const kind = tag === "table" ? "complex-table" : tag === "ac:structured-macro" ? "structured-macro" : "storage-node";
    const label = kind === "structured-macro" ? element.getAttribute("ac:name") ?? "macro" : tag;
    context.opaqueBlocks.push({ kind, label, placeholder, storagePath, storageSubtree: serialized });
    return `\`\`\`confluence-extension\nblockKey: "${placeholder}"\nkind: "${kind}"\nlabel: ${JSON.stringify(label)}\n\`\`\`\n\n`;
  }
  const fence = `\`${"`".repeat(Math.max(2, longestBacktickRun(serialized)))}`;
  return `${fence}confluence-storage\n${serialized}\n${fence}\n\n`;
}

function findDescendant(element: Element, name: string): Element | undefined {
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes.item(index);
    if (child === null || child.nodeType !== Node.ELEMENT_NODE) continue;
    const childElement = child as Element;
    if (childElement.nodeName.toLowerCase() === name) return childElement;
    const nested = findDescendant(childElement, name);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

function attribute(element: Element, ...names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = element.getAttribute(name);
    if (value !== null && value.length > 0) return value;
  }
  return undefined;
}

function wrap(marker: string, value: string): string {
  const trimmed = value.trim();
  return trimmed.length === 0 ? "" : `${marker}${trimmed}${marker}`;
}

function inlineCode(value: string): string {
  const fence = `\`${"`".repeat(longestBacktickRun(value))}`;
  return `${fence}${value}${fence}`;
}

function fencedCode(value: string): string {
  const fence = `\`${"`".repeat(Math.max(2, longestBacktickRun(value)))}`;
  return `${fence}\n${value.replace(/\n$/u, "")}\n${fence}\n\n`;
}

function blockQuote(value: string): string {
  const lines = value.trim().split("\n");
  return lines.length === 0 ? "" : `${lines.map((line) => `> ${line}`).join("\n")}\n\n`;
}

function escapeMarkdownText(value: string): string {
  return value.replace(/([\\`*_[\]<>])/gu, "\\$1");
}

function escapeMarkdownDestination(value: string): string {
  return value.replace(/[\\()\s]/gu, (character) => character === " " ? "%20" : `\\${character}`);
}

function longestBacktickRun(value: string): number {
  return Math.max(0, ...[...value.matchAll(/`+/gu)].map((match) => match[0].length));
}

function normalizeMarkdown(value: string): string {
  const lines = value.replace(/[ \t]+\n/gu, "\n").split("\n");
  const normalized: string[] = [];
  let blank = 0;
  for (const line of lines) {
    if (line.trim().length === 0) {
      blank += 1;
      if (blank <= 2) normalized.push("");
      continue;
    }
    blank = 0;
    normalized.push(line.trimEnd());
  }
  return `${normalized.join("\n").trim()}\n`;
}
