import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exportSnapshotAsMarkdown } from "../../src/adapters/filesystem/markdown-export.js";
import { applyInspectedPreservingMarkdownUpdateForTest, inspectPreservingMarkdownUpdateApplyForTest } from "../../src/adapters/filesystem/markdown-preserving-update-apply.js";
import type { MarkdownUpdateApiPort } from "../../src/adapters/filesystem/markdown-update-apply.js";
import { prepareMarkdownUpdateFromSnapshot } from "../../src/adapters/filesystem/markdown-update-prepare.js";
import type { ApiExecutionEnvelope } from "../../src/core/types.js";

const preservationProfile = "miku-confluence.markdown-preservation/v1" as const;

describe("fake preserving Markdown update apply", () => {
  it("performs one fake PUT and verifies an unchanged opaque macro after re-read", async () => {
    const fixture = await preparedPreservingUpdate();
    const calls: string[] = [];
    const candidate = await readFile(join(fixture.plan, "artifacts", "candidate.storage.xml"), "utf8");
    const api: MarkdownUpdateApiPort = {
      getPageById: async () => {
        calls.push("GET");
        return pageEnvelope(calls.length === 1 ? fixture.baseStorage : candidate, calls.length === 1 ? 7 : 8);
      },
      updatePage: async (input) => {
        calls.push("PUT");
        expect(input).toMatchObject({ body: { id: "100", version: { number: 8 }, body: { representation: "storage", value: candidate } } });
        return updateEnvelope();
      },
    };
    try {
      const inspection = await inspectPreservingMarkdownUpdateApplyForTest({ planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt });
      expect(inspection.ok).toBe(true);
      if (inspection.ok === false) throw new Error(inspection.diagnostic.message);
      const result = await applyInspectedPreservingMarkdownUpdateForTest(inspection.value, api);

      expect(result).toMatchObject({ success: true, result: { outcome: "updated", requestCount: 3, pageId: "100" }, diagnostics: [{ code: "PRESERVATION_POSTCONDITION_VERIFIED" }] });
      expect(calls).toEqual(["GET", "PUT", "GET"]);
      expect(await readFile(join(fixture.attempt, "artifacts", "accepted.storage.xml"), "utf8")).toBe(candidate);
      expect(JSON.parse(await readFile(join(fixture.attempt, "artifacts", "preservation-postcondition.json"), "utf8"))).toMatchObject({ opaqueExtensions: { normalization: "xml-serializer-exact/v1", verified: true } });
      expect(JSON.parse(await readFile(join(fixture.attempt, "attempt.json"), "utf8"))).toMatchObject({ testOnly: true, outcome: "updated", requestCount: 3 });
    } finally {
      await fixture.cleanup();
    }
  });

  it.each(["changed", "relocated", "duplicated"] as const)("records a %s accepted macro as unresolved without retrying the fake PUT", async (variant) => {
    const fixture = await preparedPreservingUpdate();
    let calls = 0;
    const acceptedStorage = variant === "changed"
      ? '<ac:structured-macro ac:name="warning"><ac:rich-text-body><p>Macro body</p></ac:rich-text-body></ac:structured-macro><p>Edited</p>'
      : variant === "relocated"
        ? `<p>Edited</p>${fixture.macro}`
        : `${fixture.candidateStorage}${fixture.macro}`;
    const api: MarkdownUpdateApiPort = {
      getPageById: async () => {
        calls += 1;
        return pageEnvelope(calls === 1 ? fixture.baseStorage : acceptedStorage, calls === 1 ? 7 : 8);
      },
      updatePage: async () => {
        calls += 1;
        return updateEnvelope();
      },
    };
    try {
      const inspection = await inspectPreservingMarkdownUpdateApplyForTest({ planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt });
      expect(inspection.ok).toBe(true);
      if (inspection.ok === false) throw new Error(inspection.diagnostic.message);
      const result = await applyInspectedPreservingMarkdownUpdateForTest(inspection.value, api);

      expect(result).toMatchObject({ success: false, result: { outcome: "unresolved", requestCount: 3 }, diagnostics: [{ code: "PRESERVATION_POSTCONDITION_DIVERGENCE" }] });
      expect(calls).toBe(3);
      expect(JSON.parse(await readFile(join(fixture.attempt, "artifacts", "preservation-postcondition.json"), "utf8"))).toMatchObject({ opaqueExtensions: { verified: false } });
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a changed preserving artifact before a fake API port is used", async () => {
    const fixture = await preparedPreservingUpdate();
    try {
      await writeFile(join(fixture.plan, "artifacts", "candidate-preservation.json"), "{}\n", "utf8");
      const inspection = await inspectPreservingMarkdownUpdateApplyForTest({ planDirectory: fixture.plan, expectedPlanDigest: fixture.digest, attemptDirectory: fixture.attempt });

      expect(inspection).toMatchObject({ ok: false, diagnostic: { code: "PLAN_ARTIFACT_MISMATCH" } });
    } finally {
      await fixture.cleanup();
    }
  });
});

async function preparedPreservingUpdate() {
  const parent = await mkdtemp(join(tmpdir(), "miku-confluence-preserving-apply-"));
  const snapshot = join(parent, "snapshot");
  const markdown = join(parent, "markdown");
  const plan = join(parent, "plan");
  const attempt = join(parent, "attempt");
  const baseStorage = '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Macro body</p></ac:rich-text-body></ac:structured-macro><p>Other</p>';
  await writeSnapshot(snapshot, baseStorage);
  const exported = await exportSnapshotAsMarkdown({ inputDirectory: snapshot, outputDirectory: markdown });
  if (!exported.success) throw new Error("could not export preserving fixture");
  const pagePath = join(markdown, "pages", "100", "page.md");
  await writeFile(pagePath, (await readFile(pagePath, "utf8")).replace("Other", "Edited"), "utf8");
  const prepared = await prepareMarkdownUpdateFromSnapshot({ snapshotDirectory: snapshot, pageId: "100", workingMarkdownPath: pagePath, preservationProfile, outputDirectory: plan });
  if (!prepared.success || prepared.result === undefined) throw new Error("could not prepare preserving review candidate");
  const candidateStorage = await readFile(join(plan, "artifacts", "candidate.storage.xml"), "utf8");
  const sidecar = JSON.parse(await readFile(join(markdown, "pages", "100", "page.attributes.json"), "utf8")) as { extensions: Array<{ storageFragment: string }> };
  const macro = sidecar.extensions[0]?.storageFragment;
  if (macro === undefined) throw new Error("could not read preserving macro fixture");
  return { attempt, baseStorage, candidateStorage, cleanup: () => rm(parent, { recursive: true, force: true }), digest: prepared.result.planDigest, macro, plan };
}

function pageEnvelope(storage: string, version: number): ApiExecutionEnvelope {
  return {
    schemaVersion: 1,
    kind: "api",
    operation: "api.v2.getPageById",
    api: { version: "v2", operationId: "getPageById", method: "GET", pathTemplate: "/pages/{id}" },
    success: true,
    response: { status: 200, headers: {}, body: { id: "100", status: "current", title: "Preservation page", version: { number: version }, body: { storage: { value: storage } } } },
    diagnostics: [],
  };
}

function updateEnvelope(): ApiExecutionEnvelope {
  return {
    schemaVersion: 1,
    kind: "api",
    operation: "api.v2.updatePage",
    api: { version: "v2", operationId: "updatePage", method: "PUT", pathTemplate: "/pages/{id}" },
    success: true,
    response: { status: 200, headers: {}, body: { id: "100", version: { number: 8 } } },
    diagnostics: [],
  };
}

async function writeSnapshot(directory: string, storage: string): Promise<void> {
  await mkdir(join(directory, "pages", "100"), { recursive: true });
  await writeFile(join(directory, "export.json"), JSON.stringify({ schemaVersion: "miku-confluence.export/v1", complete: true, rootPageId: "100" }), "utf8");
  await writeFile(join(directory, "tree.json"), JSON.stringify({ schemaVersion: "miku-confluence.tree/v1", rootPageId: "100", nodes: [{ pageId: "100", artifactStatus: "written" }] }), "utf8");
  await writeFile(join(directory, "pages", "100", "page.api-v2.json"), JSON.stringify({ id: "100", status: "current", title: "Preservation page", spaceId: "10", version: { number: 7 }, body: { storage: { value: storage } } }), "utf8");
  await writeFile(join(directory, "pages", "100", "body.storage.xml"), storage, "utf8");
}
