import type { AttachmentDownloaderPort } from "../../core/workflows/export-subtree.js";
import type { Diagnostic } from "../../core/types.js";
import type { ConfluenceAccessContext } from "./access-context.js";
import type { FetchLike } from "./http-client.js";

const maximumRedirects = 5;

export class AttachmentDownloadStreamFailure extends Error {
  readonly downloadDiagnosticCode: "NETWORK_ERROR" | "TIMEOUT";

  constructor(code: "NETWORK_ERROR" | "TIMEOUT") {
    super(code === "TIMEOUT" ? "Attachment download timed out." : "Attachment download stream failed.");
    this.downloadDiagnosticCode = code;
    this.name = "AttachmentDownloadStreamFailure";
  }
}

export function createAttachmentDownloader(
  context: ConfluenceAccessContext,
  dependencies: { readonly fetch: FetchLike },
): AttachmentDownloaderPort {
  return {
    download: (downloadLink, timeoutMs) => downloadAttachment(context, dependencies.fetch, downloadLink, timeoutMs),
  };
}

async function downloadAttachment(
  context: ConfluenceAccessContext,
  fetch: FetchLike,
  downloadLink: string,
  timeoutMs: number,
): ReturnType<AttachmentDownloaderPort["download"]> {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 1800000) {
    return { ok: false, diagnostic: { severity: "error", code: "INVALID_INPUT", message: "downloadTimeoutMs must be an integer between 1 and 1800000.", path: "$.limits.downloadTimeoutMs" } };
  }
  const initial = validateInitialDownloadUrl(downloadLink, context.apiBaseUrl);
  if (initial.ok === false) return initial;

  let current = initial.value;
  for (let redirects = 0; redirects <= maximumRedirects; redirects += 1) {
    const responseResult = await fetchDownload(current, context, fetch, timeoutMs);
    if (responseResult.ok === false) return responseResult;
    const response = responseResult.value.response;
    const controller = responseResult.value.controller;
    const timer = responseResult.value.timer;
    if (isRedirect(response.status)) {
      clearTimeout(timer);
      const location = response.headers.get("location");
      if (location === null || redirects === maximumRedirects) return downloadFailure("INVALID_ATTACHMENT_DOWNLOAD_LINK", "The attachment download redirect was invalid or exceeded the redirect limit.");
      const next = validateRedirectUrl(location, current);
      if (next.ok === false) return next;
      current = next.value;
      continue;
    }
    if (!response.ok) {
      clearTimeout(timer);
      return {
        ok: false,
        diagnostic: {
          severity: "error",
          code: "HTTP_ERROR",
          message: "The attachment download request failed.",
          httpStatus: response.status,
          retryable: response.status === 429 || response.status >= 500,
        },
      };
    }
    return { ok: true, body: responseBodyStream(response, controller, timer) };
  }
  return downloadFailure("INVALID_ATTACHMENT_DOWNLOAD_LINK", "The attachment download redirect was invalid or exceeded the redirect limit.");
}

async function fetchDownload(
  url: URL,
  context: ConfluenceAccessContext,
  fetch: FetchLike,
  timeoutMs: number,
): Promise<{ readonly ok: true; readonly value: { readonly controller: AbortController; readonly response: Response; readonly timer: ReturnType<typeof setTimeout> } } | { readonly ok: false; readonly diagnostic: Diagnostic }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = url.origin === context.apiBaseUrl.origin
      ? { accept: "application/octet-stream, */*", authorization: context.authorization }
      : { accept: "application/octet-stream, */*" };
    const response = await fetch(url, { method: "GET", headers, redirect: "manual", signal: controller.signal });
    return { ok: true, value: { response, controller, timer } };
  } catch {
    clearTimeout(timer);
    return {
      ok: false,
      diagnostic: {
        severity: "error",
        code: controller.signal.aborted ? "TIMEOUT" : "NETWORK_ERROR",
        message: controller.signal.aborted ? "The attachment download timed out." : "The attachment download could not be completed.",
        retryable: true,
      },
    };
  }
}

async function* responseBodyStream(response: Response, controller: AbortController, timer: ReturnType<typeof setTimeout>): AsyncIterable<Uint8Array> {
  try {
    if (response.body === null) return;
    for await (const chunk of response.body) yield chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
  } catch {
    throw new AttachmentDownloadStreamFailure(controller.signal.aborted ? "TIMEOUT" : "NETWORK_ERROR");
  } finally {
    clearTimeout(timer);
  }
}

function validateInitialDownloadUrl(value: string, apiBaseUrl: URL): { readonly ok: true; readonly value: URL } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  let url: URL;
  try {
    url = new URL(value, apiBaseUrl.origin);
  } catch {
    return downloadFailure("INVALID_ATTACHMENT_DOWNLOAD_LINK", "The attachment download link was invalid or unsafe.");
  }
  if (url.protocol !== "https:" || url.origin !== apiBaseUrl.origin || url.username.length > 0 || url.password.length > 0) {
    return downloadFailure("INVALID_ATTACHMENT_DOWNLOAD_LINK", "The attachment download link was invalid or unsafe.");
  }
  return { ok: true, value: url };
}

function validateRedirectUrl(value: string, currentUrl: URL): { readonly ok: true; readonly value: URL } | { readonly ok: false; readonly diagnostic: Diagnostic } {
  let url: URL;
  try {
    url = new URL(value, currentUrl);
  } catch {
    return downloadFailure("INVALID_ATTACHMENT_DOWNLOAD_LINK", "The attachment download redirect was invalid or unsafe.");
  }
  if (url.protocol !== "https:" || url.username.length > 0 || url.password.length > 0) {
    return downloadFailure("INVALID_ATTACHMENT_DOWNLOAD_LINK", "The attachment download redirect was invalid or unsafe.");
  }
  return { ok: true, value: url };
}

function downloadFailure(code: string, message: string): { readonly ok: false; readonly diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { severity: "error", code, message } };
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}
