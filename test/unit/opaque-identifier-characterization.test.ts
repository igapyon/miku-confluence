import { describe, expect, it } from "vitest";
import { characterizeTableAcLocalIdProbe, opaqueIdentifierProbeSchemaVersion, prepareTableAcLocalIdProbe } from "../../src/core/markdown/opaque-identifier-characterization.js";

const baseStorage = "<p>Before</p>";
const tableStorage = '<table ac:local-id="table-probe-1"><tbody><tr><td><p>Cell</p></td></tr></tbody></table>';

describe("table ac:local-id characterization", () => {
  it("builds an append-only exact candidate and recognizes a byte-identical accepted table", () => {
    const probe = readyProbe();

    expect(probe).toMatchObject({
      schemaVersion: opaqueIdentifierProbeSchemaVersion,
      probeClass: "table-ac-local-id",
      expected: { attribute: "ac:local-id", normalization: "xml-serializer-exact/v1", storagePath: "$.children[1]", value: "table-probe-1" },
    });
    expect(characterizeTableAcLocalIdProbe(probe, probe.candidateStorage)).toMatchObject({ outcome: "preserved-byte-identical", probeClass: "table-ac-local-id" });
  });

  it("classifies a changed table identifier as regenerated", () => {
    const probe = readyProbe();
    const accepted = '<p>Before</p><table ac:local-id="server-table-9"><tbody><tr><td><p>Cell</p></td></tr></tbody></table>';

    expect(characterizeTableAcLocalIdProbe(probe, accepted)).toMatchObject({ outcome: "identifier-regenerated" });
  });

  it("classifies a removed table identifier as dropped", () => {
    const probe = readyProbe();
    const accepted = "<p>Before</p><table><tbody><tr><td><p>Cell</p></td></tr></tbody></table>";

    expect(characterizeTableAcLocalIdProbe(probe, accepted)).toMatchObject({ outcome: "identifier-dropped" });
  });

  it.each([
    ["relocated", '<table ac:local-id="table-probe-1"><tbody><tr><td><p>Cell</p></td></tr></tbody></table><p>Before</p>'],
    ["duplicated", '<p>Before</p><table ac:local-id="table-probe-1"><tbody><tr><td><p>Cell</p></td></tr></tbody></table><table ac:local-id="table-probe-1"><tbody><tr><td><p>Cell</p></td></tr></tbody></table>'],
  ])("classifies a %s table as relocated or duplicated", (_variant, accepted) => {
    const probe = readyProbe();

    expect(characterizeTableAcLocalIdProbe(probe, accepted)).toMatchObject({ outcome: "fragment-relocated-or-duplicated" });
  });

  it("leaves a same-ID but non-exact fragment unresolved until a normalization comparator is approved", () => {
    const probe = readyProbe();
    const accepted = '<p>Before</p><table ac:local-id="table-probe-1" data-layout="default"><tbody><tr><td><p>Cell</p></td></tr></tbody></table>';

    expect(characterizeTableAcLocalIdProbe(probe, accepted)).toMatchObject({ outcome: "unresolved" });
  });

  it("rejects a table probe without a local identifier before any live operation can be considered", () => {
    expect(prepareTableAcLocalIdProbe(baseStorage, "<table><tbody><tr><td><p>Cell</p></td></tr></tbody></table>")).toMatchObject({ ok: false });
  });
});

function readyProbe() {
  const prepared = prepareTableAcLocalIdProbe(baseStorage, tableStorage);
  if (prepared.ok === false) throw new Error(prepared.reason);
  return prepared.value;
}
