import { describe, expect, it } from "vitest";
import {
  characterizeTaskListIdentifierProbe,
  prepareTaskListIdentifierProbe,
  taskListIdentifierProbeSchemaVersion,
} from "../../src/core/markdown/task-list-identifier-characterization.js";

const baseStorage = "<p>Before</p>";
const taskListStorage = '<ac:task-list ac:task-list-id="tasks-probe-1"><ac:task><ac:task-id>1</ac:task-id><ac:task-uuid>uuid-1</ac:task-uuid><ac:task-status>incomplete</ac:task-status><ac:task-body>First</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id><ac:task-uuid>uuid-2</ac:task-uuid><ac:task-status>complete</ac:task-status><ac:task-body>Second</ac:task-body></ac:task></ac:task-list>';

describe("task-list identifier characterization", () => {
  it("builds an append-only exact candidate and recognizes container/task IDs, order, and completion state", () => {
    const probe = readyProbe();

    expect(probe).toMatchObject({
      schemaVersion: taskListIdentifierProbeSchemaVersion,
      probeClass: "task-list-identifiers",
      expected: {
        attribute: "ac:task-list-id",
        normalization: "xml-serializer-exact/v1",
        storagePath: "$.children[1]",
        taskListId: "tasks-probe-1",
        tasks: [
          { taskId: "1", taskUuid: "uuid-1", status: "incomplete" },
          { taskId: "2", taskUuid: "uuid-2", status: "complete" },
        ],
      },
    });
    expect(characterizeTaskListIdentifierProbe(probe, probe.candidateStorage)).toMatchObject({ outcome: "preserved-byte-identical", probeClass: "task-list-identifiers" });
  });

  it("classifies a changed container ID as regenerated", () => {
    const probe = readyProbe();
    const accepted = '<p>Before</p><ac:task-list ac:task-list-id="server-list"><ac:task><ac:task-id>1</ac:task-id><ac:task-uuid>uuid-1</ac:task-uuid><ac:task-status>incomplete</ac:task-status><ac:task-body>First</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id><ac:task-uuid>uuid-2</ac:task-uuid><ac:task-status>complete</ac:task-status><ac:task-body>Second</ac:task-body></ac:task></ac:task-list>';

    expect(characterizeTaskListIdentifierProbe(probe, accepted)).toMatchObject({ outcome: "identifier-regenerated" });
  });

  it("classifies a changed task UUID as regenerated", () => {
    const probe = readyProbe();
    const accepted = '<p>Before</p><ac:task-list ac:task-list-id="tasks-probe-1"><ac:task><ac:task-id>1</ac:task-id><ac:task-uuid>server-uuid</ac:task-uuid><ac:task-status>incomplete</ac:task-status><ac:task-body>First</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id><ac:task-uuid>uuid-2</ac:task-uuid><ac:task-status>complete</ac:task-status><ac:task-body>Second</ac:task-body></ac:task></ac:task-list>';

    expect(characterizeTaskListIdentifierProbe(probe, accepted)).toMatchObject({ outcome: "identifier-regenerated" });
  });

  it("classifies a removed task UUID as dropped", () => {
    const probe = readyProbe();
    const accepted = '<p>Before</p><ac:task-list ac:task-list-id="tasks-probe-1"><ac:task><ac:task-id>1</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>First</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id><ac:task-uuid>uuid-2</ac:task-uuid><ac:task-status>complete</ac:task-status><ac:task-body>Second</ac:task-body></ac:task></ac:task-list>';

    expect(characterizeTaskListIdentifierProbe(probe, accepted)).toMatchObject({ outcome: "identifier-dropped" });
  });

  it("classifies a task order change without mislabeling its IDs as regenerated", () => {
    const probe = readyProbe();
    const accepted = '<p>Before</p><ac:task-list ac:task-list-id="tasks-probe-1"><ac:task><ac:task-id>2</ac:task-id><ac:task-uuid>uuid-2</ac:task-uuid><ac:task-status>complete</ac:task-status><ac:task-body>Second</ac:task-body></ac:task><ac:task><ac:task-id>1</ac:task-id><ac:task-uuid>uuid-1</ac:task-uuid><ac:task-status>incomplete</ac:task-status><ac:task-body>First</ac:task-body></ac:task></ac:task-list>';

    expect(characterizeTaskListIdentifierProbe(probe, accepted)).toMatchObject({ outcome: "fragment-relocated-or-duplicated" });
  });

  it("leaves a changed task completion state unresolved until a normalization rule is approved", () => {
    const probe = readyProbe();
    const accepted = '<p>Before</p><ac:task-list ac:task-list-id="tasks-probe-1"><ac:task><ac:task-id>1</ac:task-id><ac:task-uuid>uuid-1</ac:task-uuid><ac:task-status>complete</ac:task-status><ac:task-body>First</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id><ac:task-uuid>uuid-2</ac:task-uuid><ac:task-status>complete</ac:task-status><ac:task-body>Second</ac:task-body></ac:task></ac:task-list>';

    expect(characterizeTaskListIdentifierProbe(probe, accepted)).toMatchObject({ outcome: "unresolved" });
  });

  it.each([
    ["relocated", taskListStorage + "<p>Before</p>"],
    ["duplicated", "<p>Before</p>" + taskListStorage + taskListStorage],
  ])("classifies a %s task list as relocated or duplicated", (_variant, accepted) => {
    const probe = readyProbe();

    expect(characterizeTaskListIdentifierProbe(probe, accepted)).toMatchObject({ outcome: "fragment-relocated-or-duplicated" });
  });

  it("rejects a probe with duplicate task identity before any live operation can be considered", () => {
    const duplicate = '<ac:task-list ac:task-list-id="tasks-probe-1"><ac:task><ac:task-id>1</ac:task-id><ac:task-uuid>uuid-1</ac:task-uuid><ac:task-status>incomplete</ac:task-status><ac:task-body>First</ac:task-body></ac:task><ac:task><ac:task-id>1</ac:task-id><ac:task-uuid>uuid-2</ac:task-uuid><ac:task-status>complete</ac:task-status><ac:task-body>Second</ac:task-body></ac:task></ac:task-list>';

    expect(prepareTaskListIdentifierProbe(baseStorage, duplicate)).toMatchObject({ ok: false });
  });
});

function readyProbe() {
  const prepared = prepareTaskListIdentifierProbe(baseStorage, taskListStorage);
  if (prepared.ok === false) throw new Error(prepared.reason);
  return prepared.value;
}
