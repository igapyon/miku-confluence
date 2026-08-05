import {
  markdownStorageProfileVersion,
  parseWorkingMarkdown,
  renderStorage,
  type NormalizedMarkdownDocument,
  type ProfileProblem,
  sha256,
} from "./markdown-storage-profile.js";
import { prepareTaskListIdentifierProbe } from "./task-list-identifier-characterization.js";

export const articleImportProfileVersion = "miku-confluence.markdown-article-import/v1" as const;

export interface ArticleImportDocument {
  readonly candidateStorage: string;
  readonly metadata: Readonly<Record<string, string>>;
  readonly segments: readonly ArticleContentSegment[];
  readonly taskLists: readonly ArticleTaskList[];
  readonly title: string;
  readonly workingMarkdown: string;
}

export interface ArticleMarkdownSegment {
  readonly document: NormalizedMarkdownDocument;
  readonly kind: "markdown";
  readonly storage: string;
}

export type ArticleContentSegment = ArticleMarkdownSegment | ArticleTaskList;

export interface ArticleTaskList {
  readonly kind: "task-list";
  readonly sourceLineEnd: number;
  readonly sourceLineStart: number;
  readonly storage: string;
  readonly storageFragmentSha256: string;
  readonly taskListId: string;
  readonly tasks: readonly {
    readonly status: "complete" | "incomplete";
    readonly taskId: string;
    readonly taskUuid: string;
  }[];
}

export interface ArticleImportProblem {
  readonly code: "ARTICLE_FRONT_MATTER_INVALID" | "ARTICLE_TITLE_INVALID" | "ARTICLE_CONTENT_UNSUPPORTED";
  readonly message: string;
  readonly path?: string;
}

export type ArticleImportParseResult =
  | { readonly ok: true; readonly value: ArticleImportDocument }
  | { readonly ok: false; readonly problem: ArticleImportProblem };

/**
 * Parse one authored article under the opt-in article-import profile. This is
 * deliberately distinct from snapshot-generated mikuConfluence front matter.
 */
export function parseArticleImportDocument(articleMarkdown: string, taskIdentifierSeed = sha256(articleMarkdown)): ArticleImportParseResult {
  const normalized = articleMarkdown.replace(/\r\n?/gu, "\n").replace(/^\uFEFF/u, "");
  if (!normalized.startsWith("---\n")) return failure("ARTICLE_FRONT_MATTER_INVALID", "The article must begin with one restricted YAML front matter document.", "$.frontMatter");
  const closing = normalized.indexOf("\n---\n", 4);
  if (closing < 0) return failure("ARTICLE_FRONT_MATTER_INVALID", "The article front matter must have one closing delimiter.", "$.frontMatter");
  const parsed = parseFrontMatter(normalized.slice(4, closing));
  if (parsed.ok === false) return parsed;
  const title = parsed.value.title;
  if (title.length === 0 || /[\r\n\0]/u.test(title)) return failure("ARTICLE_TITLE_INVALID", "Front matter title must be a non-empty single-line string.", "$.frontMatter.title");
  const body = normalized.slice(closing + "\n---\n".length);
  const workingMarkdown = `# ${escapeMarkdownTitle(title)}\n\n${body}`;
  const bodyResult = parseArticleBody(body, title, taskIdentifierSeed);
  if (bodyResult.ok === false) return bodyResult;
  return {
    ok: true,
    value: {
      candidateStorage: bodyResult.value.segments.map((segment) => segment.storage).join(""),
      metadata: parsed.value.metadata,
      segments: bodyResult.value.segments,
      taskLists: bodyResult.value.taskLists,
      title,
      workingMarkdown,
    },
  };
}

function parseArticleBody(body: string, title: string, taskIdentifierSeed: string): { readonly ok: true; readonly value: { readonly segments: readonly ArticleContentSegment[]; readonly taskLists: readonly ArticleTaskList[] } } | { readonly ok: false; readonly problem: ArticleImportProblem } {
  const lines = body.split("\n");
  const segments: ArticleContentSegment[] = [];
  const taskLists: ArticleTaskList[] = [];
  let markdownStart = 0;
  let index = 0;
  while (index < lines.length) {
    if (taskItem(lines[index] ?? "") === undefined) {
      index += 1;
      continue;
    }
    const taskStart = index;
    if (taskStart > 0 && (lines[taskStart - 1] ?? "").trim().length !== 0) {
      return failure("ARTICLE_CONTENT_UNSUPPORTED", "A task list must be a separate top-level block preceded by a blank line.", `$.body.lines[${taskStart}]`);
    }
    while (index < lines.length && taskItem(lines[index] ?? "") !== undefined) index += 1;
    if (index < lines.length && (lines[index] ?? "").trim().length !== 0) {
      return failure("ARTICLE_CONTENT_UNSUPPORTED", "A task list must be a separate top-level block without continuations or nested content.", `$.body.lines[${index}]`);
    }
    const markdown = markdownSegment(lines.slice(markdownStart, taskStart).join("\n"), title);
    if (markdown.ok === false) return markdown;
    if (markdown.value !== undefined) segments.push(markdown.value);
    const taskList = taskListSegment(lines.slice(taskStart, index), taskIdentifierSeed, taskLists.length, taskStart);
    if (taskList.ok === false) return taskList;
    taskLists.push(taskList.value);
    segments.push(taskList.value);
    markdownStart = index;
  }
  const trailing = markdownSegment(lines.slice(markdownStart).join("\n"), title);
  if (trailing.ok === false) return trailing;
  if (trailing.value !== undefined) segments.push(trailing.value);
  return { ok: true, value: { segments, taskLists } };
}

function markdownSegment(markdown: string, title: string): { readonly ok: true; readonly value: ArticleMarkdownSegment | undefined } | { readonly ok: false; readonly problem: ArticleImportProblem } {
  if (markdown.trim().length === 0) return { ok: true, value: undefined };
  const document = parseWorkingMarkdown(`# ${escapeMarkdownTitle(title)}\n\n${markdown}`, title);
  if (document.ok === false) return { ok: false, problem: contentProblem(document.problem) };
  if (document.value.blocks.some((block) => block.type === "heading" && block.level === 1)) {
    return failure("ARTICLE_CONTENT_UNSUPPORTED", "The article body must not contain a second level-one heading.", "$.body");
  }
  return { ok: true, value: { kind: "markdown", document: document.value, storage: renderStorage(document.value) } };
}

function taskListSegment(lines: readonly string[], seed: string, taskListIndex: number, sourceStart: number): { readonly ok: true; readonly value: ArticleTaskList } | { readonly ok: false; readonly problem: ArticleImportProblem } {
  const taskListId = uuidFromHash(`${seed}\u0000task-list\u0000${taskListIndex}`);
  const tasks: Array<{ readonly status: "complete" | "incomplete"; readonly taskId: string; readonly taskUuid: string }> = [];
  const serializedTasks: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const item = taskItem(lines[index] ?? "");
    if (item === undefined || !isPlainTaskText(item.text)) {
      return failure("ARTICLE_CONTENT_UNSUPPORTED", "Task-list items support only non-empty plain text in slice 12b.", `$.body.lines[${sourceStart + index}]`);
    }
    const taskId = numericTaskId(`${seed}\u0000task\u0000${taskListIndex}\u0000${index}`);
    const taskUuid = uuidFromHash(`${seed}\u0000task-uuid\u0000${taskListIndex}\u0000${index}`);
    const status = item.complete ? "complete" : "incomplete";
    tasks.push({ status, taskId, taskUuid });
    serializedTasks.push(`<ac:task><ac:task-id>${taskId}</ac:task-id><ac:task-uuid>${taskUuid}</ac:task-uuid><ac:task-status>${status}</ac:task-status><ac:task-body>${escapeXmlText(item.text)}</ac:task-body></ac:task>`);
  }
  const fragment = `<ac:task-list ac:task-list-id="${taskListId}">${serializedTasks.join("")}</ac:task-list>`;
  const validated = prepareTaskListIdentifierProbe("", fragment);
  if (validated.ok === false) return failure("ARTICLE_CONTENT_UNSUPPORTED", "The generated task-list candidate does not satisfy the characterized identifier contract.", `$.body.lines[${sourceStart}]`);
  return {
    ok: true,
    value: {
      kind: "task-list",
      sourceLineStart: sourceStart + 1,
      sourceLineEnd: sourceStart + lines.length,
      storage: validated.value.candidateStorage,
      storageFragmentSha256: validated.value.expected.storageFragmentSha256,
      taskListId,
      tasks,
    },
  };
}

function taskItem(line: string): { readonly complete: boolean; readonly text: string } | undefined {
  const match = /^-[ \t]+\[([ xX])\][ \t]+(.+)$/u.exec(line);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return { complete: match[1].toLowerCase() === "x", text: match[2].trimEnd() };
}

function isPlainTaskText(value: string): boolean {
  return value.trim().length > 0 && !/[\\`*_[\]~<>]/u.test(value);
}

function numericTaskId(seed: string): string {
  return (100000000000000n + BigInt(`0x${sha256(seed).slice(0, 16)}`) % 900000000000000n).toString();
}

function uuidFromHash(seed: string): string {
  const hash = sha256(seed).slice(0, 32);
  const variant = ["8", "9", "a", "b"][Number.parseInt(hash[16] ?? "0", 16) % 4] ?? "8";
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20)}`;
}

function parseFrontMatter(text: string): { readonly ok: true; readonly value: { readonly metadata: Readonly<Record<string, string>>; readonly title: string } } | { readonly ok: false; readonly problem: ArticleImportProblem } {
  const metadata: Record<string, string> = {};
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.length === 0) return failure("ARTICLE_FRONT_MATTER_INVALID", "Blank lines are not allowed in article front matter.", `$.frontMatter[${index}]`);
    if (/^(?:\s|[-?]|[^:]+:\s*(?:[&*!]|<<:))/u.test(line)) return failure("ARTICLE_FRONT_MATTER_INVALID", "Article front matter accepts only top-level scalar mappings without aliases, tags, merge keys, or collections.", `$.frontMatter[${index}]`);
    const match = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.+)$/u.exec(line);
    if (match?.[1] === undefined || match[2] === undefined) return failure("ARTICLE_FRONT_MATTER_INVALID", "Article front matter entries must be non-empty top-level scalar mappings.", `$.frontMatter[${index}]`);
    const key = match[1];
    if (metadata[key] !== undefined) return failure("ARTICLE_FRONT_MATTER_INVALID", "Article front matter keys must be unique.", `$.frontMatter.${key}`);
    const scalar = parseScalar(match[2]);
    if (scalar === undefined) return failure("ARTICLE_FRONT_MATTER_INVALID", "Article front matter values must be unambiguous single-line strings.", `$.frontMatter.${key}`);
    metadata[key] = scalar;
  }
  const title = metadata.title;
  if (title === undefined) return failure("ARTICLE_TITLE_INVALID", "Article front matter must contain title.", "$.frontMatter.title");
  const { title: _title, ...otherMetadata } = metadata;
  return { ok: true, value: { title, metadata: Object.fromEntries(Object.entries(otherMetadata).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) } };
}

function parseScalar(value: string): string | undefined {
  if (value.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === "string" && !/[\r\n\0]/u.test(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  if (value.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/u.test(value)) return undefined;
    const parsed = value.slice(1, -1).replace(/''/gu, "'");
    return /[\r\n\0]/u.test(parsed) ? undefined : parsed;
  }
  if (/^[\[{]|\s#|[:]|[&*!]|<<:/u.test(value) || /[\r\n\0]/u.test(value)) return undefined;
  if (/^(?:true|false|null|~|[-+]?\.?(?:[0-9][0-9_]*(?:\.[0-9_]*)?|\.[0-9_]+)(?:e[-+]?[0-9]+)?|[-+]?\.(?:inf|nan))$/iu.test(value)) return undefined;
  return value.trim();
}

function escapeMarkdownTitle(value: string): string {
  return value.replace(/[\\`*_[\]]/gu, "\\$&");
}

function escapeXmlText(value: string): string {
  return value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
}

function contentFailure(problem: ProfileProblem): ArticleImportParseResult {
  return { ok: false, problem: contentProblem(problem) };
}

function contentProblem(problem: ProfileProblem): ArticleImportProblem {
  return { code: "ARTICLE_CONTENT_UNSUPPORTED", message: problem.message, ...(problem.nodePath === undefined ? {} : { path: problem.nodePath }) };
}

function failure(code: ArticleImportProblem["code"], message: string, path?: string): { readonly ok: false; readonly problem: ArticleImportProblem } {
  return { ok: false, problem: { code, message, ...(path === undefined ? {} : { path }) } };
}

export { markdownStorageProfileVersion };
