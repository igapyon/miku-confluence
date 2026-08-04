import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseStorageToNormalized,
  parseWorkingMarkdown,
  renderMarkdown,
  renderStorage,
} from "../../src/core/markdown/markdown-storage-profile.js";

const fixtureDirectory = resolve(process.cwd(), "test/fixtures/contracts/markdown-update");

describe("Markdown/Storage writable profile v1", () => {
  it("normalizes the eligible fixture and renders its canonical Storage and preview forms", () => {
    const directory = resolve(fixtureDirectory, "eligible-update/artifacts");
    const working = readFileSync(resolve(directory, "working.md"), "utf8");
    const storage = readFileSync(resolve(directory, "candidate.storage.xml"), "utf8");
    const preview = readFileSync(resolve(directory, "preview.md"), "utf8");
    const expected = JSON.parse(readFileSync(resolve(directory, "normalized-working.json"), "utf8"));

    const parsedWorking = parseWorkingMarkdown(working, "Example page");
    const parsedStorage = parseStorageToNormalized(storage, "Example page");

    expect(parsedWorking).toMatchObject({ ok: true, value: expected });
    expect(parsedStorage).toMatchObject({ ok: true, value: expected });
    if (parsedWorking.ok === false) throw new Error(parsedWorking.problem.message);
    expect(renderStorage(parsedWorking.value)).toBe(storage.trimEnd());
    expect(renderMarkdown(parsedWorking.value)).toBe(preview);
  });

  it("rejects title changes and unsupported macros instead of attempting a lossy write", () => {
    const titleChanged = parseWorkingMarkdown("# Changed title\n\nBody\n", "Original title");
    const macro = parseStorageToNormalized("<ac:structured-macro ac:name=\"toc\"/>", "Macro page");
    const tableAttribute = parseStorageToNormalized("<table><tbody class=\"unexpected\"><tr><th>Header</th></tr><tr><td>Body</td></tr></tbody></table>", "Table page");

    expect(titleChanged).toMatchObject({ ok: false, problem: { code: "TITLE_CHANGE_NOT_SUPPORTED" } });
    expect(macro).toMatchObject({ ok: false, problem: { code: "UNSUPPORTED_STORAGE_NODE" } });
    expect(tableAttribute).toMatchObject({ ok: false, problem: { code: "UNSUPPORTED_STORAGE_ATTRIBUTE" } });
  });

  it("preserves a no-op structural comparison even when the Markdown bytes differ", () => {
    const directory = resolve(fixtureDirectory, "no-op/artifacts");
    const initial = parseWorkingMarkdown(readFileSync(resolve(directory, "initial.md"), "utf8"), "No-op page");
    const working = parseWorkingMarkdown(readFileSync(resolve(directory, "working.md"), "utf8"), "No-op page");

    expect(initial).toMatchObject({ ok: true });
    expect(working).toMatchObject({ ok: true });
    if (initial.ok === false || working.ok === false) throw new Error("No-op fixture did not parse.");
    expect(initial.value).toEqual(working.value);
  });
});
