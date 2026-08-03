import type { ApiResponseEnvelope, Diagnostic } from "../../core/types.js";

export interface CursorPage {
  readonly currentUrl: URL;
  readonly response: ApiResponseEnvelope;
}

export interface CursorIterationOptions {
  readonly apiBaseUrl: URL;
  readonly collectionPath: string;
  readonly maxCollectionPages: number;
}

export interface CursorIterationComplete<TPage extends CursorPage> {
  readonly complete: true;
  readonly diagnostics: readonly [];
  readonly pages: readonly TPage[];
}

export interface CursorIterationIncomplete<TPage extends CursorPage> {
  readonly complete: false;
  readonly diagnostics: readonly Diagnostic[];
  readonly pages: readonly TPage[];
}

export type CursorIterationResult<TPage extends CursorPage> = CursorIterationComplete<TPage> | CursorIterationIncomplete<TPage>;

export async function collectCursorPages<TPage extends CursorPage>(
  firstPage: TPage,
  fetchNextPage: (nextUrl: URL) => Promise<TPage>,
  options: CursorIterationOptions,
): Promise<CursorIterationResult<TPage>> {
  if (!Number.isInteger(options.maxCollectionPages) || options.maxCollectionPages < 1) {
    return incomplete([firstPage], [{
      severity: "error",
      code: "INVALID_INPUT",
      message: "maxCollectionPages must be an integer greater than zero.",
      path: "$.limits.maxCollectionPages",
    }]);
  }

  const pages: TPage[] = [firstPage];
  const seenUrls = new Set<string>();
  const seenCursors = new Set<string>();
  let currentPage = firstPage;

  while (true) {
    const next = nextPageUrl(currentPage, options);
    if (next.ok === false) return incomplete(pages, [next.diagnostic]);
    if (next.value === undefined) return { complete: true, pages, diagnostics: [] };
    if (pages.length >= options.maxCollectionPages) {
      return incomplete(pages, [{
        severity: "error",
        code: "LIMIT_EXCEEDED",
        message: "The collection page limit was reached before pagination completed.",
      }]);
    }

    const cursor = next.value.searchParams.get("cursor");
    if (seenUrls.has(next.value.toString()) || (cursor !== null && seenCursors.has(cursor))) {
      return incomplete(pages, [{
        severity: "error",
        code: "PAGINATION_CYCLE",
        message: "Confluence pagination repeated a previously seen next link or cursor.",
      }]);
    }
    seenUrls.add(next.value.toString());
    if (cursor !== null) seenCursors.add(cursor);

    try {
      currentPage = await fetchNextPage(next.value);
      pages.push(currentPage);
    } catch {
      return incomplete(pages, [{
        severity: "error",
        code: "NETWORK_ERROR",
        message: "A paginated Confluence API request could not be completed.",
        retryable: true,
      }]);
    }
  }
}

interface NextPageFailure {
  readonly diagnostic: Diagnostic;
  readonly ok: false;
}

interface NextPageSuccess {
  readonly ok: true;
  readonly value: URL | undefined;
}

type NextPageResult = NextPageFailure | NextPageSuccess;

export function nextPageUrl(page: CursorPage, options: Pick<CursorIterationOptions, "apiBaseUrl" | "collectionPath">): NextPageResult {
  const linkValue = nextLinkRelation(page.response.headers.link);
  const bodyValue = nextBodyLink(page.response.body);
  if (linkValue.ok === false) return linkValue;
  if (bodyValue.ok === false) return bodyValue;
  if (linkValue.value === undefined && bodyValue.value === undefined) return { ok: true, value: undefined };

  const resolvedLink = linkValue.value === undefined ? undefined : validateNextUrl(linkValue.value, page.currentUrl, options);
  if (resolvedLink?.ok === false) return resolvedLink;
  const resolvedBody = bodyValue.value === undefined ? undefined : validateNextUrl(bodyValue.value, page.currentUrl, options);
  if (resolvedBody?.ok === false) return resolvedBody;
  if (resolvedLink?.value !== undefined && resolvedBody?.value !== undefined && resolvedLink.value.toString() !== resolvedBody.value.toString()) {
    return invalidPaginationLink();
  }
  return { ok: true, value: resolvedLink?.value ?? resolvedBody?.value };
}

function nextLinkRelation(header: string | undefined): { readonly ok: true; readonly value: string | undefined } | NextPageFailure {
  if (header === undefined) return { ok: true, value: undefined };
  for (const segment of splitLinkHeader(header)) {
    const match = /^\s*<([^>]+)>\s*(.*)$/u.exec(segment);
    if (match === null) return invalidPaginationLink();
    const url = match[1];
    const parameterText = match[2] ?? "";
    const relations = parameterText
      .split(";")
      .map((parameter) => parameter.trim())
      .filter((parameter) => parameter.toLowerCase().startsWith("rel="))
      .flatMap((parameter) => parameter.slice(4).replace(/^"|"$/gu, "").split(/\s+/u));
    if (relations.some((relation) => relation.toLowerCase() === "next")) return { ok: true, value: url };
  }
  return { ok: true, value: undefined };
}

function splitLinkHeader(header: string): readonly string[] {
  const result: string[] = [];
  let current = "";
  let angleDepth = 0;
  for (const character of header) {
    if (character === "<") angleDepth += 1;
    if (character === ">" && angleDepth > 0) angleDepth -= 1;
    if (character === "," && angleDepth === 0) {
      result.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  result.push(current);
  return result;
}

function nextBodyLink(body: unknown): { readonly ok: true; readonly value: string | undefined } | NextPageFailure {
  if (!isRecord(body)) return { ok: true, value: undefined };
  const links = body._links;
  if (!isRecord(links) || links.next === undefined) return { ok: true, value: undefined };
  if (typeof links.next !== "string" || links.next.length === 0) return invalidPaginationLink();
  return { ok: true, value: links.next };
}

function validateNextUrl(value: string, currentUrl: URL, options: Pick<CursorIterationOptions, "apiBaseUrl" | "collectionPath">): NextPageResult {
  let next: URL;
  try {
    next = new URL(value, currentUrl);
  } catch {
    return invalidPaginationLink();
  }
  if (
    next.protocol !== "https:"
    || next.origin !== options.apiBaseUrl.origin
    || next.username.length > 0
    || next.password.length > 0
    || next.pathname !== options.collectionPath
  ) {
    return invalidPaginationLink();
  }
  return { ok: true, value: next };
}

function invalidPaginationLink(): NextPageFailure {
  return {
    ok: false,
    diagnostic: {
      severity: "error",
      code: "INVALID_PAGINATION_LINK",
      message: "Confluence returned an unsafe or invalid pagination next link.",
    },
  };
}

function incomplete<TPage extends CursorPage>(pages: readonly TPage[], diagnostics: readonly Diagnostic[]): CursorIterationIncomplete<TPage> {
  return { complete: false, pages, diagnostics };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
