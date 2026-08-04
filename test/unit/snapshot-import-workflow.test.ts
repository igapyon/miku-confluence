import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { FetchLike } from "../../src/adapters/confluence-v2/http-client.js";
import { prepareSnapshotImport } from "../../src/adapters/filesystem/snapshot-import-prepare.js";
import { runApplySnapshotImportWorkflow } from "../../src/product.js";

const environment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
  MIKU_CONFLUENCE_ALLOWED_PERMISSIONS: "CREATE",
};

describe("Storage snapshot import workflows", () => {
  it("prepares and creates a complete snapshot subtree in source traversal order", async () => {
    const fixture = await preparedImport();
    const calls: Array<{ readonly body?: Record<string, unknown>; readonly method: string; readonly url: string }> = [];
    const created = new Map<string, { readonly storage: string; readonly title: string }>();
    let nextId = 1000;
    const fetch: FetchLike = async (url, init) => {
      const method = init?.method ?? "GET";
      const requestBody = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as Record<string, unknown>;
      calls.push({ method, url: String(url), ...(requestBody === undefined ? {} : { body: requestBody }) });
      if (method === "POST") {
        const id = String(nextId++);
        const body = requestBody?.body as { value: string };
        created.set(id, { storage: body.value, title: String(requestBody?.title) });
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
      const id = /\/pages\/(\d+)\?/u.exec(String(url))?.[1];
      const page = id === undefined ? undefined : created.get(id);
      if (page === undefined || id === undefined) return new Response("{}", { status: 404 });
      return pageResponse(id, page.title, page.storage);
    };
    try {
      const plan = JSON.parse(await readFile(join(fixture.plan, "snapshot-import-plan.json"), "utf8"));
      expect(plan).toMatchObject({
        schemaVersion: "miku-confluence.snapshot-import-plan/v1",
        source: { rootPageId: "100", snapshotSchemaVersion: "miku-confluence.export/v1" },
        target: { spaceId: "456", parentPageId: "900" },
        assessment: { generation: "complete", applyAction: "create", applyEligible: true, pageCount: 3 },
        safety: { requiredPermission: "CREATE", confirmation: "plan-digest", automaticRetry: false, automaticRollback: false },
      });

      const result = await apply(fixture, fetch);

      expect(result).toMatchObject({ success: true, result: { outcome: "created", createdPageCount: 3, requestCount: 6, planDigest: fixture.digest } });
      expect(calls.map((call) => [call.method, call.url])).toEqual([
        ["POST", "https://example.atlassian.net/wiki/api/v2/pages"],
        ["GET", "https://example.atlassian.net/wiki/api/v2/pages/1000?body-format=storage"],
        ["POST", "https://example.atlassian.net/wiki/api/v2/pages"],
        ["GET", "https://example.atlassian.net/wiki/api/v2/pages/1001?body-format=storage"],
        ["POST", "https://example.atlassian.net/wiki/api/v2/pages"],
        ["GET", "https://example.atlassian.net/wiki/api/v2/pages/1002?body-format=storage"],
      ]);
      expect(calls.filter((call) => call.method === "POST").map((call) => ({ parentId: call.body?.parentId, title: call.body?.title }))).toEqual([
        { parentId: "900", title: "Root" },
        { parentId: "1000", title: "Child" },
        { parentId: "1001", title: "Grandchild" },
      ]);
      expect(JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"))).toMatchObject({ outcome: "created", createdPageCount: 3, requestCount: 6, mapping: { "100": "1000", "101": "1001", "102": "1002" } });
    } finally {
      await fixture.cleanup();
    }
  });

  it("stops after a failed later create and writes a partial attempt without retry", async () => {
    const fixture = await preparedImport();
    let calls = 0;
    const fetch: FetchLike = async (url, init) => {
      calls += 1;
      if (calls === 1) return new Response('{"id":"1000"}', { status: 200 });
      if (calls === 2) return pageResponse("1000", "Root", "<p>root</p>");
      expect(init?.method).toBe("POST");
      expect(String(url)).toBe("https://example.atlassian.net/wiki/api/v2/pages");
      return new Response('{"message":"create failed"}', { status: 500 });
    };
    try {
      const result = await apply(fixture, fetch);
      expect(result).toMatchObject({ success: false, result: { outcome: "partial", createdPageCount: 1, requestCount: 3 } });
      expect(result.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: "CREATE_REQUEST_FAILED", pageId: "101" })]));
      expect(calls).toBe(3);
      expect(JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"))).toMatchObject({ outcome: "partial", createdPageCount: 1, mapping: { "100": "1000" } });
    } finally {
      await fixture.cleanup();
    }
  });

  it("does not read a plan or configuration until CREATE confirmation is supplied", async () => {
    const fixture = await preparedImport();
    let calls = 0;
    try {
      const result = await runApplySnapshotImportWorkflow({
        input: { planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt },
        dryRun: false,
        callPermissions: new Set(["CREATE"]),
        environment: {},
        fetch: async () => { calls += 1; return new Response("{}", { status: 200 }); },
      });
      expect(result).toMatchObject({ success: false, diagnostics: [{ code: "CONFIRMATION_REQUIRED" }] });
      expect(calls).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a changed reviewed source artifact before configuration or POST", async () => {
    const fixture = await preparedImport();
    let calls = 0;
    try {
      await writeFile(join(fixture.plan, "artifacts", "pages", "101", "source.storage.xml"), "<p>tampered</p>", "utf8");
      const result = await runApplySnapshotImportWorkflow({
        input: { planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt },
        dryRun: false,
        confirmDestructive: true,
        callPermissions: new Set(["CREATE"]),
        environment: {},
        fetch: async () => { calls += 1; return new Response("{}", { status: 200 }); },
      });
      expect(result).toMatchObject({ success: false, diagnostics: [{ code: "PLAN_ARTIFACT_MISMATCH" }] });
      expect(calls).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects unsupported attachments before writing an import plan", async () => {
    const fixture = await snapshotFixture();
    await mkdir(join(fixture.snapshot, "pages", "100", "attachments", "200"), { recursive: true });
    await writeFile(join(fixture.snapshot, "pages", "100", "attachments", "200", "attachment.api-v2.json"), "{}\n", "utf8");
    try {
      const result = await prepareSnapshotImport({ snapshotDirectory: fixture.snapshot, sourceRootPageId: "100", targetSpaceId: "456", targetParentPageId: "900", outputDirectory: fixture.plan });
      expect(result).toMatchObject({ success: false, diagnostics: [{ code: "ATTACHMENT_IMPORT_UNSUPPORTED" }] });
      await expect(readFile(join(fixture.plan, "snapshot-import-plan.json"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a snapshot tree with more than one traversal root", async () => {
    const fixture = await snapshotFixture();
    await writeFile(join(fixture.snapshot, "tree.json"), JSON.stringify({
      schemaVersion: "miku-confluence.tree/v1",
      rootPageId: "100",
      nodes: [
        { pageId: "100", traversalParentPageId: null, traversalIndex: 0, depth: 0, artifactStatus: "written", children: [] },
        { pageId: "101", traversalParentPageId: null, traversalIndex: 1, depth: 0, artifactStatus: "written", children: [] },
        { pageId: "102", traversalParentPageId: "101", traversalIndex: 2, depth: 1, artifactStatus: "written", children: [] },
      ],
    }), "utf8");
    try {
      const result = await prepareSnapshotImport({ snapshotDirectory: fixture.snapshot, sourceRootPageId: "100", targetSpaceId: "456", targetParentPageId: "900", outputDirectory: fixture.plan });
      expect(result).toMatchObject({ success: false, diagnostics: [{ code: "SNAPSHOT_INVALID" }] });
    } finally {
      await fixture.cleanup();
    }
  });
});

async function preparedImport() {
  const fixture = await snapshotFixture();
  const prepared = await prepareSnapshotImport({ snapshotDirectory: fixture.snapshot, sourceRootPageId: "100", targetSpaceId: "456", targetParentPageId: "900", outputDirectory: fixture.plan });
  if (prepared.success !== true || prepared.result === undefined) throw new Error("could not prepare snapshot import plan");
  return { ...fixture, digest: prepared.result.planDigest };
}

async function snapshotFixture() {
  const parent = await mkdtemp(join(tmpdir(), "miku-confluence-snapshot-import-"));
  const snapshot = join(parent, "snapshot");
  const plan = join(parent, "plan");
  const attempt = join(parent, "attempt");
  const pages = [
    { id: "100", parent: null, storage: "<p>root</p>", title: "Root" },
    { id: "101", parent: "100", storage: "<p>child</p>", title: "Child" },
    { id: "102", parent: "101", storage: "<p>grandchild</p>", title: "Grandchild" },
  ];
  for (const page of pages) {
    await mkdir(join(snapshot, "pages", page.id), { recursive: true });
    await writeFile(join(snapshot, "pages", page.id, "body.storage.xml"), page.storage, "utf8");
    await writeFile(join(snapshot, "pages", page.id, "page.api-v2.json"), JSON.stringify({ id: page.id, parentId: page.parent, status: "current", title: page.title, version: { number: 1 }, body: { storage: { value: page.storage } } }), "utf8");
  }
  await writeFile(join(snapshot, "export.json"), JSON.stringify({ schemaVersion: "miku-confluence.export/v1", complete: true, rootPageId: "100", api: { openApiSha256: "c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5" } }), "utf8");
  await writeFile(join(snapshot, "tree.json"), JSON.stringify({ schemaVersion: "miku-confluence.tree/v1", rootPageId: "100", nodes: pages.map((page, traversalIndex) => ({ pageId: page.id, traversalParentPageId: page.parent, traversalIndex, depth: traversalIndex, artifactStatus: "written", children: [] })) }), "utf8");
  return { attempt, cleanup: () => rm(parent, { recursive: true, force: true }), plan, snapshot };
}

function apply(fixture: Awaited<ReturnType<typeof preparedImport>>, fetch: FetchLike) {
  return runApplySnapshotImportWorkflow({
    input: { planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt },
    dryRun: false,
    confirmDestructive: true,
    callPermissions: new Set(["CREATE"]),
    environment,
    fetch,
  });
}

function pageResponse(id: string, title: string, storage: string): Response {
  return new Response(JSON.stringify({ id, status: "current", title, version: { number: 1 }, body: { storage: { value: storage } } }), { status: 200 });
}
