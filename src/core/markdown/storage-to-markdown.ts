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
  readonly diagnostics: readonly Diagnostic[];
  readonly markdown: string;
}

interface RenderContext extends StorageToMarkdownOptions {
  readonly diagnostics: Diagnostic[];
  readonly fallbackNodes: Set<Node>;
}

const serializer = new XMLSerializer();

export function convertStorageToMarkdown(storage: string, options: StorageToMarkdownOptions): StorageToMarkdownResult {
  const diagnostics: Diagnostic[] = [];
  const document = parseStorageFragment(storage);
  const root = document.documentElement;
  if (root === null) throw new Error("The storage body could not be parsed as XML.");
  const context: RenderContext = { ...options, diagnostics, fallbackNodes: new Set<Node>() };
  const markdown = normalizeMarkdown(renderChildren(root, context, "block"));
  return { markdown, diagnostics };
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

function renderChildren(element: Element, context: RenderContext, mode: "block" | "inline"): string {
  let output = "";
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes.item(index);
    if (child !== null) output += renderNode(child, context, mode);
  }
  return output;
}

function renderNode(node: Node, context: RenderContext, mode: "block" | "inline"): string {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
    return escapeMarkdownText(node.nodeValue ?? "");
  }
  if (node.nodeType === Node.COMMENT_NODE || node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) return "";
  if (node.nodeType !== Node.ELEMENT_NODE) return "";

  const element = node as Element;
  const tag = element.nodeName.toLowerCase();
  if (tag === "p") return `${renderChildren(element, context, "inline")}\n\n`;
  if (/^h[1-6]$/u.test(tag)) {
    const level = Number.parseInt(tag.slice(1), 10);
    return `${"#".repeat(level)} ${renderChildren(element, context, "inline").trim()}\n\n`;
  }
  if (tag === "br") return "  \n";
  if (tag === "hr") return "---\n\n";
  if (tag === "strong" || tag === "b") return wrap("**", renderChildren(element, context, "inline"));
  if (tag === "em" || tag === "i") return wrap("*", renderChildren(element, context, "inline"));
  if (tag === "del" || tag === "s" || tag === "strike") return wrap("~~", renderChildren(element, context, "inline"));
  if (tag === "code") return inlineCode(element.textContent ?? "");
  if (tag === "pre") return fencedCode(element.textContent ?? "");
  if (tag === "blockquote") return blockQuote(renderChildren(element, context, "block"));
  if (tag === "ul" || tag === "ol") return renderList(element, context, tag === "ol", 0);
  if (tag === "a") return htmlLink(element, context);
  if (tag === "img") return htmlImage(element, context);
  if (tag === "ac:link") return confluenceLink(element, context);
  if (tag === "ac:image") return confluenceImage(element, context);
  if (tag === "span" || tag === "div" || tag === "section" || tag === "article" || tag === "body") {
    const rendered = renderChildren(element, context, mode);
    return tag === "div" || tag === "section" || tag === "article" || tag === "body" ? `${rendered}\n` : rendered;
  }
  return storageFallback(element, context);
}

function renderList(element: Element, context: RenderContext, ordered: boolean, depth: number): string {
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
          nested += renderList(itemChild as Element, context, itemTag === "ol", depth + 1).trimEnd();
          continue;
        }
      }
      body += renderNode(itemChild, context, "inline");
    }
    const marker = ordered ? `${ordinal}. ` : "- ";
    lines.push(`${"  ".repeat(depth)}${marker}${body.trim()}`);
    if (nested.length > 0) lines.push(nested);
    ordinal += 1;
  }
  return lines.length === 0 ? "" : `${lines.join("\n")}\n\n`;
}

function htmlLink(element: Element, context: RenderContext): string {
  const label = renderChildren(element, context, "inline").trim() || element.getAttribute("href") || "link";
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

function confluenceLink(element: Element, context: RenderContext): string {
  const page = findDescendant(element, "ri:page");
  const attachment = findDescendant(element, "ri:attachment");
  const body = findDescendant(element, "ac:link-body");
  const label = (body === undefined ? "" : renderChildren(body, context, "inline")).trim();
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
  return storageFallback(element, context);
}

function confluenceImage(element: Element, context: RenderContext): string {
  const attachment = findDescendant(element, "ri:attachment");
  if (attachment === undefined) return storageFallback(element, context);
  const filename = attribute(attachment, "ri:filename", "filename");
  const page = findDescendant(element, "ri:page");
  const attachmentPageId = page === undefined
    ? context.pageId
    : attribute(page, "ri:content-id", "content-id") ?? context.pageId;
  if (filename === undefined) return storageFallback(element, context);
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

function storageFallback(element: Element, context: RenderContext): string {
  if (!context.fallbackNodes.has(element)) {
    context.fallbackNodes.add(element);
    context.diagnostics.push({
      severity: "warning",
      code: "UNSUPPORTED_STORAGE_NODE",
      message: "A Confluence storage element was preserved as an explicit Markdown fallback.",
      operation: "snapshot.export-markdown",
      pageId: context.pageId,
    });
  }
  const serialized = serializer.serializeToString(element);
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
