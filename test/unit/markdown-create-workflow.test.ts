import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FetchLike } from "../../src/adapters/confluence-v2/http-client.js";
import { prepareMarkdownCreate } from "../../src/adapters/filesystem/markdown-create-prepare.js";
import { parsePrepareMarkdownCreateInput } from "../../src/core/workflows/prepare-markdown-create.js";
import { runApplyMarkdownCreateWorkflow } from "../../src/product.js";

const environment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
  MIKU_CONFLUENCE_ALLOWED_PERMISSIONS: "CREATE",
};

describe("Markdown page create workflows", () => {
  it("requires a single-line immutable title at the public input boundary", () => {
    const parsed = parsePrepareMarkdownCreateInput({
      spaceId: "456",
      parentPageId: "123",
      title: "First line\nSecond line",
      workingMarkdownPath: "working.md",
      outputDirectory: "plan",
    });

    expect(parsed).toMatchObject({ ok: false, diagnostic: { code: "INVALID_INPUT", path: "$.title" } });
  });

  it("prepares an immutable child-page create plan and confirms the created page by re-read", async () => {
    const fixture = await preparedCreate();
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url: String(url), init });
      if (calls.length === 1) return new Response('{"id":"789"}', { status: 200 });
      return pageResponse("789", "<p>Created body.</p>");
    };
    try {
      const plan = JSON.parse(await readFile(join(fixture.plan, "create-plan.json"), "utf8"));
      expect(plan).toMatchObject({
        schemaVersion: "miku-confluence.markdown-create-plan/v1",
        target: { spaceId: "456", parentPageId: "123", title: "Created page", status: "current" },
        request: { operation: "api.v2.createPage", method: "POST" },
        safety: { requiredPermission: "CREATE", confirmation: "plan-digest", automaticRetry: false },
      });
      const result = await apply(fixture, fetch);

      expect(result).toMatchObject({ success: true, result: { outcome: "created", pageId: "789", requestCount: 2, planDigest: fixture.digest } });
      expect(calls.map((call) => [call.init?.method, call.url])).toEqual([
        ["POST", "https://example.atlassian.net/wiki/api/v2/pages"],
        ["GET", "https://example.atlassian.net/wiki/api/v2/pages/789?body-format=storage"],
      ]);
      expect(JSON.parse(String(calls[0]?.init?.body))).toMatchObject({ spaceId: "456", parentId: "123", title: "Created page", body: { representation: "storage", value: "<p>Created body.</p>" } });
      expect(await readFile(fixture.working, "utf8")).toBe("# Created page\n\nCreated body.\n");
      expect(await readFile(join(fixture.attempt, "artifacts", "accepted.storage.xml"), "utf8")).toBe("<p>Created body.</p>");
      expect(JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"))).toMatchObject({ outcome: "created", requestCount: 2, pageId: "789" });
    } finally {
      await fixture.cleanup();
    }
  });

  it("records a postcondition divergence after POST without a second create", async () => {
    const fixture = await preparedCreate();
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      if (calls === 1) return new Response('{"id":"789"}', { status: 200 });
      return pageResponse("789", "<p>Different server content.</p>");
    };
    try {
      const result = await apply(fixture, fetch);

      expect(result).toMatchObject({ success: false, result: { outcome: "unresolved", pageId: "789", requestCount: 2 }, diagnostics: [{ code: "POSTCONDITION_DIVERGENCE" }] });
      expect(calls).toBe(2);
    } finally {
      await fixture.cleanup();
    }
  });

  it("does not retry an uncertain create request", async () => {
    const fixture = await preparedCreate();
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      throw new Error("canary-api-token-value");
    };
    try {
      const result = await apply(fixture, fetch);

      expect(result).toMatchObject({ success: false, result: { outcome: "unresolved", requestCount: 1 }, diagnostics: [{ code: "CREATE_REQUEST_FAILED" }, { code: "NETWORK_ERROR" }] });
      expect(calls).toBe(1);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects plan digest and artifact changes before configuration or POST", async () => {
    const wrong = await preparedCreate();
    const tampered = await preparedCreate();
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls += 1;
      throw new Error("must not fetch");
    };
    try {
      const wrongResult = await runApplyMarkdownCreateWorkflow({
        input: { planDirectory: wrong.plan, expectedPlanDigest: "0".repeat(64), attemptDirectory: wrong.attempt },
        dryRun: false,
        confirmDestructive: true,
        callPermissions: new Set(["CREATE"]),
        environment: {},
        fetch,
      });
      await writeFile(join(tampered.plan, "artifacts", "candidate.storage.xml"), "<p>Tampered.</p>", "utf8");
      const changedResult = await apply(tampered, fetch);

      expect(wrongResult).toMatchObject({ success: false, diagnostics: [{ code: "PLAN_DIGEST_MISMATCH" }] });
      expect(changedResult).toMatchObject({ success: false, diagnostics: [{ code: "PLAN_ARTIFACT_MISMATCH" }] });
      expect(calls).toBe(0);
    } finally {
      await wrong.cleanup();
      await tampered.cleanup();
    }
  });

  it("writes a blocked plan for a title-mismatched Markdown file and requires CREATE confirmation before plan access", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-create-blocked-"));
    const working = join(parent, "working.md");
    const plan = join(parent, "plan");
    try {
      await writeFile(working, "# Different title\n\nBody.\n", "utf8");
      const prepared = await prepareMarkdownCreate({ spaceId: "456", parentPageId: "123", title: "Created page", workingMarkdownPath: working, outputDirectory: plan });
      expect(prepared).toMatchObject({ success: false, result: { action: "blocked", applyEligible: false } });
      const createPlan = JSON.parse(await readFile(join(plan, "create-plan.json"), "utf8"));
      let fetchCalls = 0;
      const noConfirmation = await runApplyMarkdownCreateWorkflow({
        input: { planDirectory: plan, expectedPlanDigest: createPlan.planDigest.value, attemptDirectory: join(parent, "attempt") },
        dryRun: false,
        callPermissions: new Set(["CREATE"]),
        environment: {},
        fetch: async () => { fetchCalls += 1; return new Response("{}", { status: 200 }); },
      });
      expect(noConfirmation).toMatchObject({ success: false, diagnostics: [{ code: "CONFIRMATION_REQUIRED" }] });
      expect(fetchCalls).toBe(0);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });
});

async function preparedCreate() {
  const parent = await mkdtemp(join(tmpdir(), "miku-confluence-create-"));
  const working = join(parent, "working.md");
  const plan = join(parent, "plan");
  const attempt = join(parent, "attempt");
  await writeFile(working, "# Created page\n\nCreated body.\n", "utf8");
  const prepared = await prepareMarkdownCreate({ spaceId: "456", parentPageId: "123", title: "Created page", workingMarkdownPath: working, outputDirectory: plan });
  if (prepared.success !== true || prepared.result === undefined) throw new Error("could not prepare test create plan");
  return { attempt, cleanup: () => rm(parent, { recursive: true, force: true }), digest: prepared.result.planDigest, plan, working };
}

function apply(fixture: Awaited<ReturnType<typeof preparedCreate>>, fetch: FetchLike) {
  return runApplyMarkdownCreateWorkflow({
    input: { planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt },
    dryRun: false,
    confirmDestructive: true,
    callPermissions: new Set(["CREATE"]),
    environment,
    fetch,
  });
}

function pageResponse(id: string, storage: string): Response {
  return new Response(JSON.stringify({ id, status: "current", title: "Created page", version: { number: 1 }, body: { storage: { value: storage } } }), { status: 200 });
}
