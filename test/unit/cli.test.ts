import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
    expect(versionOut.value).toBe("miku-confluence 0.2.0\n");
    expect(versionErr.value).toBe("");

    const helpOut = new StringWritable();
    const helpErr = new StringWritable();
    const helpCode = await main(["node", "miku-confluence", "--help"], stdinFrom(""), helpOut, helpErr);
    expect(helpCode).toBe(0);
    expect(helpOut.value).toContain("operations describe <operation>");
    expect(helpErr.value).toBe("");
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
    expect(stdout.value.endsWith("\n")).toBe(true);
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
