import { lstat, readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  articleAttachmentMaximumBytes,
  articleAttachmentMaximumCount,
  articleAttachmentMaximumTotalBytes,
  articleAttachmentManifestVersion,
  articleImageMediaTypeForFilename,
  plannedArticleImageStorageReference,
  type ArticleAttachmentManifestEntry,
  type ArticleImageMediaType,
} from "../../core/markdown/article-attachment-contract.js";
import { articleImportProfileVersion } from "../../core/markdown/article-import-profile.js";
import { sha256 } from "../../core/markdown/markdown-storage-profile.js";

export interface ArticleAttachmentManifest {
  readonly entries: readonly ArticleAttachmentManifestEntry[];
  readonly limits: {
    readonly maximumBytesPerAttachment: number;
    readonly maximumCount: number;
    readonly maximumTotalBytes: number;
  };
  readonly profileVersion: typeof articleImportProfileVersion;
  readonly schemaVersion: typeof articleAttachmentManifestVersion;
  readonly sourceImageCount: number;
}

export interface ArticleAttachmentProblem {
  readonly code:
    | "ARTICLE_ATTACHMENT_COUNT_EXCEEDED"
    | "ARTICLE_ATTACHMENT_FILE_UNAVAILABLE"
    | "ARTICLE_ATTACHMENT_FILENAME_COLLISION"
    | "ARTICLE_ATTACHMENT_MEDIA_TYPE_INVALID"
    | "ARTICLE_ATTACHMENT_MEDIA_TYPE_UNSUPPORTED"
    | "ARTICLE_ATTACHMENT_PATH_UNSAFE"
    | "ARTICLE_ATTACHMENT_REFERENCE_INVALID"
    | "ARTICLE_ATTACHMENT_TOO_LARGE"
    | "ARTICLE_ATTACHMENT_TOTAL_BYTES_EXCEEDED";
  readonly message: string;
  readonly path: string;
}

export interface ArticleAttachmentInspection {
  /**
   * Verified source bytes kept only in memory for a later guarded apply.
   * They are never emitted by the manifest or ordinary diagnostics.
   */
  readonly contents: readonly ArticleAttachmentContent[];
  readonly manifest: ArticleAttachmentManifest;
  readonly problems: readonly ArticleAttachmentProblem[];
}

export interface ArticleAttachmentContent {
  readonly bytes: Uint8Array;
  readonly entry: ArticleAttachmentManifestEntry;
}

export interface ArticleImageCandidateSubstitution {
  readonly attachmentFilename: string;
  readonly normalizedRelativePath: string;
  readonly placeholder: string;
  readonly plannedStorageReference: string;
  readonly sourceLocation: string;
}

export type ArticleImageCandidatePreparation =
  | { readonly ok: true; readonly value: { readonly articleMarkdown: string; readonly substitutions: readonly ArticleImageCandidateSubstitution[] } }
  | { readonly ok: false; readonly problems: readonly ArticleAttachmentProblem[] };

interface ImageReference {
  readonly destination: string;
  readonly path: string;
}

/**
 * Resolve the intentionally small image subset without persisting or exposing
 * bytes in the manifest. Verified bytes remain in memory for a guarded caller.
 */
export async function inspectArticleAttachmentManifest(articleMarkdownPath: string, articleMarkdown: string): Promise<ArticleAttachmentInspection> {
  const references = markdownImageReferences(articleMarkdown);
  const contents: ArticleAttachmentContent[] = [];
  const entries: ArticleAttachmentManifestEntry[] = [];
  const problems: ArticleAttachmentProblem[] = [];
  const sourceLocations = new Map<string, string[]>();
  const filenames = new Map<string, string>();
  const articleDirectory = resolve(dirname(articleMarkdownPath));
  const manifest = (): ArticleAttachmentManifest => ({
    schemaVersion: articleAttachmentManifestVersion,
    profileVersion: articleImportProfileVersion,
    sourceImageCount: references.length,
    limits: {
      maximumBytesPerAttachment: articleAttachmentMaximumBytes,
      maximumCount: articleAttachmentMaximumCount,
      maximumTotalBytes: articleAttachmentMaximumTotalBytes,
    },
    entries,
  });
  if (references.length === 0) return { contents, manifest: manifest(), problems };
  if (references.length > articleAttachmentMaximumCount) {
    return {
      contents,
      manifest: manifest(),
      problems: [problem("ARTICLE_ATTACHMENT_COUNT_EXCEEDED", "The article has more image references than the configured attachment limit.", "$.body.images")],
    };
  }

  try {
    const directoryStat = await lstat(articleDirectory);
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
      return { contents, manifest: manifest(), problems: [problem("ARTICLE_ATTACHMENT_PATH_UNSAFE", "The article directory must be a non-symbolic-link directory.", "$.articleMarkdownPath")] };
    }
  } catch {
    return { contents, manifest: manifest(), problems: [problem("ARTICLE_ATTACHMENT_FILE_UNAVAILABLE", "The article directory could not be inspected.", "$.articleMarkdownPath")] };
  }

  let totalBytes = 0;
  for (const reference of references) {
    const normalized = normalizeRelativePath(reference.destination);
    if (normalized === undefined) {
      problems.push(problem("ARTICLE_ATTACHMENT_PATH_UNSAFE", "Image paths must be relative, slash-separated paths below the article directory.", reference.path));
      continue;
    }
    const alreadySeen = sourceLocations.get(normalized);
    if (alreadySeen !== undefined) {
      alreadySeen.push(reference.path);
      continue;
    }
    sourceLocations.set(normalized, [reference.path]);
    const filePath = resolve(articleDirectory, normalized);
    if (!isBelow(articleDirectory, filePath)) {
      problems.push(problem("ARTICLE_ATTACHMENT_PATH_UNSAFE", "Image paths must stay below the article directory.", reference.path));
      continue;
    }
    const inspected = await inspectRegularFile(articleDirectory, normalized, filePath, reference.path);
    if (inspected.ok === false) {
      problems.push(inspected.problem);
      continue;
    }
    const earlierPath = filenames.get(inspected.value.attachmentFilename);
    if (earlierPath !== undefined && earlierPath !== normalized) {
      problems.push(problem("ARTICLE_ATTACHMENT_FILENAME_COLLISION", "Different image paths must not resolve to the same attachment filename.", reference.path));
      continue;
    }
    if (totalBytes + inspected.value.bytes.length > articleAttachmentMaximumTotalBytes) {
      problems.push(problem("ARTICLE_ATTACHMENT_TOTAL_BYTES_EXCEEDED", "The total attachment bytes exceed the configured limit.", reference.path));
      continue;
    }
    totalBytes += inspected.value.bytes.length;
    filenames.set(inspected.value.attachmentFilename, normalized);
    const entry: ArticleAttachmentManifestEntry = {
      attachmentFilename: inspected.value.attachmentFilename,
      byteLength: inspected.value.bytes.length,
      mediaType: inspected.value.mediaType,
      normalizedRelativePath: normalized,
      plannedStorageReference: plannedArticleImageStorageReference(inspected.value.attachmentFilename),
      sha256: sha256(inspected.value.bytes),
      sourceLocations: sourceLocations.get(normalized) ?? [],
    };
    entries.push(entry);
    contents.push({ entry, bytes: inspected.value.bytes });
  }
  return { contents, manifest: manifest(), problems };
}

/**
 * Convert only standalone image paragraphs to parser-safe markers. Rendering
 * later replaces those exact generated paragraphs with the manifest's Storage
 * reference, so arbitrary Markdown or XML is never interpolated as Storage.
 */
export function prepareArticleImageCandidateMarkdown(
  articleMarkdown: string,
  entries: readonly ArticleAttachmentManifestEntry[],
  seed: string,
): ArticleImageCandidatePreparation {
  const normalized = normalizeArticleMarkdown(articleMarkdown);
  const references = markdownImageReferences(normalized);
  if (references.length === 0) return { ok: true, value: { articleMarkdown: normalized, substitutions: [] } };
  const entryByPath = new Map(entries.map((entry) => [entry.normalizedRelativePath, entry]));
  const bodyOffset = articleBodyOffset(normalized);
  const prefix = normalized.slice(0, bodyOffset);
  const lines = normalized.slice(bodyOffset).split("\n");
  const substitutions: ArticleImageCandidateSubstitution[] = [];
  const problems: ArticleAttachmentProblem[] = [];
  let fence: "`" | "~" | undefined;
  let imageIndex = 0;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? "";
    const fenceMarker = fencedCodeMarker(line);
    if (fence !== undefined) {
      if (fenceMarker === fence) fence = undefined;
      continue;
    }
    if (fenceMarker !== undefined) {
      fence = fenceMarker;
      continue;
    }
    const exact = /^!\[[^\]\r\n]*\]\(([^()\r\n]*)\)$/u.exec(line);
    if (exact?.[1] === undefined) continue;
    const path = `$.body.images[${imageIndex}]`;
    imageIndex += 1;
    const normalizedPath = normalizeRelativePath(exact[1]);
    const entry = normalizedPath === undefined ? undefined : entryByPath.get(normalizedPath);
    if (entry === undefined) {
      problems.push(problem("ARTICLE_ATTACHMENT_REFERENCE_INVALID", "The standalone image paragraph does not match a reviewed attachment manifest entry.", path));
      continue;
    }
    const placeholder = `miku-confluence-attachment-${sha256(`${seed}\u0000${path}`).slice(0, 24)}`;
    if (normalized.includes(placeholder)) {
      problems.push(problem("ARTICLE_ATTACHMENT_REFERENCE_INVALID", "The article collides with a reserved attachment conversion marker.", path));
      continue;
    }
    lines[lineIndex] = placeholder;
    substitutions.push({
      attachmentFilename: entry.attachmentFilename,
      normalizedRelativePath: entry.normalizedRelativePath,
      placeholder,
      plannedStorageReference: entry.plannedStorageReference,
      sourceLocation: path,
    });
  }
  if (problems.length > 0 || substitutions.length !== references.length) {
    return { ok: false, problems: problems.length > 0 ? problems : [problem("ARTICLE_ATTACHMENT_REFERENCE_INVALID", "The image candidate did not account for every reviewed image reference.", "$.body.images")] };
  }
  return { ok: true, value: { articleMarkdown: `${prefix}${lines.join("\n")}`, substitutions } };
}

export function renderArticleImageCandidateStorage(
  candidateStorage: string,
  substitutions: readonly ArticleImageCandidateSubstitution[],
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly problem: ArticleAttachmentProblem } {
  let rendered = candidateStorage;
  for (const substitution of substitutions) {
    const paragraph = `<p>${substitution.placeholder}</p>`;
    const occurrences = rendered.split(paragraph).length - 1;
    if (occurrences !== 1) {
      return { ok: false, problem: problem("ARTICLE_ATTACHMENT_REFERENCE_INVALID", "The generated article candidate did not preserve an exact standalone image placeholder paragraph.", substitution.sourceLocation) };
    }
    rendered = rendered.replace(paragraph, substitution.plannedStorageReference);
  }
  return { ok: true, value: rendered };
}

async function inspectRegularFile(
  articleDirectory: string,
  normalizedPath: string,
  filePath: string,
  sourcePath: string,
): Promise<{ readonly ok: true; readonly value: { readonly attachmentFilename: string; readonly bytes: Uint8Array; readonly mediaType: ArticleImageMediaType } } | { readonly ok: false; readonly problem: ArticleAttachmentProblem }> {
  const components = normalizedPath.split("/");
  let current = articleDirectory;
  try {
    for (const component of components) {
      current = join(current, component);
      const stat = await lstat(current);
      if (stat.isSymbolicLink()) return { ok: false, problem: problem("ARTICLE_ATTACHMENT_PATH_UNSAFE", "Image paths must not traverse symbolic links.", sourcePath) };
    }
    const stat = await lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return { ok: false, problem: problem("ARTICLE_ATTACHMENT_FILE_UNAVAILABLE", "An image reference must name a regular non-symbolic-link file.", sourcePath) };
    if (stat.size > articleAttachmentMaximumBytes) return { ok: false, problem: problem("ARTICLE_ATTACHMENT_TOO_LARGE", "An image file exceeds the configured attachment byte limit.", sourcePath) };
    const attachmentFilename = basename(normalizedPath);
    if (!validAttachmentFilename(attachmentFilename)) return { ok: false, problem: problem("ARTICLE_ATTACHMENT_REFERENCE_INVALID", "An image filename is not valid for the attachment contract.", sourcePath) };
    const mediaType = articleImageMediaTypeForFilename(attachmentFilename);
    if (mediaType === undefined) return { ok: false, problem: problem("ARTICLE_ATTACHMENT_MEDIA_TYPE_UNSUPPORTED", "Image files must use a supported image filename extension.", sourcePath) };
    const bytes = await readFile(filePath);
    if (bytes.length !== stat.size || !hasExpectedSignature(bytes, mediaType)) return { ok: false, problem: problem("ARTICLE_ATTACHMENT_MEDIA_TYPE_INVALID", "The image bytes do not match the declared filename media type.", sourcePath) };
    return { ok: true, value: { attachmentFilename, bytes, mediaType } };
  } catch {
    return { ok: false, problem: problem("ARTICLE_ATTACHMENT_FILE_UNAVAILABLE", "An image file could not be read safely.", sourcePath) };
  }
}

function markdownImageReferences(markdown: string): readonly ImageReference[] {
  const body = articleBody(markdown);
  const references: ImageReference[] = [];
  let fence: "`" | "~" | undefined;
  for (const line of body.split("\n")) {
    const fenceMarker = fencedCodeMarker(line);
    if (fence !== undefined) {
      if (fenceMarker === fence) fence = undefined;
      continue;
    }
    if (fenceMarker !== undefined) {
      fence = fenceMarker;
      continue;
    }
    const match = /^!\[[^\]\r\n]*\]\(([^()\r\n]*)\)$/u.exec(line);
    if (match?.[1] !== undefined) references.push({ destination: match[1], path: `$.body.images[${references.length}]` });
  }
  return references;
}

function articleBody(markdown: string): string {
  const normalized = normalizeArticleMarkdown(markdown);
  return normalized.slice(articleBodyOffset(normalized));
}

function articleBodyOffset(normalized: string): number {
  if (!normalized.startsWith("---\n")) return 0;
  const closing = normalized.indexOf("\n---\n", 4);
  return closing < 0 ? 0 : closing + "\n---\n".length;
}

function normalizeArticleMarkdown(markdown: string): string {
  return markdown.replace(/\r\n?/gu, "\n").replace(/^\uFEFF/u, "");
}

function fencedCodeMarker(line: string): "`" | "~" | undefined {
  const marker = /^[ \t]{0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
  if (marker === undefined) return undefined;
  return marker.startsWith("`") ? "`" : "~";
}

function normalizeRelativePath(destination: string): string | undefined {
  if (destination.length === 0 || destination !== destination.trim() || destination.includes("\\") || destination.includes("?") || destination.includes("#") || isAbsolute(destination) || /^[A-Za-z]:/u.test(destination)) return undefined;
  const components = destination.split("/");
  if (components.some((component) => component.length === 0 || component === "." || component === "..")) return undefined;
  return components.join("/");
}

function isBelow(directory: string, filePath: string): boolean {
  const path = relative(directory, filePath);
  return path.length > 0 && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function validAttachmentFilename(filename: string): boolean {
  return filename.length > 0 && new TextEncoder().encode(filename).length <= 255 && !/[\u0000-\u001f\u007f]/u.test(filename);
}

function hasExpectedSignature(bytes: Uint8Array, mediaType: ArticleImageMediaType): boolean {
  switch (mediaType) {
    case "image/png": return bytes.length >= 8 && bytes.slice(0, 8).every((value, index) => value === [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a][index]);
    case "image/jpeg": return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/gif": return bytes.length >= 6 && (new TextDecoder().decode(bytes.slice(0, 6)) === "GIF87a" || new TextDecoder().decode(bytes.slice(0, 6)) === "GIF89a");
    case "image/webp": return bytes.length >= 12 && new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP";
  }
}

function problem(code: ArticleAttachmentProblem["code"], message: string, path: string): ArticleAttachmentProblem {
  return { code, message, path };
}
