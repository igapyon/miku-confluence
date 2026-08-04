import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FetchLike } from "../../src/adapters/confluence-v2/http-client.js";
import { prepareMarkdownUpdateFromSnapshot } from "../../src/adapters/filesystem/markdown-update-prepare.js";
import { runApplyMarkdownUpdateWorkflow } from "../../src/product.js";

const environment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
  MIKU_CONFLUENCE_ALLOWED_PERMISSIONS: "UPDATE",
};

describe("page.apply-markdown-update", () => {
  it("re-reads, sends one guarded PUT, verifies the accepted representation, and preserves working Markdown", async () => {
    const fixture = await preparedUpdate();
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url: String(url), init });
      if (calls.length === 1) return pageResponse("<p>Before.</p>", 1);
      if (calls.length === 2) return new Response('{"id":"100","version":{"number":2}}', { status: 200 });
      return pageResponse("<p>After.</p>", 2);
    };
    try {
      const result = await apply(fixture, fetch);

      expect(result).toMatchObject({ success: true, result: { outcome: "updated", requestCount: 3, planDigest: fixture.digest } });
      expect(calls.map((call) => [call.init?.method, call.url])).toEqual([
        ["GET", "https://example.atlassian.net/wiki/api/v2/pages/100?body-format=storage"],
        ["PUT", "https://example.atlassian.net/wiki/api/v2/pages/100"],
        ["GET", "https://example.atlassian.net/wiki/api/v2/pages/100?body-format=storage"],
      ]);
      expect(JSON.parse(String(calls[1]?.init?.body))).toMatchObject({ id: "100", title: "Page", body: { representation: "storage", value: "<p>After.</p>" }, version: { number: 2 } });
      expect(await readFile(fixture.working, "utf8")).toBe("# Page\n\nAfter.\n");
      expect(await readFile(join(fixture.attempt, "artifacts", "remote-before.storage.xml"), "utf8")).toBe("<p>Before.</p>");
      expect(await readFile(join(fixture.attempt, "artifacts", "accepted.storage.xml"), "utf8")).toBe("<p>After.</p>");
      expect(JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"))).toMatchObject({ outcome: "updated", requestCount: 3 });
    } finally {
      await fixture.cleanup();
    }
  });

  it.each([
    ["version", pageResponse("<p>Before.</p>", 2), "VERSION_CONFLICT"],
    ["storage", pageResponse("<p>Changed elsewhere.</p>", 1), "BASE_STORAGE_CONFLICT"],
  ] as const)("blocks a %s precondition conflict before PUT", async (_kind, response, code) => {
    const fixture = await preparedUpdate();
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      return response;
    };
    try {
      const result = await apply(fixture, fetch);

      expect(result).toMatchObject({ success: false, result: { outcome: "blocked", requestCount: 1 }, diagnostics: [{ code }] });
      expect(calls).toBe(1);
      expect(JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"))).toMatchObject({ outcome: "blocked", requestCount: 1 });
    } finally {
      await fixture.cleanup();
    }
  });

  it("records a divergent accepted representation as unresolved after the postcondition re-read", async () => {
    const fixture = await preparedUpdate();
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      if (calls === 1) return pageResponse("<p>Before.</p>", 1);
      if (calls === 2) return new Response("{}", { status: 200 });
      return pageResponse("<p>Server normalized to different content.</p>", 2);
    };
    try {
      const result = await apply(fixture, fetch);

      expect(result).toMatchObject({ success: false, result: { outcome: "unresolved", requestCount: 3 }, diagnostics: [{ code: "POSTCONDITION_DIVERGENCE" }] });
      expect(calls).toBe(3);
      expect(await readFile(join(fixture.attempt, "artifacts", "accepted.storage.xml"), "utf8")).toContain("Server normalized");
      const attempt = JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"));
      expect(attempt.postcondition.comparisons.candidateToAccepted.materialDifference).toBe(true);
    } finally {
      await fixture.cleanup();
    }
  });

  it("does not retry an uncertain failed PUT", async () => {
    const fixture = await preparedUpdate();
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      if (calls === 1) return pageResponse("<p>Before.</p>", 1);
      throw new Error("canary-api-token-value");
    };
    try {
      const result = await apply(fixture, fetch);

      expect(result).toMatchObject({ success: false, result: { outcome: "unresolved", requestCount: 2 }, diagnostics: [{ code: "UPDATE_REQUEST_FAILED" }, { code: "NETWORK_ERROR" }] });
      expect(calls).toBe(2);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a changed confirmation digest or artifact before configuration or fetch", async () => {
    const wrongDigest = await preparedUpdate();
    const tampered = await preparedUpdate();
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      throw new Error("must not fetch");
    };
    try {
      const wrong = await runApplyMarkdownUpdateWorkflow({
        input: { planDirectory: wrongDigest.plan, expectedPlanDigest: "0".repeat(64), attemptDirectory: wrongDigest.attempt },
        dryRun: false,
        confirmDestructive: true,
        callPermissions: new Set(["UPDATE"]),
        environment: {},
        fetch,
      });
      await writeFile(join(tampered.plan, "artifacts", "candidate.storage.xml"), "<p>Tampered.</p>", "utf8");
      const changed = await apply(tampered, fetch);

      expect(wrong).toMatchObject({ success: false, diagnostics: [{ code: "PLAN_DIGEST_MISMATCH" }] });
      expect(changed).toMatchObject({ success: false, diagnostics: [{ code: "PLAN_ARTIFACT_MISMATCH" }] });
      expect(fetchCalls).toBe(0);
    } finally {
      await wrongDigest.cleanup();
      await tampered.cleanup();
    }
  });

  it("records a no-op without reading configuration or contacting Confluence", async () => {
    const fixture = await preparedUpdate("# Page\n\nBefore.\n");
    let calls = 0;
    try {
      const result = await runApplyMarkdownUpdateWorkflow({
        input: { planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt },
        dryRun: false,
        confirmDestructive: true,
        callPermissions: new Set(["UPDATE"]),
        environment: {},
        fetch: async () => { calls += 1; throw new Error("no-op must not fetch"); },
      });

      expect(result).toMatchObject({ success: true, result: { outcome: "no-op", requestCount: 0 } });
      expect(calls).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });

  it("requires UPDATE and explicit confirmation before plan access or fetch", async () => {
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      return new Response("{}", { status: 200 });
    };
    const noPermission = await runApplyMarkdownUpdateWorkflow({
      input: { planDirectory: "missing", expectedPlanDigest: "a".repeat(64), attemptDirectory: "attempt" },
      dryRun: false,
      confirmDestructive: true,
      callPermissions: new Set(["READ"]),
      environment: {},
      fetch,
    });
    const noConfirmation = await runApplyMarkdownUpdateWorkflow({
      input: { planDirectory: "missing", expectedPlanDigest: "a".repeat(64), attemptDirectory: "attempt" },
      dryRun: false,
      callPermissions: new Set(["UPDATE"]),
      environment: {},
      fetch,
    });

    expect(noPermission).toMatchObject({ success: false, diagnostics: [{ code: "PERMISSION_REQUIRED" }] });
    expect(noConfirmation).toMatchObject({ success: false, diagnostics: [{ code: "CONFIRMATION_REQUIRED" }] });
    expect(fetchCalls).toBe(0);
  });
});

async function preparedUpdate(working = "# Page\n\nAfter.\n") {
  const parent = await mkdtemp(join(tmpdir(), "miku-confluence-apply-"));
  const snapshot = join(parent, "snapshot");
  const plan = join(parent, "plan");
  const attempt = join(parent, "attempt");
  const workingPath = join(parent, "working.md");
  await writeSnapshot(snapshot);
  await writeFile(workingPath, working, "utf8");
  const prepared = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory: snapshot, pageId: "100", workingMarkdownPath: workingPath, outputDirectory: plan });
  if (prepared.success !== true || prepared.result === undefined) throw new Error("could not prepare test update plan");
  return {
    attempt,
    cleanup: () => rm(parent, { recursive: true, force: true }),
    digest: prepared.result.planDigest,
    plan,
    working: workingPath,
  };
}

async function apply(fixture: Awaited<ReturnType<typeof preparedUpdate>>, fetch: FetchLike) {
  return runApplyMarkdownUpdateWorkflow({
    input: { planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt },
    dryRun: false,
    confirmDestructive: true,
    callPermissions: new Set(["UPDATE"]),
    environment,
    fetch,
  });
}

function pageResponse(storage: string, version: number): Response {
  return new Response(JSON.stringify({
    id: "100",
    status: "current",
    title: "Page",
    version: { number: version },
    body: { storage: { value: storage } },
  }), { status: 200 });
}

async function writeSnapshot(directory: string): Promise<void> {
  await mkdir(join(directory, "pages", "100"), { recursive: true });
  await writeFile(join(directory, "export.json"), JSON.stringify({ schemaVersion: "miku-confluence.export/v1", complete: true, api: { openApiSha256: "a".repeat(64) } }), "utf8");
  await writeFile(join(directory, "tree.json"), JSON.stringify({ schemaVersion: "miku-confluence.tree/v1", nodes: [{ pageId: "100", artifactStatus: "written" }] }), "utf8");
  await writeFile(join(directory, "pages", "100", "page.api-v2.json"), JSON.stringify({ id: "100", status: "current", title: "Page", version: { number: 1 }, body: { storage: { value: "<p>Before.</p>" } } }), "utf8");
  await writeFile(join(directory, "pages", "100", "body.storage.xml"), "<p>Before.</p>", "utf8");
}
