import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nextPageUrl } from "../../src/adapters/confluence-v2/pagination.js";
import { filesystemSnapshotStorage } from "../../src/adapters/filesystem/snapshot-writer.js";
import { confluenceV2OpenApiSource } from "../../src/generated/confluence-v2-operations.js";
import { parseExportSubtreeInput, runExportSubtree } from "../../src/core/workflows/export-subtree.js";
import type { ApiExecutionEnvelope } from "../../src/core/types.js";
import type { AttachmentDownloaderPort, WorkflowApiCaller } from "../../src/core/workflows/export-subtree.js";

function page(id: string, value: string, parentId: string | null = null): ApiExecutionEnvelope {
  return success("api.v2.getPageById", { id, parentId, body: { storage: { value } } });
}

function success(operation: string, body: unknown): ApiExecutionEnvelope {
  return {
    schemaVersion: 1,
    operation,
    kind: "api",
    success: true,
    api: { version: "v2", operationId: operation.slice("api.v2.".length), method: "GET", pathTemplate: "/test" },
    response: { status: 200, headers: {}, body },
    diagnostics: [],
  };
}

function callerForTree(calls: string[]): WorkflowApiCaller {
  return {
    async call(operation, input) {
      const request = input as { path: { id: string }; query?: { cursor?: string } };
      const id = request.path.id;
      const cursor = request.query?.cursor;
      calls.push(`${operation}:${id}:${cursor ?? ""}`);
      if (operation === "api.v2.getPageById") {
        if (id === "100") return { requestUrl: new URL("https://example.atlassian.net/wiki/api/v2/pages/100?body-format=storage"), envelope: page("100", "<p>root</p>\n") };
        if (id === "200") return { requestUrl: new URL("https://example.atlassian.net/wiki/api/v2/pages/200?body-format=storage"), envelope: page("200", "<p>first</p>", "100") };
        if (id === "300") return { requestUrl: new URL("https://example.atlassian.net/wiki/api/v2/pages/300?body-format=storage"), envelope: page("300", "<p>second</p>", "100") };
        return { requestUrl: new URL("https://example.atlassian.net/wiki/api/v2/pages/400?body-format=storage"), envelope: page("400", "<p>grandchild</p>", "200") };
      }
      const url = new URL(`https://example.atlassian.net/wiki/api/v2/pages/${id}/direct-children${cursor === undefined ? "?limit=250&sort=child-position" : `?cursor=${cursor}&limit=250&sort=child-position`}`);
      if (id === "100") {
        return { requestUrl: url, envelope: success(operation, { results: [
          { id: "300", type: "page", position: 2 },
          { id: "200", type: "page", position: 1 },
          { id: "700", type: "database", position: 3 },
        ] }) };
      }
      if (id === "200" && cursor === undefined) {
        return { requestUrl: url, envelope: success(operation, { results: [{ id: "400", type: "page", position: 0 }], _links: { next: "?cursor=next-200" } }) };
      }
      return { requestUrl: url, envelope: success(operation, { results: [] }) };
    },
  };
}

describe("page.export-subtree", () => {
  it("exports a deterministic breadth-first, page-ID snapshot through the API operation port", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-export-"));
    const outputDirectory = join(parent, "snapshot");
    const calls: string[] = [];
    try {
      const result = await runExportSubtree({ rootPageId: "100", outputDirectory }, {
        apiBaseUrl: new URL("https://example.atlassian.net/wiki/api/v2"),
        apiCaller: callerForTree(calls),
        nextPageUrl,
        openApiSource: confluenceV2OpenApiSource,
        snapshotStorage: filesystemSnapshotStorage,
        now: () => new Date("2026-08-03T00:00:00.000Z"),
      }, false);

      expect(result).toMatchObject({ success: true, result: { complete: true, counts: { pagesDiscovered: 4, pagesWritten: 4, apiRequests: 9, nonPageChildrenObserved: 1 } } });
      expect(calls).toEqual([
        "api.v2.getPageById:100:", "api.v2.getPageDirectChildren:100:",
        "api.v2.getPageById:200:", "api.v2.getPageDirectChildren:200:", "api.v2.getPageDirectChildren:200:next-200",
        "api.v2.getPageById:300:", "api.v2.getPageDirectChildren:300:",
        "api.v2.getPageById:400:", "api.v2.getPageDirectChildren:400:",
      ]);
      const tree = JSON.parse(await readFile(join(outputDirectory, "tree.json"), "utf8")) as { nodes: Array<{ pageId: string; children: string[] }> };
      expect(tree.nodes.map((node) => node.pageId)).toEqual(["100", "200", "300", "400"]);
      expect(tree.nodes[0]?.children).toEqual(["200", "300"]);
      expect(await readFile(join(outputDirectory, "pages", "100", "body.storage.xml"), "utf8")).toBe("<p>root</p>\n");
      const rootDiagnostics = JSON.parse(await readFile(join(outputDirectory, "pages", "100", "diagnostics.json"), "utf8")) as { items: Array<{ code: string }> };
      expect(rootDiagnostics.items.map((item) => item.code)).toEqual(["UNSUPPORTED_CHILD_CONTENT_TYPE"]);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("finalizes a partial snapshot with a cycle diagnostic", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-export-"));
    const outputDirectory = join(parent, "snapshot");
    const apiCaller: WorkflowApiCaller = {
      async call(operation) {
        if (operation === "api.v2.getPageById") return { requestUrl: new URL("https://example.atlassian.net/wiki/api/v2/pages/100"), envelope: page("100", "<p>root</p>") };
        return {
          requestUrl: new URL("https://example.atlassian.net/wiki/api/v2/pages/100/direct-children?limit=250&sort=child-position"),
          envelope: success(operation, { results: [{ id: "100", type: "page", position: 0 }] }),
        };
      },
    };
    try {
      const result = await runExportSubtree({ rootPageId: "100", outputDirectory }, {
        apiBaseUrl: new URL("https://example.atlassian.net/wiki/api/v2"), apiCaller, nextPageUrl, openApiSource: confluenceV2OpenApiSource, snapshotStorage: filesystemSnapshotStorage,
      }, false);
      expect(result).toMatchObject({ success: false, result: { complete: false, counts: { pagesWritten: 1, pagesFailed: 0 } } });
      expect(result.diagnostics.map((item) => item.code)).toContain("PAGE_CYCLE");
      expect(result.diagnostics.map((item) => item.code)).toContain("PARTIAL_SNAPSHOT");
      expect(await readFile(join(outputDirectory, "export.json"), "utf8")).toContain('"complete": false');
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("records duplicate page IDs as an incomplete snapshot without re-fetching the duplicate", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-export-"));
    const outputDirectory = join(parent, "snapshot");
    const calls: string[] = [];
    const apiCaller: WorkflowApiCaller = {
      async call(operation, input) {
        const id = (input as { path: { id: string } }).path.id;
        calls.push(`${operation}:${id}`);
        if (operation === "api.v2.getPageById") {
          return { requestUrl: new URL(`https://example.atlassian.net/wiki/api/v2/pages/${id}`), envelope: page(id, `<p>${id}</p>`, id === "100" ? null : "100") };
        }
        return {
          requestUrl: new URL(`https://example.atlassian.net/wiki/api/v2/pages/${id}/direct-children?limit=250&sort=child-position`),
          envelope: success(operation, { results: id === "100" ? [
            { id: "200", type: "page", childPosition: 0 },
            { id: "200", type: "page", childPosition: 1 },
          ] : [] }),
        };
      },
    };
    try {
      const result = await runExportSubtree({ rootPageId: "100", outputDirectory }, {
        apiBaseUrl: new URL("https://example.atlassian.net/wiki/api/v2"), apiCaller, nextPageUrl, openApiSource: confluenceV2OpenApiSource, snapshotStorage: filesystemSnapshotStorage,
      }, false);
      expect(result).toMatchObject({ success: false, result: { complete: false, counts: { pagesDiscovered: 2, pagesWritten: 2 } } });
      expect(result.diagnostics.map((item) => item.code)).toContain("DUPLICATE_PAGE_ID");
      expect(calls.filter((call) => call === "api.v2.getPageById:200")).toHaveLength(1);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("exports attachment metadata and streamed content in deterministic attachment order", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-export-"));
    const outputDirectory = join(parent, "snapshot");
    const apiCalls: string[] = [];
    const downloadLinks: string[] = [];
    const apiCaller: WorkflowApiCaller = {
      async call(operation, input) {
        const request = input as { path: { id: string }; query?: { cursor?: string } };
        const id = request.path.id;
        const cursor = request.query?.cursor;
        apiCalls.push(`${operation}:${id}:${cursor ?? ""}`);
        if (operation === "api.v2.getPageById") {
          return { requestUrl: new URL("https://example.atlassian.net/wiki/api/v2/pages/100?body-format=storage"), envelope: page("100", "<p>root</p>") };
        }
        if (operation === "api.v2.getPageAttachments") {
          return {
            requestUrl: new URL(`https://example.atlassian.net/wiki/api/v2/pages/100/attachments${cursor === undefined ? "?status=current&sort=created-date&limit=250" : `?cursor=${cursor}&status=current&sort=created-date&limit=250`}`),
            envelope: success(operation, cursor === undefined
              ? { results: [{ id: "att300", createdAt: "2026-01-03T00:00:00.000Z" }, { id: "att200", createdAt: "2026-01-02T00:00:00.000Z" }], _links: { next: "?cursor=attachments-2" } }
              : { results: [{ id: "att400", createdAt: "2026-01-04T00:00:00.000Z" }] }),
          };
        }
        return {
          requestUrl: new URL(`https://example.atlassian.net/wiki/api/v2/attachments/${id}`),
          envelope: success(operation, { id, title: id === "att200" ? "../diagram.PNG" : `${id}.txt`, mediaType: id === "att200" ? "image/png" : "text/plain", downloadLink: `/download/${id}?signed=secret-${id}` }),
        };
      },
    };
    const attachmentDownloader: AttachmentDownloaderPort = {
      async download(downloadLink) {
        downloadLinks.push(downloadLink);
        return { ok: true, body: (async function* (): AsyncIterable<Uint8Array> { yield new TextEncoder().encode(downloadLink.includes("att200") ? "png" : "text"); })() };
      },
    };
    try {
      const result = await runExportSubtree({ rootPageId: "100", outputDirectory, maxDepth: 0, includeAttachments: true }, {
        apiBaseUrl: new URL("https://example.atlassian.net/wiki/api/v2"), apiCaller, attachmentDownloader, nextPageUrl, openApiSource: confluenceV2OpenApiSource, snapshotStorage: filesystemSnapshotStorage,
      }, false);
      expect(result).toMatchObject({ success: true, result: { complete: true, counts: { attachmentsDiscovered: 3, attachmentsWritten: 3, attachmentsFailed: 0, attachmentBytesWritten: 11, apiRequests: 6 } } });
      expect(apiCalls).toEqual([
        "api.v2.getPageById:100:",
        "api.v2.getPageAttachments:100:", "api.v2.getPageAttachments:100:attachments-2",
        "api.v2.getAttachmentById:att200:", "api.v2.getAttachmentById:att300:", "api.v2.getAttachmentById:att400:",
      ]);
      expect(downloadLinks).toEqual(["/download/att200?signed=secret-att200", "/download/att300?signed=secret-att300", "/download/att400?signed=secret-att400"]);
      expect(await readFile(join(outputDirectory, "pages", "100", "attachments", "att200", "content.png"), "utf8")).toBe("png");
      const metadata = await readFile(join(outputDirectory, "pages", "100", "attachments", "att200", "attachment.api-v2.json"), "utf8");
      expect(metadata).toContain("[redacted download link]");
      expect(metadata).not.toContain("signed=secret-att200");
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("finalizes attachment metadata but no binary when a streaming byte limit is exceeded", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-export-"));
    const outputDirectory = join(parent, "snapshot");
    const apiCaller: WorkflowApiCaller = {
      async call(operation, input) {
        const id = (input as { path: { id: string } }).path.id;
        if (operation === "api.v2.getPageById") return { requestUrl: new URL("https://example.atlassian.net/wiki/api/v2/pages/100"), envelope: page("100", "<p>root</p>") };
        if (operation === "api.v2.getPageAttachments") return { requestUrl: new URL("https://example.atlassian.net/wiki/api/v2/pages/100/attachments?limit=250"), envelope: success(operation, { results: [{ id: "att200", createdAt: "2026-01-02T00:00:00.000Z" }] }) };
        return { requestUrl: new URL(`https://example.atlassian.net/wiki/api/v2/attachments/${id}`), envelope: success(operation, { id, title: "large.bin", mediaType: "application/octet-stream", downloadLink: "/download/att200" }) };
      },
    };
    const attachmentDownloader: AttachmentDownloaderPort = {
      async download() { return { ok: true, body: (async function* (): AsyncIterable<Uint8Array> { yield new Uint8Array([1, 2, 3, 4]); })() }; },
    };
    try {
      const result = await runExportSubtree({ rootPageId: "100", outputDirectory, maxDepth: 0, includeAttachments: true, limits: { maxAttachmentBytes: 3 } }, {
        apiBaseUrl: new URL("https://example.atlassian.net/wiki/api/v2"), apiCaller, attachmentDownloader, nextPageUrl, openApiSource: confluenceV2OpenApiSource, snapshotStorage: filesystemSnapshotStorage,
      }, false);
      expect(result).toMatchObject({ success: false, result: { complete: false, counts: { attachmentsDiscovered: 1, attachmentsWritten: 0, attachmentsFailed: 1, attachmentBytesWritten: 0 } } });
      expect(result.diagnostics.map((item) => item.code)).toContain("LIMIT_EXCEEDED");
      await expect(readFile(join(outputDirectory, "pages", "100", "attachments", "att200", "content.bin"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(join(outputDirectory, "pages", "100", "attachments", "att200", "attachment.api-v2.json"), "utf8")).toContain("att200");
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("validates workflow input and dry-runs without an API caller or filesystem output", async () => {
    expect(parseExportSubtreeInput({ rootPageId: "100", outputDirectory: "out", unexpected: true })).toMatchObject({ ok: false, diagnostic: { code: "INVALID_INPUT" } });
    const result = await runExportSubtree({ rootPageId: "100", outputDirectory: "out", maxDepth: 0 }, {
      apiBaseUrl: new URL("https://miku-confluence.invalid/wiki/api/v2"), openApiSource: confluenceV2OpenApiSource,
    }, true);
    expect(result).toMatchObject({ success: true, dryRun: true, plan: { rootPageId: "100", maxDepth: 0 } });
  });

  it("refuses an existing output directory before invoking the API caller", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-export-"));
    const outputDirectory = join(parent, "snapshot");
    let calls = 0;
    await mkdir(outputDirectory);
    try {
      const result = await runExportSubtree({ rootPageId: "100", outputDirectory }, {
        apiBaseUrl: new URL("https://example.atlassian.net/wiki/api/v2"),
        apiCaller: { async call() { calls += 1; throw new Error("must not call"); } },
        nextPageUrl,
        openApiSource: confluenceV2OpenApiSource,
        snapshotStorage: filesystemSnapshotStorage,
      }, false);
      expect(result).toMatchObject({ success: false, diagnostics: [{ code: "OUTPUT_EXISTS" }] });
      expect(calls).toBe(0);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });
});
