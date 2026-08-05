import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import type { FetchLike } from "../../src/adapters/confluence-v2/http-client.js";
import { main } from "../../src/cli.js";

class StringWritable extends Writable {
  value = "";

  override _write(chunk: Buffer | string, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.value += chunk.toString();
    callback();
  }
}

const environment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
};

function stdinFrom(text: string): Readable {
  return Readable.from([text]);
}

describe("CLI", () => {
  it("returns plain text without configuration for help and version", async () => {
    const versionOut = new StringWritable();
    const versionErr = new StringWritable();
    const versionCode = await main(["node", "miku-confluence", "--version"], stdinFrom(""), versionOut, versionErr);
    expect(versionCode).toBe(0);
    expect(versionOut.value).toBe("0.4.2\n");
    expect(versionErr.value).toBe("");

    const helpOut = new StringWritable();
    const helpErr = new StringWritable();
    const helpCode = await main(["node", "miku-confluence", "--help"], stdinFrom(""), helpOut, helpErr);
    expect(helpCode).toBe(0);
    expect(helpOut.value).toContain("operations describe <operation>");
    expect(helpOut.value).toContain("AI agent quick start:");
    expect(helpOut.value).toContain("--version prints only the semantic version");
    expect(helpErr.value).toBe("");
  });

  it("provides safe discovery help for each command level", async () => {
    const cases: readonly { readonly args: readonly string[]; readonly expected: string }[] = [
      { args: ["config", "--help"], expected: "values-empty .env template" },
      { args: ["config", "init", "--help"], expected: "never reads, loads, or overwrites" },
      { args: ["operations", "--help"], expected: "operations list --summary" },
      { args: ["operations", "list", "--help"], expected: "compact discovery fields" },
      { args: ["operations", "describe", "--help"], expected: "input JSON Schema" },
      { args: ["call", "--help"], expected: "explicit human approval" },
      { args: ["call", "api.v2.getPageById", "--help"], expected: "operations describe <operation>" },
    ];

    for (const entry of cases) {
      const stdout = new StringWritable();
      const stderr = new StringWritable();
      const code = await main(["node", "miku-confluence", ...entry.args], stdinFrom(""), stdout, stderr);
      expect(code).toBe(0);
      expect(stdout.value).toContain(entry.expected);
      expect(stderr.value).toBe("");
    }
  });

  it("writes exactly one JSON catalog document", async () => {
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(["node", "miku-confluence", "operations", "list"], stdinFrom(""), stdout, stderr);

    expect(code).toBe(0);
    expect(stderr.value).toBe("");
    const payload = JSON.parse(stdout.value) as { schemaVersion: number; operations: Array<{ executable: boolean; name: string }> };
    expect(payload.schemaVersion).toBe(1);
    expect(payload.operations.find((entry) => entry.name === "api.v2.getPageById")?.executable).toBe(true);
    expect(payload.operations.find((entry) => entry.name === "page.export-subtree")?.executable).toBe(true);
    expect(payload.operations.find((entry) => entry.name === "snapshot.export-markdown")?.executable).toBe(true);
    expect(stdout.value.endsWith("\n")).toBe(true);
  });

  it("writes a compact JSON catalog for agent discovery", async () => {
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(["node", "miku-confluence", "operations", "list", "--summary"], stdinFrom(""), stdout, stderr);

    expect(code).toBe(0);
    expect(stderr.value).toBe("");
    const payload = JSON.parse(stdout.value) as {
      readonly operations: readonly Record<string, unknown>[];
      readonly schemaVersion: number;
      readonly view: string;
    };
    expect(payload).toMatchObject({ schemaVersion: 1, view: "summary" });
    const exportOperation = payload.operations.find((entry) => entry.name === "page.export-subtree");
    expect(exportOperation).toMatchObject({
      executable: true,
      mutationClass: "read",
      requiredPermission: "READ",
      requiresConfirmation: false,
      supportsDryRun: true,
    });
    expect(exportOperation).not.toHaveProperty("inputSchema");
    expect(exportOperation).not.toHaveProperty("sourceParameters");
  });

  it("dry-runs article create preparation without reading the article or configuration", async () => {
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(
      ["node", "miku-confluence", "call", "article.prepare-confluence-create", "--allow", "READ", "--dry-run"],
      stdinFrom('{"spaceId":"456","parentPageId":"123","articleMarkdownPath":"article.md","outputDirectory":"output"}'),
      stdout,
      stderr,
    );

    expect(code).toBe(0);
    expect(stderr.value).toBe("");
    expect(JSON.parse(stdout.value)).toMatchObject({ operation: "article.prepare-confluence-create", success: true, dryRun: true });
  });

  it("dry-runs public article apply only with both declared mutation permissions", async () => {
    let fetchCalls = 0;
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(
      ["node", "miku-confluence", "call", "article.apply-confluence-create", "--allow", "CREATE,UPDATE", "--dry-run"],
      stdinFrom('{"planDirectory":"workplace/plan","expectedPlanDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","attemptDirectory":"workplace/attempt","articleMarkdownPath":"article.md"}'),
      stdout,
      stderr,
      { environment: {}, fetch: async () => { fetchCalls += 1; throw new Error("article apply dry-run must not fetch"); } },
    );

    expect(code).toBe(0);
    expect(stderr.value).toBe("");
    expect(fetchCalls).toBe(0);
    expect(JSON.parse(stdout.value)).toMatchObject({ operation: "article.apply-confluence-create", success: true, dryRun: true, plan: { planDirectory: "workplace/plan", outputDirectory: "workplace/attempt" } });
  });

  it("creates a values-empty .env template only when absent", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-cli-config-"));
    const envPath = join(directory, ".env");
    try {
      const createdOut = new StringWritable();
      const createdErr = new StringWritable();
      const createdCode = await main(
        ["node", "miku-confluence", "config", "init"],
        stdinFrom(""),
        createdOut,
        createdErr,
        { workingDirectory: directory },
      );

      expect(createdCode).toBe(0);
      expect(createdErr.value).toBe("");
      expect(JSON.parse(createdOut.value)).toMatchObject({ command: "config.init", success: true, created: true, path: ".env" });
      expect(await readFile(envPath, "utf8")).toContain('export MIKU_CONFLUENCE_API_TOKEN=""');
      expect((await stat(envPath)).mode & 0o777).toBe(0o600);

      await writeFile(envPath, "keep this existing file\n", "utf8");
      const existingOut = new StringWritable();
      const existingErr = new StringWritable();
      const existingCode = await main(
        ["node", "miku-confluence", "config", "init"],
        stdinFrom(""),
        existingOut,
        existingErr,
        { workingDirectory: directory },
      );

      expect(existingCode).toBe(0);
      expect(existingErr.value).toBe("");
      expect(JSON.parse(existingOut.value)).toMatchObject({ command: "config.init", success: true, created: false, path: ".env" });
      expect(await readFile(envPath, "utf8")).toBe("keep this existing file\n");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("executes one API request through injected fetch", async () => {
    let fetchCalls = 0;
    const fetch: FetchLike = async (input, init) => {
      fetchCalls += 1;
      expect(String(input)).toBe("https://example.atlassian.net/wiki/api/v2/pages/123?body-format=storage");
      expect(init?.redirect).toBe("manual");
      return new Response('{"id":"123","unknown":true}', { status: 200 });
    };
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(
      ["node", "miku-confluence", "call", "api.v2.getPageById"],
      stdinFrom('{"path":{"id":"123"},"query":{"body-format":"storage"}}'),
      stdout,
      stderr,
      { environment, fetch },
    );

    expect(code).toBe(0);
    expect(fetchCalls).toBe(1);
    expect(stderr.value).toBe("");
    expect(JSON.parse(stdout.value)).toMatchObject({ success: true, response: { body: { id: "123", unknown: true } } });
  });

  it("dry-runs without reading configuration or invoking fetch", async () => {
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      return new Response("{}", { status: 200 });
    };
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(
      ["node", "miku-confluence", "call", "api.v2.getPageById", "--dry-run"],
      stdinFrom('{"path":{"id":"123"},"query":{"body-format":"storage"}}'),
      stdout,
      stderr,
      { environment: {}, fetch },
    );

    expect(code).toBe(0);
    expect(fetchCalls).toBe(0);
    expect(stderr.value).toBe("");
    expect(JSON.parse(stdout.value)).toMatchObject({
      success: true,
      dryRun: true,
      request: { method: "GET", pathTemplate: "/pages/{id}", relativePath: "/wiki/api/v2/pages/123?body-format=storage" },
    });
  });

  it("dry-runs a confirmed-update-shaped request without configuration, fetch, or body disclosure", async () => {
    const candidate = "<p>CLI candidate must not be disclosed.</p>";
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      throw new Error("update dry-run must not invoke fetch");
    };
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(
      ["node", "miku-confluence", "call", "api.v2.updatePage", "--allow", "UPDATE", "--dry-run"],
      stdinFrom(JSON.stringify({
        path: { id: "123" },
        body: {
          id: "123",
          status: "current",
          title: "CLI update",
          body: { representation: "storage", value: candidate },
          version: { number: 2 },
        },
      })),
      stdout,
      stderr,
      { environment: {}, fetch },
    );

    expect(code).toBe(0);
    expect(fetchCalls).toBe(0);
    expect(stderr.value).toBe("");
    expect(stdout.value).not.toContain(candidate);
    expect(JSON.parse(stdout.value)).toMatchObject({
      success: true,
      dryRun: true,
      request: { method: "PUT", requestBody: { contentType: "application/json", schemaValidated: true } },
    });
  });

  it("prepares a Markdown update offline without reading configuration or invoking fetch", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-cli-prepare-"));
    const snapshotDirectory = join(directory, "snapshot");
    const workingMarkdownPath = join(directory, "working.md");
    const outputDirectory = join(directory, "plan");
    await mkdir(join(snapshotDirectory, "pages", "100"), { recursive: true });
    const storage = "<p>Prepared body.</p>";
    await writeFile(join(snapshotDirectory, "export.json"), JSON.stringify({
      schemaVersion: "miku-confluence.export/v1",
      complete: true,
      api: { openApiSha256: "c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5" },
    }), "utf8");
    await writeFile(join(snapshotDirectory, "tree.json"), JSON.stringify({
      schemaVersion: "miku-confluence.tree/v1",
      nodes: [{ pageId: "100", artifactStatus: "written" }],
    }), "utf8");
    await writeFile(join(snapshotDirectory, "pages", "100", "page.api-v2.json"), JSON.stringify({
      id: "100",
      status: "current",
      title: "Prepared page",
      version: { number: 1 },
      body: { storage: { value: storage } },
    }), "utf8");
    await writeFile(join(snapshotDirectory, "pages", "100", "body.storage.xml"), storage, "utf8");
    await writeFile(workingMarkdownPath, "# Prepared page\n\nPrepared body.\n", "utf8");
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      throw new Error("offline workflow must not call fetch");
    };
    try {
      const stdout = new StringWritable();
      const stderr = new StringWritable();
      const code = await main(
        ["node", "miku-confluence", "call", "page.prepare-markdown-update"],
        stdinFrom(JSON.stringify({ snapshotDirectory, pageId: "100", workingMarkdownPath, outputDirectory })),
        stdout,
        stderr,
        { environment: {}, fetch },
      );

      expect(code).toBe(0);
      expect(fetchCalls).toBe(0);
      expect(stderr.value).toBe("");
      expect(JSON.parse(stdout.value)).toMatchObject({ success: true, result: { action: "no-op", outputDirectory } });
      expect(await readFile(join(outputDirectory, "update-plan.json"), "utf8")).toContain("markdown-update-plan/v1");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects invalid API and workflow input without invoking fetch", async () => {
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      return new Response("{}", { status: 200 });
    };
    const invalidOut = new StringWritable();
    const invalidErr = new StringWritable();
    const invalidCode = await main(
      ["node", "miku-confluence", "call", "api.v2.getPageById"],
      stdinFrom('{"path":{"id":"123"},"query":{"unexpected":true}}'),
      invalidOut,
      invalidErr,
      { environment, fetch },
    );
    const plannedOut = new StringWritable();
    const plannedErr = new StringWritable();
    const plannedCode = await main(
      ["node", "miku-confluence", "call", "page.export-subtree"],
      stdinFrom("{}"),
      plannedOut,
      plannedErr,
      { environment: {}, fetch },
    );

    expect(invalidCode).toBe(2);
    expect(JSON.parse(invalidOut.value).diagnostics[0].code).toBe("INVALID_INPUT");
    expect(invalidErr.value).toBe("");
    expect(plannedCode).toBe(2);
    expect(JSON.parse(plannedOut.value).diagnostics[0].code).toBe("INVALID_INPUT");
    expect(plannedErr.value).toBe("");
    expect(fetchCalls).toBe(0);
  });

  it("accepts a file input and enforces the call-level permission boundary", async () => {
    const directory = await mkdtemp(join(tmpdir(), "miku-confluence-cli-"));
    const inputPath = join(directory, "input.json");
    await writeFile(inputPath, '{"path":{"id":"123"}}\n', "utf8");
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      return new Response('{"id":"123"}', { status: 200 });
    };

    try {
      const fileOut = new StringWritable();
      const fileErr = new StringWritable();
      const fileCode = await main(
        ["node", "miku-confluence", "call", "api.v2.getPageById", "--input", inputPath],
        stdinFrom(""),
        fileOut,
        fileErr,
        { environment, fetch },
      );
      const deniedOut = new StringWritable();
      const deniedErr = new StringWritable();
      const deniedCode = await main(
        ["node", "miku-confluence", "call", "api.v2.getPageById", "--allow", "UPDATE"],
        stdinFrom('{"path":{"id":"123"}}'),
        deniedOut,
        deniedErr,
        { environment, fetch },
      );

      expect(fileCode).toBe(0);
      expect(fileErr.value).toBe("");
      expect(JSON.parse(fileOut.value)).toMatchObject({ success: true, response: { body: { id: "123" } } });
      expect(deniedCode).toBe(1);
      expect(deniedErr.value).toBe("");
      expect(JSON.parse(deniedOut.value).diagnostics[0].code).toBe("PERMISSION_REQUIRED");
      expect(fetchCalls).toBe(1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("exports a root-only snapshot through the workflow CLI without direct endpoint construction", async () => {
    const parent = await mkdtemp(join(tmpdir(), "miku-confluence-cli-export-"));
    const outputDirectory = join(parent, "snapshot");
    let fetchCalls = 0;
    const fetch: FetchLike = async (url) => {
      fetchCalls += 1;
      expect(String(url)).toBe("https://example.atlassian.net/wiki/api/v2/pages/100?body-format=storage");
      return new Response('{"id":"100","parentId":null,"body":{"storage":{"value":"<p>root</p>"}}}', { status: 200 });
    };
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    try {
      const code = await main(
        ["node", "miku-confluence", "call", "page.export-subtree"],
        stdinFrom(JSON.stringify({ rootPageId: "100", outputDirectory, maxDepth: 0 })),
        stdout,
        stderr,
        { environment, fetch },
      );
      expect(code).toBe(0);
      expect(stderr.value).toBe("");
      expect(fetchCalls).toBe(1);
      expect(JSON.parse(stdout.value)).toMatchObject({ success: true, result: { complete: true, counts: { pagesWritten: 1, apiRequests: 1 } } });
      expect(await readFile(join(outputDirectory, "pages", "100", "body.storage.xml"), "utf8")).toBe("<p>root</p>");
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("dry-runs the offline Markdown workflow without configuration or fetch", async () => {
    let fetchCalls = 0;
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(
      ["node", "miku-confluence", "call", "snapshot.export-markdown", "--dry-run"],
      stdinFrom('{"inputDirectory":"workplace/snapshot","outputDirectory":"workplace/markdown"}'),
      stdout,
      stderr,
      { environment: {}, fetch: async () => { fetchCalls += 1; return new Response("{}", { status: 200 }); } },
    );

    expect(code).toBe(0);
    expect(stderr.value).toBe("");
    expect(fetchCalls).toBe(0);
    expect(JSON.parse(stdout.value)).toMatchObject({
      success: true,
      dryRun: true,
      plan: { inputDirectory: "workplace/snapshot", outputDirectory: "workplace/markdown" },
    });
    expect(JSON.parse(stdout.value).plan.artifacts).toContain("index.md");
  });

  it("dry-runs the guarded Markdown apply workflow without reading a plan or invoking fetch", async () => {
    let fetchCalls = 0;
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(
      ["node", "miku-confluence", "call", "page.apply-markdown-update", "--allow", "UPDATE", "--dry-run"],
      stdinFrom('{"planDirectory":"workplace/plan","expectedPlanDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","attemptDirectory":"workplace/attempt"}'),
      stdout,
      stderr,
      { environment: {}, fetch: async () => { fetchCalls += 1; throw new Error("apply dry-run must not fetch"); } },
    );

    expect(code).toBe(0);
    expect(stderr.value).toBe("");
    expect(fetchCalls).toBe(0);
    expect(JSON.parse(stdout.value)).toMatchObject({ success: true, dryRun: true, plan: { planDirectory: "workplace/plan", outputDirectory: "workplace/attempt" } });
  });

  it("rejects duplicate call options without reading input or invoking fetch", async () => {
    let fetchCalls = 0;
    const fetch: FetchLike = async () => {
      fetchCalls += 1;
      return new Response("{}", { status: 200 });
    };
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(
      ["node", "miku-confluence", "call", "api.v2.getPageById", "--dry-run", "--dry-run"],
      stdinFrom(""),
      stdout,
      stderr,
      { environment, fetch },
    );

    expect(code).toBe(2);
    expect(stderr.value).toBe("");
    expect(JSON.parse(stdout.value).diagnostics[0]).toMatchObject({ code: "INVALID_INPUT", message: "Duplicate option: --dry-run." });
    expect(fetchCalls).toBe(0);
  });

  it("writes opt-in safe verbose output without credentials or query values", async () => {
    const fetch: FetchLike = async () => new Response('{"id":"123"}', { status: 200 });
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(
      ["node", "miku-confluence", "call", "api.v2.getPageById", "--verbose"],
      stdinFrom('{"path":{"id":"123"},"query":{"body-format":"storage"}}'),
      stdout,
      stderr,
      { environment, fetch },
    );

    expect(code).toBe(0);
    expect(stderr.value).toContain("verbose: ");
    expect(stderr.value).toContain("/pages/{id}");
    expect(stderr.value).not.toContain("body-format");
    expect(stderr.value).not.toContain(environment.MIKU_CONFLUENCE_EMAIL);
    expect(stderr.value).not.toContain(environment.MIKU_CONFLUENCE_API_TOKEN);
  });

  it("reports unknown metadata operations as usage errors", async () => {
    const stdout = new StringWritable();
    const stderr = new StringWritable();
    const code = await main(["node", "miku-confluence", "operations", "describe", "api.v2.unknown"], stdinFrom(""), stdout, stderr);

    expect(code).toBe(2);
    expect(stdout.value).toBe("");
    expect(stderr.value).toContain("unknown operation");
  });
});
