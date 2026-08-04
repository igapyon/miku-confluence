import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const schemaDirectory = resolve(root, "docs/schemas");
const fixtureDirectory = resolve(root, "test/fixtures/contracts/markdown-update");
const digestPattern = /^[a-f0-9]{64}$/u;

const schemaFiles = [
  "normalized-markdown.schema.json",
  "markdown-equivalence.schema.json",
  "markdown-update-diagnostics.schema.json",
  "markdown-update-plan.schema.json",
  "markdown-update-attempt.schema.json",
  "markdown-update-postcondition.schema.json",
] as const;

describe("Phase 15 Markdown update contracts", () => {
  it("publishes versioned JSON Schemas with closed top-level objects", () => {
    for (const file of schemaFiles) {
      const schema = readJson(resolve(schemaDirectory, file));
      expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
      expect(schema.$id).toMatch(/^https:\/\/miku-soft\.example\/miku-confluence\//u);
      expect(schema.type).toBe("object");
      expect(schema.additionalProperties).toBe(false);
      expect(schema.required).toContain("schemaVersion");
      expect(schema.properties.schemaVersion.const).toMatch(/^miku-confluence\./u);
      expect(collectReferences(schema).every((reference) => reference.startsWith("#/$defs/"))).toBe(true);
    }
  });

  it("pins an eligible material update and every initial writable node family", () => {
    const directory = resolve(fixtureDirectory, "eligible-update");
    const plan = readJson(resolve(directory, "update-plan.json"));
    verifyPlan(directory, plan);

    expect(plan.assessment).toEqual({
      generation: "complete",
      baseChange: "material-change",
      roundTrip: "structurally-equivalent",
      applyAction: "update",
      applyEligible: true,
      blockerCount: 0,
    });
    expect(plan.request).toMatchObject({
      operation: "api.v2.updatePage",
      method: "PUT",
      pageId: plan.page.id,
      title: plan.page.title,
      bodyRepresentation: "storage",
      nextVersion: plan.page.baseVersion + 1,
    });

    const normalized = readJson(resolve(directory, "artifacts/normalized-working.json"));
    expect(normalized.schemaVersion).toBe("miku-confluence.normalized-markdown/v1");
    expect(normalized.title).toBe(plan.page.title);
    expect(collectNodeTypes(normalized)).toEqual(new Set([
      "blockQuote",
      "codeBlock",
      "emphasis",
      "hardBreak",
      "heading",
      "inlineCode",
      "link",
      "list",
      "paragraph",
      "strike",
      "strong",
      "table",
      "text",
      "thematicBreak",
    ]));

    const candidate = readFileSync(resolve(directory, "artifacts/candidate.storage.xml"), "utf8");
    const parsed = new DOMParser().parseFromString(
      `<root xmlns:ac="http://atlassian.com/content" xmlns:ri="http://atlassian.com/resource/identifier">${candidate}</root>`,
      "application/xml",
    );
    expect(parsed.getElementsByTagName("parsererror").length).toBe(0);
    expect(candidate).toContain("<span style=\"text-decoration: line-through;\">");
    expect(candidate).toContain("<table><tbody>");

    const equivalence = readJson(resolve(directory, "artifacts/equivalence.json"));
    verifyEquivalence(directory, plan, equivalence, {
      initial: "artifacts/normalized-initial.json",
      working: "artifacts/normalized-working.json",
      preview: "artifacts/normalized-working.json",
    });
    expect(equivalence.comparisons.map((comparison: Record<string, unknown>) => comparison.classification)).toEqual([
      "material-difference",
      "structurally-equivalent",
    ]);
  });

  it("classifies a formatting-only edit as no-op with no request", () => {
    const directory = resolve(fixtureDirectory, "no-op");
    const plan = readJson(resolve(directory, "update-plan.json"));
    verifyPlan(directory, plan);

    expect(plan.assessment.applyAction).toBe("no-op");
    expect(plan.assessment.applyEligible).toBe(false);
    expect(plan.request).toBeUndefined();

    const equivalence = readJson(resolve(directory, "artifacts/equivalence.json"));
    verifyEquivalence(directory, plan, equivalence, {
      initial: "artifacts/normalized-working.json",
      working: "artifacts/normalized-working.json",
      preview: "artifacts/normalized-working.json",
    });
    expect(equivalence.comparisons.every((comparison: Record<string, unknown>) => comparison.structurallyEquivalent === true)).toBe(true);
    expect(equivalence.comparisons[0].normalizationNotes).toEqual(["blank-lines", "soft-line-wrap"]);
  });

  it("keeps a page containing an unsupported macro export-only", () => {
    const directory = resolve(fixtureDirectory, "blocked-unsupported");
    const plan = readJson(resolve(directory, "update-plan.json"));
    verifyPlan(directory, plan);

    expect(plan.assessment).toMatchObject({
      generation: "blocked",
      applyAction: "blocked",
      applyEligible: false,
      blockerCount: 1,
    });
    expect(plan.request).toBeUndefined();
    expect(plan.artifacts.candidateStorage).toBeUndefined();

    const diagnostics = readJson(resolve(directory, "artifacts/diagnostics.json"));
    expect(diagnostics).toMatchObject({
      schemaVersion: "miku-confluence.markdown-update-diagnostics/v1",
      pageId: plan.page.id,
      eligible: false,
      summary: { error: 1, blockers: 1 },
    });
    expect(diagnostics.items).toEqual([
      expect.objectContaining({ code: "UNSUPPORTED_STORAGE_NODE", blocking: true }),
    ]);
  });
});

function verifyPlan(directory: string, plan: any): void {
  expect(plan.schemaVersion).toBe("miku-confluence.markdown-update-plan/v1");
  expect(plan.profileVersion).toBe("miku-confluence.markdown-storage-profile/v1");
  expect(plan.page.id).toMatch(/^[0-9]+$/u);
  expect(plan.planDigest).toMatchObject({ algorithm: "sha256", canonicalization: "RFC8785" });
  expect(plan.planDigest.value).toMatch(digestPattern);

  for (const artifact of Object.values(plan.artifacts) as Array<{ path: string; sha256: string }>) {
    expect(artifact.path.startsWith("artifacts/")).toBe(true);
    expect(artifact.path.includes(".."), artifact.path).toBe(false);
    expect(sha256(readFileSync(resolve(directory, artifact.path))), artifact.path).toBe(artifact.sha256);
  }

  const { planDigest: _planDigest, ...covered } = plan;
  expect(sha256(canonicalize(covered))).toBe(plan.planDigest.value);
  expect(plan.safety).toEqual({
    requiredPermission: "UPDATE",
    confirmation: "plan-digest",
    automaticRetry: false,
    automaticMerge: false,
  });
}

function verifyEquivalence(
  directory: string,
  plan: any,
  equivalence: any,
  normalizedPaths: Readonly<Record<string, string>>,
): void {
  expect(equivalence.schemaVersion).toBe("miku-confluence.markdown-equivalence/v1");
  expect(equivalence.pageId).toBe(plan.page.id);
  const artifactByRole: Readonly<Record<string, { sha256: string }>> = {
    initial: plan.artifacts.initialMarkdown,
    working: plan.artifacts.workingMarkdown,
    preview: plan.artifacts.previewMarkdown,
  };

  for (const comparison of equivalence.comparisons) {
    for (const side of [comparison.left, comparison.right]) {
      expect(side.artifactSha256).toBe(artifactByRole[side.role]?.sha256);
      const normalizedPath = normalizedPaths[side.role];
      expect(normalizedPath).toBeDefined();
      expect(side.normalizedSha256).toBe(sha256(canonicalize(readJson(resolve(directory, normalizedPath!)))));
    }
    if (comparison.structurallyEquivalent) {
      expect(comparison.left.normalizedSha256).toBe(comparison.right.normalizedSha256);
      expect(comparison.materialDifference).toBe(false);
    }
    if (comparison.materialDifference) {
      expect(comparison.structurallyEquivalent).toBe(false);
      expect(comparison.differences.some((difference: Record<string, unknown>) => difference.material === true)).toBe(true);
    }
  }
}

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalize(object[key])}`).join(",")}}`;
}

function collectReferences(value: unknown): string[] {
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(collectReferences);
  const object = value as Record<string, unknown>;
  return [
    ...(typeof object.$ref === "string" ? [object.$ref] : []),
    ...Object.values(object).flatMap(collectReferences),
  ];
}

function collectNodeTypes(value: unknown): Set<string> {
  const types = new Set<string>();
  visit(value);
  return types;

  function visit(current: unknown): void {
    if (current === null || typeof current !== "object") return;
    if (Array.isArray(current)) {
      current.forEach(visit);
      return;
    }
    const object = current as Record<string, unknown>;
    if (typeof object.type === "string") types.add(object.type);
    Object.values(object).forEach(visit);
  }
}
