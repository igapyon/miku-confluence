import { describe, expect, it } from "vitest";
import {
  characterizeCodeMacroProbe,
  codeMacroLanguage,
  codeMacroProbeSchemaVersion,
  prepareCodeMacroProbe,
} from "../../src/core/markdown/code-macro-characterization.js";

describe("Code Block macro characterization", () => {
  it("builds a proposed language-mapped candidate and recognizes exact preservation", () => {
    const probe = readyProbe();

    expect(probe).toMatchObject({
      schemaVersion: codeMacroProbeSchemaVersion,
      probeClass: "code-macro",
      expected: { macroName: "code", sourceLanguage: "ts", language: "javascript", normalization: "xml-serializer-exact/v1" },
    });
    expect(probe.candidateStorage).toContain("<ac:structured-macro");
    expect(probe.candidateStorage).toContain('<ac:parameter ac:name="language">javascript</ac:parameter>');
    expect(characterizeCodeMacroProbe(probe, probe.candidateStorage)).toMatchObject({ outcome: "preserved-byte-identical" });
  });

  it("preserves literal code that contains a CDATA terminator", () => {
    const prepared = prepareCodeMacroProbe("", "xml", "const closing = ']]>';\n");
    if (prepared.ok === false) throw new Error(prepared.reason);
    expect(characterizeCodeMacroProbe(prepared.value, prepared.value.candidateStorage)).toMatchObject({ outcome: "preserved-byte-identical" });
  });

  it("classifies a language change without treating it as preservation", () => {
    const probe = readyProbe();
    const accepted = probe.candidateStorage.replace(">javascript<", ">java<");
    expect(characterizeCodeMacroProbe(probe, accepted)).toMatchObject({ outcome: "language-normalized" });
  });

  it("leaves server-added macro identifiers and schema version as unapproved semantic normalization", () => {
    const probe = readyProbe();
    const accepted = probe.candidateStorage.replace(
      'xmlns:ac="http://atlassian.com/content" ac:name="code"',
      'ac:name="code" ac:schema-version="1" ac:macro-id="server-generated-id"',
    );
    expect(characterizeCodeMacroProbe(probe, accepted)).toMatchObject({ outcome: "preserved-semantically-normalized" });
  });

  it("classifies a changed plain-text body as unresolved", () => {
    const probe = readyProbe();
    const accepted = probe.candidateStorage.replace("const answer = 42;", "const answer = 43;");
    expect(characterizeCodeMacroProbe(probe, accepted)).toMatchObject({ outcome: "unresolved" });
  });

  it("rejects unmapped languages and identifies only the proposed aliases", () => {
    expect(prepareCodeMacroProbe("", "brainfuck", "+[--] ")).toMatchObject({ ok: false });
    expect(codeMacroLanguage("TS")).toBe("javascript");
    expect(codeMacroLanguage("html")).toBe("html/xml");
  });
});

function readyProbe() {
  const prepared = prepareCodeMacroProbe("<p>Before</p>", "ts", "const answer = 42;\n");
  if (prepared.ok === false) throw new Error(prepared.reason);
  return prepared.value;
}
