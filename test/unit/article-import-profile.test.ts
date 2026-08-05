import { describe, expect, it } from "vitest";
import { articleImportProfileVersion, parseArticleImportDocument } from "../../src/core/markdown/article-import-profile.js";

describe("Markdown article import profile", () => {
  it("parses a restricted front matter title literally and keeps non-remote metadata", () => {
    const parsed = parseArticleImportDocument("---\ntitle: \"Article [literal] and `inline code`\"\nauthor: 'Mikuku'\nsummary: A plain summary\n---\n## Body\n\nParagraph with **formatting** and [a link](https://example.test/).\n");

    expect(parsed).toMatchObject({
      ok: true,
      value: {
        title: "Article [literal] and `inline code`",
        metadata: { author: "Mikuku", summary: "A plain summary" },
      },
    });
    if (parsed.ok === false) throw new Error(parsed.problem.message);
    expect(parsed.value.segments[0]).toMatchObject({ kind: "markdown", document: { profileVersion: "miku-confluence.markdown-storage-profile/v1", title: "Article [literal] and `inline code`" } });
    expect(parsed.value.workingMarkdown).toContain("# Article \\[literal\\] and \\`inline code\\`\n\n");
    expect(articleImportProfileVersion).toBe("miku-confluence.markdown-article-import/v1");
  });

  it.each([
    ["missing front matter", "# No front matter\n"],
    ["duplicate title", "---\ntitle: First\ntitle: Second\n---\nBody\n"],
    ["anchor", "---\ntitle: &name First\n---\nBody\n"],
    ["collection", "---\ntitle: [First]\n---\nBody\n"],
    ["non-string YAML title", "---\ntitle: true\n---\nBody\n"],
  ])("rejects %s", (_label, article) => {
    expect(parseArticleImportDocument(article)).toMatchObject({ ok: false, problem: { code: "ARTICLE_FRONT_MATTER_INVALID" } });
  });

  it("rejects body content that is outside the existing safe conversion profile", () => {
    const parsed = parseArticleImportDocument("---\ntitle: Example\n---\n```ts\nconst answer = 42;\n```\n");
    expect(parsed).toMatchObject({ ok: false, problem: { code: "ARTICLE_CONTENT_UNSUPPORTED" } });
  });

  it("rejects a second document title in the article body", () => {
    const parsed = parseArticleImportDocument("---\ntitle: Example\n---\n# Another title\n");
    expect(parsed).toMatchObject({ ok: false, problem: { code: "ARTICLE_CONTENT_UNSUPPORTED" } });
  });

  it("maps a separate top-level task list with deterministic identifiers", () => {
    const article = "---\ntitle: Tasks\n---\nBefore.\n\n- [ ] First task\n- [x] Finished task\n\nAfter.\n";
    const first = parseArticleImportDocument(article, "a".repeat(64));
    const second = parseArticleImportDocument(article, "a".repeat(64));

    expect(first).toMatchObject({
      ok: true,
      value: {
        taskLists: [{
          sourceLineStart: 3,
          sourceLineEnd: 4,
          tasks: [
            { status: "incomplete", taskId: expect.stringMatching(/^\d{15}$/u), taskUuid: expect.stringMatching(/^[a-f0-9-]{36}$/u) },
            { status: "complete", taskId: expect.stringMatching(/^\d{15}$/u), taskUuid: expect.stringMatching(/^[a-f0-9-]{36}$/u) },
          ],
        }],
      },
    });
    expect(second).toEqual(first);
    if (first.ok === false) throw new Error(first.problem.message);
    expect(first.value.candidateStorage).toContain("<ac:task-list");
    expect(first.value.candidateStorage).toContain("<ac:task-status>incomplete</ac:task-status>");
    expect(first.value.candidateStorage).toContain("<ac:task-status>complete</ac:task-status>");
  });

  it("rejects nested or formatted task-list content", () => {
    expect(parseArticleImportDocument("---\ntitle: Tasks\n---\n- [ ] First\n  - nested\n")).toMatchObject({ ok: false, problem: { code: "ARTICLE_CONTENT_UNSUPPORTED" } });
    expect(parseArticleImportDocument("---\ntitle: Tasks\n---\n- [ ] **formatted**\n")).toMatchObject({ ok: false, problem: { code: "ARTICLE_CONTENT_UNSUPPORTED" } });
  });
});
